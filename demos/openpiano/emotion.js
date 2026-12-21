import {Renderer} from "./renderer.js";
import {Stage,portraits} from "./kaldron.js";
import {duration,reference,muscles,studies,reach} from "./motion/face.js";
import {PortraitUI} from "./portrait-ui.js";
import {response} from "./velocity.js";

const clamp=(v,a=-1,b=1)=>Math.max(a,Math.min(b,v));
function layer(){
    const c=new Canvas(window.innerWidth,window.innerHeight);
    Object.assign(c,{position:"relative",left:0,top:0,pointerEvents:false});
    document.canvas.add(c);
    return c;
}
function blend(start,end,t){
    const out={};
    for(const key of Object.keys({...start,...end})){
        const side=key.replace(/Left$|Right$/,"");
        const a=start[key]??start[side]??0,b=end[key]??end[side]??0;
        out[key]=a+(b-a)*t;
    }
    return out;
}

export class Expressions {
    portraitStudio=true;
    cam={};
    pose={};
    dials={};
    playing=false;
    velocity=0;
    seed=0;
    mirror=true;
    handles=true;
    elapsed=0;
    time=0;
    zoom=1;
    panX=0;panY=0;
    yaw=0;pitch=0;
    selected="Neutral";
    keys=[];
    constructor(){
        this.renderer=new Renderer(layer());
        this.renderer.particles=false;
        this.resize();
        this.stage=new Stage(this);
        this.ui=new PortraitUI(this,layer());
        this.wake();
        window.addEventListener("resize",()=>this.resize());
        window.on("keydown",e=>{
            switch(e.keyCode){
                case 32:this.play();break;
                case 72:this.handles=!this.handles;break;
                case 77:this.mirror=!this.mirror;break;
                case 82:this.reset();break;
                case 75:this.save();break;
                case 37:case 39:this.scrub(this.time+(e.keyCode===37?-.2:.2));break;
                case 27:this.ui.panel=false;break;
            }
            this.wake();
        });
    }
    resize(){
        this.width=Math.max(1,window.innerWidth);
        this.height=Math.max(1,window.innerHeight);
        this.renderer.resize(this.width,this.height);
        this.ui?.resize();
        this.wake();
    }
    wake(){
        this.input=performance.now();
        this.until=this.elapsed+.4;
        if(this.ui)this.ui.dirty=true;
    }
    choose(index){
        if(this.stage.loading||!portraits[index])return;
        this.reset();
        this.stage.select(index);
    }
    reset(){
        this.yaw=this.pitch=this.panX=this.panY=this.time=0;
        this.zoom=1;
        this.set("Neutral");
    }
    manual(){
        this.playing=false;
        this.inReference=false;
        this.transition=null;
        this.selected="";
        this.wake();
    }
    set(label,custom){
        this.manual();
        this.selected=label;
        this.transition={at:this.elapsed,from:this.pose,to:custom?.pose||studies[label],
            current:this.dials,dials:custom?.dials||{}};
    }
    save(){
        // Session-local takes remain editable and never overwrite an NXN.
        this.manual();
        this.keys.unshift({pose:{...this.pose},dials:{...this.dials}});
        this.keys.length=Math.min(4,this.keys.length);
    }
    play(){
        if(this.playing){this.playing=false;return;}
        if(this.time>=duration)this.time=0;
        if(this.time===0)this.seed=(Math.random()*4294967296)>>>0;
        this.scrub(this.time);
        this.playing=true;
    }
    setVelocity(value){
        this.velocity=value;
        if(this.inReference)this.pose=this.referencePose();
        this.wake();
    }
    referencePose(){
        const {yaw,pitch,...pose}=reference(this.time,this.seed,this.velocity);
        this.yaw=yaw;this.pitch=pitch;
        return pose;
    }
    scrub(t){
        this.manual();
        this.inReference=true;
        this.time=clamp(t,0,duration);
        this.pose=this.referencePose();this.dials={};
        this.panX=this.panY=0;
    }
    orbit(x,y,pan){
        this.manual();
        const {width:w,height:h}=this;
        const px=this.panX,py=this.panY,yaw=this.yaw,pitch=this.pitch;
        return (u,v)=>{
            if(pan){
                this.panX=clamp(px+(x-u)*4.45/(h*this.zoom),-1.2,1.2);
                this.panY=clamp(py+(v-y)*4.45/(h*this.zoom),-1.4,1.4);
            }else{
                this.yaw=clamp(yaw+(u-x)*3.6/(Math.min(w,h)*this.zoom),-1.16,1.16);
                this.pitch=clamp(pitch+(v-y)*2.6/(Math.min(w,h)*this.zoom),-.65,.65);
            }
            this.wake();
        };
    }
    point(key,x,y,clear){
        this.manual();
        const side=key.endsWith("Left")?"Left":key.endsWith("Right")?"Right":"";
        const kind=key.slice(0,key.length-side.length);
        const start={...this.pose},scale=Math.max(26,this.height*.076*this.zoom)/response(this.velocity);
        const set=(name,d,paired=false,min=-reach,max=reach)=>{
            const suffix=paired?side:"";
            const v=clear?0:clamp((start[name+suffix]??start[name]??0)+d,min,max);
            this.pose[name+suffix]=v;
            if(!suffix){
                delete this.pose[name+"Left"];
                delete this.pose[name+"Right"];
            }
            if(suffix&&this.mirror)this.pose[name+(suffix==="Left"?"Right":"Left")]=v;
            this.ui.amount=Math.round(v*100);
        };
        const drag=(u,v)=>{
            const dx=(u-x)/scale,up=(y-v)/scale;
            switch(kind){
                case "gaze":delete this.pose.gazeSkew;set("gazeX",dx,false,-1,1);set("gazeY",up,false,-1,1);break;
                case "inner":set("inner",up);break;
                case "brow":set("brow",up,true);break;
                case "squint":set("puff",dx*(side==="Left"?1:-1),true);set("squint",up,true,0);break;
                case "blink":set("blink",-up,true,-reach,1);break;
                case "nose":set("nose",up);break;
                case "smile":set("stretch",dx*(side==="Left"?1:-1),true);set("smile",up,true);break;
                case "upper":set("purse",dx,false,0);set("upper",up);break;
                case "lower":set("press",dx,false,0);set("lower",-up);break;
                case "jaw":set("shift",dx);set("jaw",-up,false,0);break;
            }
            this.wake();
        };
        if(clear){drag(x,y);return null;}
        return drag;
    }
    zoomBy(step){
        this.zoom=clamp(this.zoom*Math.exp(step),.84,2.6);
        this.wake();
    }
    frameState(ratio){
        const {yaw,pitch,zoom,panX,panY,pose,dials}=this;
        return {yaw,pitch,zoom,panX,panY,ratio,gazeX:pose.gazeX||0,gazeY:pose.gazeY||0,
            gazeSkew:pose.gazeSkew||0,face:{...muscles(pose),...dials}};
    }
    tick(dt){
        const s=this.stage;
        this.elapsed+=dt;
        if(this.playing&&!s.loading){
            this.scrub(this.time+dt);
            this.playing=this.time<duration;
        }
        if(this.transition){
            const {at,from,to,current,dials}=this.transition;
            const t=clamp((this.elapsed-at)*response(this.velocity)/.19,0,1),u=t*t*(3-2*t);
            this.pose=t===1?{...to}:blend(from,to,u);
            // Fine controls are absolute dial overrides. Fade them toward
            // the pose under them before giving control back to the rig.
            const a=muscles(from),b=muscles(to);
            const raw={};
            for(const key of Object.keys({...current,...dials})){
                const x=current[key]??a[key]??0,y=dials[key]??b[key]??0;
                raw[key]=x+(y-x)*u;
            }
            this.dials=t===1?{...dials}:raw;
            if(t===1)this.transition=null;
            this.wake();
        }
        const first=s.loading;
        if(s.show&&s.present()){
            if(first)this.wake();
            this.renderer.present(s,this.cam,this.elapsed);
            this.ui.dirty=true;
        }
        if(s.loading||this.elapsed<this.until)s.submit();
        if(s.loading||this.ui.dirty)this.ui.draw();
    }
}
function report(e){console.log("[expressions] "+e+"\n"+e.stack);}
window.addEventListener("ready",()=>{
    try{
        const a=globalThis.emotion=new Expressions();
        let last=performance.now();
        const frame=stamp=>{
            try{
                const now=Number.isFinite(stamp)?stamp:performance.now();
                a.tick(clamp((now-last)*.001,0,.1));
                last=now;
                window.requestAnimationFrame(frame);
            }catch(e){report(e);}
        };
        window.requestAnimationFrame(frame);
    }catch(e){report(e);}
});
