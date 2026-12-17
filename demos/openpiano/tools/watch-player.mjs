import fs from "node:fs";
import path from "node:path";

// The interactive concert takes priority over a private GPU benchmark.
// Only the benchmark's own client is ever closed.
export function watchPlayer(stop){
    const directory=path.resolve(import.meta.dirname,"../build");
    const marker=path.join(directory,"player.pid");
    if(fs.existsSync(marker)){
        const pid=Number(fs.readFileSync(marker,"utf8"));
        if(Number.isSafeInteger(pid)&&pid>0){
            try{
                process.kill(pid,0);
                throw Error("OpenPiano is already running");
            }catch(e){
                if(e.code!=="ESRCH")throw e;
            }
        }
    }
    const watcher=fs.watch(directory,{persistent:false},(_,file)=>{
        if(file==="player.pid"){watcher.close();stop();}
    });
    return watcher;
}
