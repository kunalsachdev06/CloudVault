import { spawn } from 'node:child_process';
if (!process.env.npm_execpath) throw new Error('Start with npm run dev.');
const children = ['api','web'].map(directory => spawn(process.execPath,[process.env.npm_execpath,'--prefix',directory,'run','dev'],{stdio:'inherit',env:process.env}));
let stopping = false;
function stop(code=0) { if(stopping) return; stopping=true; for(const child of children) child.kill(); process.exitCode=code; }
for(const child of children)child.on('exit',code=>stop(code??0));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop());
