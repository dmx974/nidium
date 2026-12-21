// Measure Kaldron frames sampled by the Nidium canvas during Solo B.
// Use a private, muted client. Keep screenshots outside the timed run.
import control from "../../../tools/nidium-mcp/core.js";
import fs from "node:fs";
import path from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {watchPlayer} from "./watch-player.mjs";

const root=path.resolve(import.meta.dirname,"..");
const slow=process.argv.includes("--slow");
const opening=!slow&&process.argv.includes("--opening");
const soloA=process.argv.includes("--solo-a");
const shot=process.argv.includes("--pianist")?1:process.argv.includes("--portrait")?9:3;
let app,interrupted=false,closing;
const guard=watchPlayer(()=>{
    interrupted=true;
    if(app)closing=control.quit(app.id).catch(()=>{});
});
async function run(js){
    const result=await control.call(app.id,"Nidium.eval",{js:"const a=globalThis.openPiano,s=a?.stage;"+js});
    if(result.error)throw Error(result.error);
    return result.value;
}
async function until(test){
    const start=Date.now();
    while(!await run(test)){
        if(Date.now()-start>60000||interrupted||await run('!!a?.error'))
            throw Error("Concert unavailable "+await run("[s?.status,a?.error]"));
        await wait(200);
    }
}
try{
    app=await control.launch(path.join(root,"index.nml"),{args:["--benchmark"]});
    if(interrupted)throw Error("The interactive player took priority");
    await until("!!(s&&!s.loading&&!a.loading&&a.score)");
    if(!await run("!!(s.show&&s.ring&&s.ready)"))throw Error("DX12 sharing unavailable");
    const index=soloA?5:6;
    await run(`a.sampler.setLevel(a.sampler.volume,true);a.cam.choose(${shot});a.load(${index},false);true`);
    await until(`a.index===${index}&&!a.loading&&(${opening}||a.openingEnd===undefined)`);
    if(await run('a.piece.arrangement')!==(soloA?"Solo A":"Solo B"))throw Error("Missing local arrangement");
    const speed=slow?.25:1,begin=slow?13:opening?0:5,seconds=opening?20:10;
    console.log(await run(`
        a.sampler.seed=113;a.seek(${Math.max(0,begin-speed*1.5)});a.tempo(${speed});a.toggle();s.stats=true;
        const tick=a.tick,at=${begin},rate=${speed};
        const bins=new Array(${seconds}).fill(0),intervals=[],ticks=[],costs=[];
        // Match each presented slot to the score timestamp of its pose.
        const poses=new Map(),advance=s.ring.advance,submit=s.submit,drift=[];
        let last,prior,base,drawn,previous,stale=0;
        s.submit=function(t,pedal){
            const before=this.sent;
            submit.call(this,t,pedal);
            if(before!==this.sent)poses.set(this.sent,t);
        };
        s.ring.advance=function(now){
            const time=advance.call(this,now);
            if(time!==undefined){drawn=poses.get(time);poses.delete(time);}
            return time;
        };
        a.tick=function(dt){
            const count=s.frames,now=performance.now();
            tick.call(a,dt);
            const end=performance.now(),sec=(a.time-at)/rate;
            if(sec<=0)return;
            if(sec>=bins.length){
                a.tick=tick;s.ring.advance=advance;s.submit=submit;
                const stats=values=>{
                    values.sort((a,b)=>a-b);
                    return [.5,.99,1].map(v=>Math.round(values[Math.floor((values.length-1)*v)]*100)/100);
                };
                s.result={bins,mean:bins.reduce((a,b)=>a+b,0)/bins.length,drawMs:stats(intervals),
                    poseErrorMs:stats(drift),stale,
                    tickMs:stats(ticks),cpuMs:stats(costs),late:intervals.filter(d=>d>1000/150).length,
                    repeats:ticks.length-intervals.length,gl:a.renderer.gl.getError(),underruns:a.sampler.ctx.underruns-base};
                return;
            }
            if(base===undefined)base=a.sampler.ctx.underruns;
            if(prior!==undefined)ticks.push(now-prior);
            prior=now;costs.push(end-now);
            if(count===s.frames||drawn===undefined)return;
            if(drawn<=previous)stale++;
            previous=drawn;
            drift.push(Math.abs(drawn-a.time)*1000/rate);
            if(last!==undefined)intervals.push(end-last);
            last=end;bins[Math.floor(sec)]++;
        };
        [a.piece.arrangement,a.cam.index,a.speed,s.w,s.h,s.photo,a.width,a.height]
    `));
    await wait(seconds*1000+1900);
    await until("!!s.result");
    const result=await run("s.result");
    console.log(JSON.stringify(result));
    if(result.gl||result.underruns||Math.min(...result.bins)<150)process.exitCode=1;
    if(process.argv.includes("--capture")){
        await run("if(a.playing)a.toggle();a.ui.hide=true;true");
        for(const t of [10.44,14.198,14.212,14.227,14.39]){
            await run("a.seek("+t+");true");
            await wait(470);
            const png=(await control.call(app.id,"Nidium.capture",{})).data;
            fs.writeFileSync(path.join(root,"build","finale-"+t+".png"),Buffer.from(png,"base64"));
        }
    }
}finally{
    guard.close();
    try{if(app)await (closing||control.quit(app.id));}finally{control.closeAll();}
}
