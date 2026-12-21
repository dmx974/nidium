// Measure distinct shared images in the Nidium canvas, including the HUD,
// pointer dispatch, host round trip, depth test and GPU fences.
import control from "../../../tools/nidium-mcp/core.js";
import {setTimeout as wait} from "node:timers/promises";
import path from "node:path";

const app=await control.launch(path.resolve(import.meta.dirname,"../emotion.nml"),{args:["--benchmark"]});
async function evaluate(js){
    const result=await control.call(app.id,"Nidium.eval",{js});
    if(result.error)throw Error(result.error);
    return result.value;
}
async function until(js){
    const start=performance.now();
    while(!await evaluate(js)){
        if(performance.now()-start>60000)throw Error("Timeout waiting for "+js);
        await wait(100);
    }
}
try{
    await until("!!globalThis.emotion");
    const rows=[];
    for(let index=0;index<await evaluate("emotion.stage.nativeCount");index++){
        if(index)await evaluate("emotion.choose("+index+");true");
        await until("!emotion.stage.loading");
        const info=await evaluate(`const s=emotion.stage;[s.w,s.h,s.index,!!s.ring,s.status,emotion.ui.points?.length]`);
        console.log("Portrait",info);
        if(!info[3]||info[5]!==14)throw Error("Expected the shared portrait with 14 front-facing points");
        for(const mode of ["inner","smileLeft","sticky","orbit","play"]){
            await evaluate(`
                emotion.reset();
                const ui=emotion.ui;
                ui.panel=${mode==="sticky"};
                ui.group="Lips";
                ui.offset=emotion.stage.dials.filter(([key])=>key.startsWith("Mouth"))
                    .findIndex(([key])=>key==="MouthStickyUpperCenter");
                true
            `);
            await wait(460);
            await evaluate(`
                const a=emotion,s=a.stage,mode="${mode}",tick=a.tick;
                const point=a.ui.points.find(p=>p.key===mode);
                const sticky=mode==="sticky";
                const x=sticky?a.width-159:point?.x||a.width*.55,y=sticky?149:point?.y||a.height*.55;
                const mouse=(event,dx,dy)=>window.simulateMouse(event,Math.round(x+dx),Math.round(y+dy),event==="move"?0:1);
                if(mode==="play"){a.scrub(12);a.play();}
                else mouse("down",0,0);
                const first=performance.now(),latency=[],gaps=[],frames=[0,0,0];
                let lastInput,lastFrame,active=false;
                s.benchmark=null;
                a.tick=function(dt){
                    const now=performance.now(),t=(now-first)*.001;
                    if(mode!=="play"){
                        if(sticky){
                            mouse("move",110*Math.sin(t*5),0);
                            if(a.dials.MouthStickyUpperCenter>1.6)active=true;
                        }else{
                            mouse("move",mode==="orbit"?215*Math.sin(t*4):0,77*Math.sin(t*5));
                            if(a.ui.active===mode||mode==="orbit"&&Math.abs(a.yaw)>.35)active=true;
                        }
                    }else active=a.playing;
                    const old=s.frames;
                    tick.call(a,dt);
                    if(t>=.6&&t<3.6&&old!==s.frames){
                        frames[Math.floor(t-.6)]++;
                        if(lastFrame!==undefined)gaps.push(now-lastFrame);
                        lastFrame=now;
                        if(s.lastInput!==lastInput){latency.push(s.inputMs);lastInput=s.lastInput;}
                    }
                    if(t>=3.6){
                        a.tick=tick;
                        if(mode==="play")a.play();
                        else mouse("up",0,0);
                        const percentile=(arr,p)=>arr.sort((x,y)=>x-y)[Math.floor(p*arr.length)];
                        s.benchmark=[frames,percentile(latency,.5),percentile(latency,.95),percentile(gaps,.99),
                            active,a.renderer.gl.getError(),latency.length];
                    }
                };true
            `);
            await wait(3650);
            await until("!!emotion.stage.benchmark");
            const [frames,median,p95,p99Frame,active,error,count]=await evaluate("emotion.stage.benchmark");
            console.log(index,mode,frames,median,p95,p99Frame,active,error,count);
            if(!active||error||!count)throw Error("Failed interaction "+mode);
            const fps=frames.reduce((sum,n)=>sum+n,0)/3;
            rows.push({index,mode,fps:+fps.toFixed(1),min:Math.min(...frames),median,p95,p99Frame});
        }
    }
    if(!rows.length)throw Error("No portraits installed");
    console.table(rows);
    if(process.argv.includes("--strict")&&rows.some(row=>row.min<150))process.exitCode=1;
}finally{
    try{await control.quit(app.id);}finally{control.closeAll();}
}
