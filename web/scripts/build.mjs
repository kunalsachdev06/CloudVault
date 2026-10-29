import {cp,mkdir,access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const stage=join(root,'.build-check',randomUUID());
await mkdir(stage,{recursive:true});
for(const name of ['app','package.json','package-lock.json','tsconfig.json','next-env.d.ts','next.config.ts'])await cp(join(root,name),join(stage,name),{recursive:true});
for(const name of ['public','.env','.env.local','.env.production','.env.production.local']){try{await access(join(root,name));await cp(join(root,name),join(stage,name),{recursive:true});}catch(e){if(e.code!=='ENOENT')throw e;}}
const next=createRequire(join(root,'package.json')).resolve('next/dist/bin/next');
const child=spawn(process.execPath,[next,'build',stage],{cwd:stage,stdio:'inherit',env:{...process.env,CLOUDVAULT_SOURCE_ROOT:root}});
const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
if(code!==0){process.exitCode=code??1;}else{await cp(join(stage,'web-export'),join(root,'web-export'),{recursive:true,force:true});console.log('Static frontend ready: frontend/web-export. The development preview uses a separate cache.');}
