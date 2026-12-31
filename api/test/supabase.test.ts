import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { createApp } from "../src/app.js";
import { SupabaseServices } from "../src/supabase.js";

test("Supabase mode with embedded Postgres and simulated provider responses", async t => {
  Object.assign(process.env, {
    SUPABASE_URL:"https://example.invalid", SUPABASE_PUBLISHABLE_KEY:"fake",
    SUPABASE_SECRET_KEY:"test-only", DB_SSL:"true", WEB_ORIGIN:"https://app.invalid",
    DATABASE_URL:"postgresql://example.invalid/postgres",
  });
  const db=new PGlite();
  t.after(async()=>await db.close());
  await db.exec("create role anon; create role authenticated; create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);");
  await db.exec(await readFile(new URL("../migrations/supabase.sql",import.meta.url),"utf8"));
  for(const role of ["anon","authenticated"]) {
    await db.exec("SET ROLE "+role);
    await assert.rejects(db.query("select * from cloudvault.cv_users"),/permission denied/);
    await db.exec("RESET ROLE");
  }
  const query=(sql:string,params?:unknown[])=>db.query(sql,params);
  t.mock.method(Pool.prototype,"query",query);
  t.mock.method(Pool.prototype,"connect",async()=>({query,release(){}}));
  const store=new Map<string,Buffer>();
  let exposed=true;
  t.mock.method(globalThis,"fetch",async(input:any,init:any)=>{
    const path=new URL(input.url??input).pathname;
    if(path==="/storage/v1/bucket/cloudvault")return Response.json({public:exposed});
    if(path==="/auth/v1/user") {
      const id=new Headers(init.headers).get("authorization")!.slice(7);
      return Response.json({id,email:id+"@example.com",email_confirmed_at:new Date().toISOString(),
        app_metadata:{cloudvault_admin:id==="admin"},user_metadata:{cloudvault_admin:true,name:id}});
    }
    const key=path.split("/cloudvault/")[1];
    if(!key)throw Error("Unexpected endpoint "+path);
    if(init.method==="POST"){
      assert.equal(store.has(key),false);
      store.set(key,Buffer.from(init.body));return Response.json({Key:key});
    }
    return new Response(store.get(key));
  });
  await assert.rejects(new SupabaseServices().ready(),/Private/);
  exposed=false;
  const app=await createApp({mode:"supabase"});
  t.after(async()=>await app.close());
  const call=async(method:any,url:string,id:string,payload?:any)=>{
    const res=await app.inject({method,url:url.replace("https://app.invalid",""),payload,
      headers:{...(id?{authorization:"Bearer "+id}:{}),...(Buffer.isBuffer(payload)?{"content-type":"application/octet-stream"}:{})}});
    return res;
  };
  assert.equal((await call("GET","/api/v1/admin/overview","user")).statusCode,403);
  assert.equal((await call("GET","/api/v1/admin/overview","admin")).statusCode,200);
  const r=(await call("POST","/api/v1/uploads","user",{name:"a.txt",type:"text/plain",bytes:5})).json();
  assert.match(r.uploadUrl,/^https:\/\/app.invalid\//);
  assert.equal((await call("PUT",r.uploadUrl,"",Buffer.from("hello"))).statusCode,204);
  assert.equal((await call("PUT",r.uploadUrl,"",Buffer.from("hello"))).statusCode,409);
  const file=(await call("POST","/api/v1/uploads/"+r.uploadId+"/complete","user",{})).json().file;
  const prefix="/api/v1/files/"+file.id;
  for (const other of ["admin","other"]) {
    assert.deepEqual((await call("GET","/api/v1/files",other)).json().files,[]);
    assert.equal((await call("POST",prefix+"/download-url",other,{})).statusCode,404);
  }
  const link=(await call("POST",prefix+"/download-url","user",{})).json();
  assert.equal((await call("GET",link.url,"")).body,"hello");
  const restored=await call("POST",prefix+"/versions/"+file.currentVersionId+"/restore","user",{});
  assert.equal(restored.json().file.versions.length,2);
  assert.equal(store.size,2);
});
