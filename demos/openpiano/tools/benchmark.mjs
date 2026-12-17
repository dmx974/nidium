// Time distinct DX12 images sampled by the Nidium canvas in a private run.
// Never attach to an existing player. The mixer runs with its master muted.
import control from "../../../tools/nidium-mcp/core.js";
import {setTimeout as delay} from "node:timers/promises";
import path from "node:path";
import {watchPlayer} from "./watch-player.mjs";

const photo=process.argv.includes("--photo");
const strict=process.argv.includes("--strict");
const shots=[["Pianist",1],["Portrait",9],["Right hand",8],["Keyboard",0],["Concert",2],
    ["Overhead",3],["Key level",4],["Action",5],["Director",6],["Left hand",7]];
let app,closing,interrupted=false;
const guard=watchPlayer(()=>{
    interrupted=true;
    if(app)closing=control.quit(app.id).catch(()=>{});
});
app=await control.launch(path.resolve(import.meta.dirname,"../index.nml"),{args:photo?["--benchmark","--photo"]:["--benchmark"]});
async function evaluate(js){
    const result=await control.call(app.id,"Nidium.eval",{js});
    if(result.error)throw Error(result.error);
    return result.value;
}
try{
    if(interrupted)throw Error("The interactive player took priority");
    const start=performance.now();
    while(!await evaluate("!!(globalThis.openPiano?.stage.show&&!openPiano.stage.loading&&!openPiano.loading)")){
        if(performance.now()-start>60000)throw Error("The seated player did not load");
        await delay(150);
    }
    console.log(await evaluate(`
        const a=openPiano,s=a.stage;
        a.ui.hide=false;a.ui.wake();s.stats=true;
        a.sampler.setLevel(a.sampler.volume,true);
        [s.photo?"Photo":"Live",s.w,s.h,a.width,a.height,s.loadMs]
    `));
    const rows=[];
    for(const [name,shot] of shots){
        await evaluate(`
            const a=openPiano,s=a.stage,c=a.cam;
            a.seek(50.5);c.choose(${shot});
            if(!a.playing)a.toggle();
            const tick=a.tick,first=performance.now();
            const frames=[0,0,0,0,0,0],latency=[],intervals=[],ticks=[];
            let drawTime,tickTime;
            let last=s.lastInput,base,phase=0,x,y,orbit=false,pan=false,zoom=false;
            const mouse=(type,button,dy=0)=>window.simulateMouse(type,x,y,button,dy);
            s.benchmark=null;
            a.tick=function(dt){
                const before=performance.now(),t=(before-first)*.001;
                if(t>=1&&t<7){
                    // Feed Nidium's window and canvas dispatch, including
                    // pointer capture, surface picks and the visible HUD.
                    const next=t<3?1:t<5?2:3;
                    if(next!==phase){
                        if(phase)mouse("up",phase===1?1:3);
                        x=Math.round(a.width*.56);y=Math.round(a.height*.47);
                        phase=next;
                        if(phase<3)mouse("down",phase===1?1:3);
                    }
                    if(phase<3){
                        // Exercise an aggressive reversal at a 1 kHz mouse
                        // report rate. The path is independent of refresh.
                        const samples=Math.max(1,Math.round(dt*1000));
                        for(let i=1;i<=samples;i++){
                            const u=(t-(2*phase-1)-dt*(1-i/samples))*Math.PI*2;
                            x=Math.round(a.width*.56+(phase===1?325:165)*Math.sin(u));
                            y=Math.round(a.height*.47+83*Math.sin(2*u));
                            mouse("move",0);
                        }
                        if(a.ui.moved&&phase===1&&Math.abs(c.anchor.turn)>.05)orbit=true;
                        if(a.ui.moved&&phase===2&&Math.abs(c.anchor.panX)>.05)pan=true;
                    }else{
                        mouse("wheel",0,t<6?-1:1);
                        if(c.anchor?.wheel&&Math.abs(c.anchor.zoom)>.05)zoom=true;
                    }
                }
                const old=s.frames;
                tick.call(a,dt);
                if(t>=1&&t<7){
                    if(tickTime!==undefined)ticks.push(before-tickTime);
                    tickTime=before;
                    if(base===undefined)base=a.sampler.ctx.underruns;
                    if(old!==s.frames){
                        const now=performance.now();
                        if(drawTime!==undefined)intervals.push(now-drawTime);
                        drawTime=now;
                        frames[Math.floor(t)-1]++;
                        if(last!==s.lastInput){latency.push(s.inputMs);last=s.lastInput;}
                    }
                }else if(t>=7){
                    a.tick=tick;
                    latency.sort((x,y)=>x-y);
                    intervals.sort((x,y)=>x-y);
                    ticks.sort((x,y)=>x-y);
                    s.benchmark=[frames,latency[Math.floor(latency.length*.5)],
                        latency[Math.floor(latency.length*.95)],a.renderer.gl.getError(),a.sampler.ctx.underruns-base,
                        orbit&&pan&&zoom,ticks[ticks.length-1],intervals[intervals.length-1],
                        intervals[Math.floor(intervals.length*.99)],intervals.filter(x=>x>1000/150).length,
                        ticks.length-intervals.length];
                }
            };true
        `);
        await delay(7200);
        const result=await evaluate("openPiano.stage.benchmark?.concat(Math.max(...document.getFrameRecords().map(r=>r.wait)))");
        if(!result)throw Error("Incomplete capture in "+name);
        const [frames,median,p95,glError,underruns,gestures,maxTick,maxDraw,p99Draw,overBudget,repeats,maxWait]=result;
        if(!median||glError||underruns||!gestures)throw Error(name+" input, GL or mixer check failed "+JSON.stringify(result));
        rows.push({name,mean:+(frames.reduce((a,b)=>a+b,0)/6).toFixed(1),
            orbitMin:Math.min(...frames.slice(0,2)),panMin:Math.min(...frames.slice(2,4)),zoomMin:Math.min(...frames.slice(4)),
            medianMs:+median.toFixed(1),p95Ms:+p95.toFixed(1),
            maxRafMs:+maxTick.toFixed(2),maxDrawMs:+maxDraw.toFixed(2),p99DrawMs:+p99Draw.toFixed(2),
            overBudget,repeats,maxWaitMs:+maxWait.toFixed(2)});
        console.log(name,frames);
    }
    console.table(rows);
    const misses=rows.reduce((count,r)=>count+r.overBudget,0);
    if(misses){
        console.warn(misses+" image intervals exceeded 1000/150 ms");
        if(strict)process.exitCode=1;
    }
    if(!photo&&rows.some(r=>Math.min(r.orbitMin,r.panMin,r.zoomMin)<150)){
        console.error("Live failed the 150 FPS minimum");
        process.exitCode=1;
    }
}finally{
    guard.close();
    try{await (closing||control.quit(app.id));}finally{control.closeAll();}
}
