import {gesture} from "./motion/concert.js";
const installed=File.statSync("build/kaldron/native.json")&&File.statSync("assets/kaldron/players.json");
export const profiles=installed?JSON.parse(File.readSync("assets/kaldron/players.json",{encoding:"utf8"})):[];
const portable=profiles.length;
export const portraits=installed&&File.statSync("assets/kaldron/portraits.json")
    ?JSON.parse(File.readSync("assets/kaldron/portraits.json",{encoding:"utf8"})):profiles.slice();
profiles.push({label:"Hands only"},{label:"Instrument only"});

function nativeLens(source,ratio){
    const lens=source.slice();
    if(ratio>1)lens[6]=360/Math.PI*Math.atan(Math.tan(lens[6]*Math.PI/360)*ratio);
    return lens;
}
const crop=(u,v,ratio)=>[.5+(u-.5)*Math.min(1,ratio),.5+(v-.5)*Math.min(1,1/ratio)];

class Ring {
    textures=[];
    waiting=[];
    retired=[];
    queue=[];
    constructor(gl,{count,token,bytes},w,h){
        this.gl=gl;
        const target=gl.TEXTURE_2D;
        gl.activeTexture(gl.TEXTURE0);
        for(let i=0;i<count;i++){
            const tex=gl.createTexture();
            this.textures.push(tex);
            gl.bindTexture(target,tex);
            gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
            gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
            gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
            gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
            if(!gl.importSharedTexture2D(token+i,w,h,bytes)){
                this.dispose();
                throw Error("Cannot import the shared DX12 texture "+i);
            }
        }
    }
    receive(slot,time,input,lens){
        // Several fences can arrive in one event-loop turn. Submission is
        // bounded by total outstanding slots, including this ready queue.
        // Drop only frames made obsolete by a stall or player change.
        while(this.queue.length && time-this.queue[0].time>32)this.retired.push(this.queue.shift().slot);
        this.queue.push({slot,time,input,lens});
    }
    advance(now){
        if(!this.queue.length)return;
        // Absorb a pair of fence completions arriving together. Drop
        // stale poses after a stall without starving the next refresh.
        if(now!==undefined)while(this.queue.length>1&&now-this.queue[0].time>20)
            this.retired.push(this.queue.shift().slot);
        // Present successive camera samples at display cadence even if
        // several completions arrive together in one network callback.
        const frame=this.queue.shift();
        this.input=frame.input;
        this.lens=frame.lens;
        this.next=frame.slot;
        return frame.time;
    }
    present(){
        return this.textures[this.next];
    }
    sampled(){
        // Only the full-screen copy reads the shared image. Retire its slot
        // immediately after that draw, before particles and the next refresh.
        const gl=this.gl;
        const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
        this.waiting.push({slot:this.next,fence});
        this.next=undefined;
        // Nidium flushes the complete canvas at presentation. A separate
        // flush here would split the copy and the dust into two submissions.
    }
    recycle(){
        const gl=this.gl;
        while(this.waiting.length){
            const {slot,fence}=this.waiting[0];
            const status=gl.clientWaitSync(fence,0,0);
            if(status===gl.TIMEOUT_EXPIRED)break;
            if(status===gl.WAIT_FAILED)gl.finish();
            gl.deleteSync(fence);
            this.retired.push(slot);
            this.waiting.shift();
        }
        return this.retired.splice(0);
    }
    dispose(){
        for(const {fence} of this.waiting)this.gl.deleteSync(fence);
        for(const tex of this.textures)this.gl.deleteTexture(tex);
    }
}

// Nidium owns score time and controls. The host only receives joint targets,
// camera parameters and key travel. It never receives MIDI or audio files.
export class Stage {
    fps=0;
    frames=0;
    light=0;
    status="";
    delay=.03;
    lenses=new Map();
    constructor(app){
        this.app=app;
        this.nativeCount=app.portraitStudio?portraits.length:portable;
        this.select(!app.portraitStudio&&process.argv.includes("--portable")?portable:0);
    }
    select(index){
        const reuse=this.ready&&index<this.nativeCount&&this.ring;
        this.loading=index<this.nativeCount;
        this.started=performance.now();
        this.progress=.035;
        this.focus=null;
        this.app.cam.pick=null;
        this.visibleLens=null;
        this.lenses.clear();
        this.reserveUntil=0;
        if(reuse){
            while(this.ring.queue.length)this.ring.retired.push(this.ring.queue.shift().slot);
            this.index=index;
            this.ready=this.show=false;
            this.status=this.app.portraitStudio?"Changing portrait":"Changing pianist";
            this.socket.send(JSON.stringify({profile:index}));
            return;
        }
        const last=this.socket;
        this.socket=null;
        this.ring?.dispose();
        this.ring=null;
        this.pending=0;
        this.sent=-Infinity;
        this.delay=.03;
        if(last)last.close();
        this.frame=null;
        this.index=index;
        this.status="";
        this.count=0;this.fps=0;
        this.ready=this.show=false;
        this.app.renderer.visible=index===portable;
        if(index>=this.nativeCount)return;
        try{
            const cwd=process.cwd().replace(/\\/g,"/").replace(/\/$/,"");
            if(!/^[a-zA-Z]:\/[^"%!\r\n&|<>^]*$/.test(cwd))throw Error("Unsupported installation path");
            const bench=process.argv.includes("--benchmark");
            const url=window.exec('node "' + cwd + '/tools/start.mjs"'+(bench?' --benchmark':'')).trim();
            if(!/^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}$/.test(url))throw Error("Cannot start the local Kaldron renderer");
            const socket=this.socket=new WebSocket(url);
            const a=this.app;
            this.photo=a.portraitStudio||process.argv.includes("--photo");
            const scale=Math.min(1,1440/a.width,1080/a.height,this.photo?1:Math.sqrt(576000/(a.width*a.height)));
            this.w=Math.max(32,2*Math.round(a.width*scale/2));
            this.h=Math.max(32,2*Math.round(a.height*scale/2));
            this.status="Starting Kaldron";
            const gl=a.renderer.gl;
            const shared=typeof gl.importSharedTexture2D==="function"&&!process.argv.includes("--readback");
            socket.onopen=()=>socket.send(JSON.stringify({profile:index,w:this.w,h:this.h,shared,photo:this.photo,portraitStudio:a.portraitStudio}));
            socket.onmessage=({data})=>{
                if(socket!==this.socket)return;
                if(typeof data==="string"){
                    const msg=JSON.parse(data);
                    if(msg.error)return this.failed(msg.error);
                    if(msg.points&&!msg.done){this.readbackLens=msg.points;return;}
                    if(msg.pivot!==undefined){
                        this.app.cam.setDepth(msg.pivot,msg.depth);
                        return;
                    }
                    if(msg.focus!==undefined){
                        this.focus=msg;
                        this.app.ui?.wake();
                        return;
                    }
                    if(msg.fraction!==undefined)this.progress=msg.fraction;
                    if(msg.ready){
                        this.dials=msg.dials;
                        if(msg.shared){
                            try{this.ring=new Ring(gl,msg.shared,this.w,this.h);}
                            catch(e){console.log("[Kaldron] "+e);}
                        }
                        console.log("[Kaldron] "+(this.ring?"Shared GPU textures":"CPU readback"));
                        this.ready=true;
                        this.count=0;
                        this.since=performance.now();
                    }
                    if(!msg.done){
                        this.status=msg.progress||"Preparing stage";
                        return;
                    }
                    this.pending--;
                    const lens=this.lenses.get(msg.time);
                    this.lenses.delete(msg.time);
                    if(msg.slot===undefined)return;
                    if(!this.ready){
                        this.ring.retired.push(msg.slot);
                        return;
                    }
                    this.ring.receive(msg.slot,msg.time,msg.input,msg.points||lens);
                }else{
                    if(data.byteLength!==this.w*this.h*4)return this.failed("Incomplete Kaldron frame");
                    this.pending--;
                    this.frame=data;
                }
                this.show=true;
                this.status="";
            };
            socket.onclose=socket.onerror=()=>{if(this.socket===socket)this.failed("Kaldron disconnected");};
        }catch(e){this.failed(e.message);}
    }
    present(){
        const now=performance.now();
        const time=this.ring?this.ring.advance(this.app.portraitStudio?now:undefined):this.frame?this.sent:undefined;
        if(time===undefined){
            // A late completion should not also cost a missed submission.
            // Use one extra slot until the producer has recovered.
            if(this.ring&&this.pending>=3)this.reserveUntil=now+360;
            return false;
        }
        this.visibleLens=this.ring?.lens||this.readbackLens;
        if(this.loading){
            this.loading=false;
            this.loadMs=Math.round(now-this.started);
            this.reveal=now;
            console.log("[Kaldron] First dressed frame in "+this.loadMs+" ms");
        }
        if(this.ring?.input&&this.lastInput!==this.ring.input){
            this.lastInput=this.ring.input;
            this.inputMs=now-this.lastInput;
            this.changed=(this.changed||0)+1;
            this.gap=Math.max(this.gap||0,now-(this.movedAt||now));
            this.movedAt=now;
        }
        this.delay+=.055*(Math.min(.09,(now-time)*.001)-this.delay);
        this.frames++;
        this.count++;
        if(now-this.since>999){
            this.fps=Math.round(this.count*1000/(now-this.since));
            if(this.changed>15){
                this.motionStats=[this.fps,this.changed,Math.round(this.delay*1000),Math.round(this.gap)];
            }
            this.gap=this.changed=0;
            this.movedAt=0;
            this.since=now;this.count=0;
        }
        return true;
    }
    failed(reason){
        console.log("[Kaldron] "+reason);
        this.select(this.nativeCount+1);
        this.status=reason+(this.app.portraitStudio?"":"  /  Instrument only");
    }
    probe(){
        const a=this.app,p=a.cam.probe;
        if(!this.ready||!p||p.sent)return;
        const ratio=a.width*this.h/(a.height*this.w);
        const [u,v]=crop(p.u,p.v,ratio);
        this.socket.send(JSON.stringify({probe:{id:p.id,lens:nativeLens(p.from,ratio),u,v}}));
        p.sent=true;
    }
    submit(t,pedal){
        if(!this.ready||this.frame)return;
        const a=this.app,c=a.cam;
        const capacity=!a.portraitStudio&&performance.now()<this.reserveUntil?4:3;
        if(this.ring?this.pending+this.ring.queue.length>=capacity:this.pending)return;
        if(a.portraitStudio){
            const ratio=a.width*this.h/(Math.max(1,a.height)*this.w);
            const state=a.frameState(ratio);
            this.pending++;
            this.sent=performance.now();
            if(this.ring)Object.assign(state,{gpu:true,time:this.sent,input:a.input,retired:this.ring.recycle(),stats:this.stats});
            this.socket.send(JSON.stringify(state));
            return;
        }
        const state=gesture(a.player,t,a.elapsed,a.activity,pedal,a.sampler);
        if(this.motionStats){state.motionStats=this.motionStats;this.motionStats=null;}
        // The shared allocation stays fixed as the window changes. Compensate
        // for the crop so both lenses retain the same vertical field of view.
        const ratio=a.width*this.h/(Math.max(1,a.height)*this.w);
        const camera=nativeLens(c.current,ratio);
        Object.assign(state,{keys:Array.from(a.action.data),camera,cut:c.cutaway,
            light:this.light,aperture:c.index===3&&!c.manual&&!c.pick?c.aperture*.28:c.aperture,exposure:c.exposure});
        state.portrait=c.index===9&&!c.pan;
        if(c.pick){
            const [seq,u,v]=c.pick;
            state.pick=[seq,...crop(u,v,ratio),c.focusProbe];
        }
        this.pending++;
        this.sent=performance.now();
        if(this.ring){
            this.lenses.set(this.sent,c.current.slice());
            Object.assign(state,{gpu:true,time:this.sent,input:c.input,retired:this.ring.recycle(),stats:this.stats});
        }else this.readbackLens=c.current.slice();
        this.socket.send(JSON.stringify(state));
    }
}
