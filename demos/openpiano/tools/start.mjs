// window.exec is synchronous. Only wait for a bound, private loopback
// endpoint. Model loading proceeds concurrently with the Nidium UI.
import {fork} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const root=path.resolve(import.meta.dirname,"..");
const logPath=path.join(root,"build/render.log");
const log=fs.openSync(logPath,fs.statSync(logPath,{throwIfNoEntry:false})?.size>4*1024*1024?"w":"a");
const child=fork(path.join(import.meta.dirname,"host.mjs"),[],{
    cwd:root,windowsHide:true,detached:true,stdio:["ignore",log,log,"ipc"]
});
if(!process.argv.includes("--benchmark"))
    fs.writeFileSync(path.join(root,"build/player.pid"),String(child.pid));
const timeout=setTimeout(()=>process.exit(1),5000);
child.once("message",endpoint=>{
    clearTimeout(timeout);
    console.log(endpoint);
    child.disconnect();
    child.unref();
});
child.once("exit",()=>clearTimeout(timeout));
