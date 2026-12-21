import {WebSocketServer} from "ws";
import {randomBytes} from "node:crypto";
import {Kaldron} from "./kaldron.mjs";

const key="/"+randomBytes(24).toString("hex");
let socket,renderer,closed=false,ready=false;
// The GPU producer owns free and pending. Nidium owns every sent slot until
// its GL fence signals. Never block on a fence or overwrite a displayed frame.
const free=[],pending=[],sent=new Set();
function createRing(){
    const token=randomBytes(16).toString("hex"),count=6;
    try{
        const bytes=renderer.k.createFrameTargets(token,count);
        for(let i=0;i<count;i++)free.push(i);
        return {token,count,bytes};
    }catch(e){
        console.warn("Texture sharing unavailable",e.message);
    }
}
let interval=0,requests=0,submissions=0,stalled=0,timerPending=false;
function poll(){
    if(closed||!pending.length)return;
    const completed=renderer.k.getCompletedFrameFence();
    while(pending.length&&pending[0].fence<=completed){
        const frame=pending.shift();
        sent.add(frame.slot);
        const points=renderer.portrait?renderer.actor.pointsFor(frame.slot):undefined;
        send({done:true,slot:frame.slot,time:frame.time,input:frame.input,points});
    }
    // A long submission may finish the preceding frame before timers run.
    // Drain it here as well as from the timer, using only one outstanding poll.
    if(pending.length&&!timerPending){
        timerPending=true;
        setTimeout(()=>{timerPending=false;poll();},1);
    }
}
function submit(state){
    poll();
    if(state.motionStats)console.log("camera [drawn, changed, delay ms, longest gap ms]",state.motionStats);
    for(const i of state.retired)if(sent.delete(i))free.push(i);
    if(free.length&&pending.length<3){
        const slot=free.pop();
        const {fence,propTriangles,visiblePropTriangles}=renderer.render(state,slot);
        if(state.stats)renderer.ranges=[visiblePropTriangles,propTriangles];
        pending.push({slot,fence,time:state.time,input:state.input});
        poll();
        submissions++;
    }else{
        stalled++;
        send({done:true,time:state.time});
    }
    if(state.stats){
        const now=performance.now();
        if(requests++===0){interval=now;submissions=0;stalled=0;}
        if(now-interval>=2000){
            const rate=1000/(now-interval);
            console.log("fps",Math.round(submissions*rate),"requests",Math.round(requests*rate),"ring full",stalled,
                "articulated camera triangles",renderer.ranges,
                renderer.k.getFrameProfile().filter(p=>p.ms>.8).map(p=>[p.name,+p.ms.toFixed(2)]));
            submissions=requests=stalled=0;
        }
    }
}
const server=new WebSocketServer({
    host:"127.0.0.1",port:0,path:key,maxPayload:32768,perMessageDeflate:false,
    verifyClient:()=>!socket
});
const timer=setTimeout(end,15000);
server.on("listening",()=>process.send("ws://127.0.0.1:"+server.address().port+key));
function end(){
    if(closed)return;
    closed=true;
    try{renderer?.close();}finally{process.exit(0);}
}
function send(value){if(!closed)socket.send(JSON.stringify(value));}
server.on("connection",client=>{
    socket=client;
    clearTimeout(timer);
    client.on("close",end);
    client.on("error",end);
    client.on("message",async raw=>{
        try{
            const state=JSON.parse(raw);
            if(!renderer){
                const {w,h,profile}=state;
                if(!Number.isInteger(w)||!Number.isInteger(h)||w<32||h<32||w*h>4096000||
                    !Number.isInteger(profile))throw Error("Invalid viewport");
                send({progress:"Preparing lights and camera",fraction:.09});
                renderer=new Kaldron(w,h,!!state.photo,!!state.portraitStudio);
                renderer.onFocus=send;
                await renderer.load(profile,(progress,fraction)=>send({progress,fraction}));
                ready=true;
                send({ready:true,dials:renderer.actor.dials,shared:state.shared?createRing():undefined});
            }else if(ready&&Number.isInteger(state.profile)){
                ready=false;
                while(pending.length&&!closed)await new Promise(resolve=>setTimeout(resolve,1));
                if(closed)return;
                await renderer.load(state.profile,(progress,fraction)=>send({progress,fraction}));
                ready=true;
                send({ready:true,dials:renderer.actor.dials});
            }else if(ready&&state.probe){
                renderer.probe(state.probe);
            }else if(ready&&state.gpu){
                submit(state);
            }else if(ready){
                const frame=renderer.render(state);
                if(frame.width!==renderer.width||frame.height!==renderer.height)throw Error("DX12 frame size changed");
                // One binary reply per request. The client only submits the
                // next pose after this one arrives. No queued stale pictures.
                if(renderer.portrait)send({points:renderer.actor.points});
                client.send(frame.rgba);
            }
        }catch(error){
            console.error(error);
            send({error:error.message});
            setTimeout(end,120);
        }
    });
});
