import { createClient, type Session } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import type { Version } from "./models.js";
import { requireEnv } from "./cloud.js";

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const bucket = "cloudvault";
function check(error: unknown, statusCode = 400) {
  if (error) throw Object.assign(new Error(statusCode === 502 ? "Storage unavailable." :
    "Request failed. Check your credentials or verification code and try again."), {statusCode});
}
function tokens(session: Session | null) {
  if (!session) throw Object.assign(new Error("Sign in again."), {statusCode:401});
  return {token:session.access_token, refreshToken:session.refresh_token};
}
export class SupabaseServices {
  private url = requireEnv("SUPABASE_URL");
  private key = requireEnv("SUPABASE_PUBLISHABLE_KEY");
  private server = createClient(this.url, requireEnv("SUPABASE_SECRET_KEY"), options);
  private objects = this.server.storage.from(bucket);
  // Never share client authentication state across requests or with storage.
  private auth() { return createClient(this.url, this.key, options).auth; }
  async ready() {
    const {data,error} = await this.server.storage.getBucket(bucket);
    if (error || !data || data.public !== false) throw new Error("Private cloudvault bucket required.");
  }
  async identity(token:string) {
    const {data:{user},error} = await this.auth().getUser(token);
    if (error || !user?.email || !user.email_confirmed_at ||
        (user.banned_until && Date.parse(user.banned_until)>Date.now())) throw new Error("Invalid identity");
    return {id:user.id,email:user.email,name:typeof user.user_metadata?.name==="string" ?
      user.user_metadata.name.slice(0,120) : user.email, admin:user.app_metadata?.cloudvault_admin===true};
  }
  async login(email:string,password:string) {
    const {data,error}=await this.auth().signInWithPassword({email,password});
    check(error,401); return tokens(data.session);
  }
  async refresh(refresh_token:string) {
    const {data,error}=await this.auth().refreshSession({refresh_token});
    check(error,401); return tokens(data.session);
  }
  async signup(email:string,password:string,name:string) {
    check((await this.auth().signUp({email,password,options:{data:{name}}})).error);
  }
  async confirm(email:string,token:string) {
    const auth=this.auth();
    check((await auth.verifyOtp({email,token,type:"signup"})).error);
    await auth.signOut({scope:"local"});
  }
  async forgot(email:string) { check((await this.auth().resetPasswordForEmail(email)).error); }
  async reset(email:string,token:string,password:string) {
    const auth=this.auth();
    check((await auth.verifyOtp({email,token,type:"recovery"})).error);
    try { check((await auth.updateUser({password})).error); } finally { await auth.signOut(); }
  }
  async change(token:string,previous:string,password:string) {
    const who=await this.identity(token), auth=this.auth();
    const {data,error}=await auth.signInWithPassword({email:who.email,password:previous});
    check(error || data.user?.id!==who.id);
    try { check((await auth.updateUser({password})).error); } finally { await auth.signOut({scope:"local"}); }
  }
  async logout(token:string) { check((await this.server.auth.admin.signOut(token,"global")).error); }
  async suspend(id:string,suspended:boolean) {
    const admin=this.server.auth.admin;
    const {data,error}=await admin.getUserById(id);
    check(error || !data.user || data.user.app_metadata?.cloudvault_admin===true,403);
    check((await admin.updateUserById(id,{ban_duration:suspended?"876000h":"none"})).error);
  }
  async put(owner:string,v:Version,body:Buffer):Promise<Version> {
    const objectKey=owner+"/"+v.id;
    const {error}=await this.objects.upload(objectKey,body,{contentType:"application/octet-stream",upsert:false});
    check(error,502); return {...v,objectKey,storageVersionId:v.id};
  }
  async read(v:Version) {
    const {data,error}=await this.objects.download(v.objectKey!);
    if (error || !data || data.size!==v.bytes || v.bytes>25*1024*1024) throw new Error("Storage read failed");
    const bytes=Buffer.from(await data.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex")!==v.checksum) throw new Error("Invalid document checksum");
    return bytes;
  }
  async restore(v:Version,owner:string) {
    return this.put(owner,{...v,id:randomUUID(),createdAt:new Date().toISOString()},await this.read(v));
  }
  async remove(v:Version) { check((await this.objects.remove([v.objectKey!])).error,502); }
}
