// Vector controls for the dedicated FX canvas. Everything, including
// pointer capture and the scroll position, is in faceplate coordinates.
import {units} from "./music/rack.js";
import {limit} from "./motion/action.js";

export const mono="Consolas",ivory="#fff3df",gold="#f1c386",white="#eff1f5",gray="#adb0bd";
export const db=x=>20*Math.log10(Math.max(.00001,x));
const knobs={trim:{id:"trim",min:-12,max:12,unit:"dB",label:"Trim",step:.1}};
for(const u of units)for(const k of u.knobs)knobs[k.id]={...k,group:u.key};
const logScale=id=>id.endsWith("Hz")||id.endsWith("Cut")||id.endsWith("Q")||id==="decay"||id==="attack"||id==="release"||id==="rate";
const pi=Math.PI;
export function norm(id,v){
    const {min,max}=knobs[id];
    return logScale(id)?Math.log(v/min)/Math.log(max/min):(v-min)/(max-min);
}
export function value(id,t){
    const {min,max}=knobs[id];
    t=limit(t);
    return logScale(id)?min*(max/min)**t:min+(max-min)*t;
}
export function display(id,v){
    const {min,step,unit}=knobs[id];
    if(unit==="Hz"&&v>=1000)return (v/1000).toFixed(v>=10000?1:2)+" kHz";
    return (v>0&&min<0?"+":"")+v.toFixed(step<.1?2:step<1?1:0)+
        (unit==="%"||unit===":1"||!unit?unit:" "+unit);
}
export function stops(g,...colors){
    colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c));
    return g;
}

export class Faceplate {
    controls=[];
    hover="";
    dirty=true;
    ox=0;oy=0;
    get p(){return this.rack.settings;}
    get peaks(){return this.ui.app.sampler.peaks;}
    gradient(x,y,w,h,...colors){return stops(this.c.createLinearGradient(x,y,x+w,y+h),...colors);}
    radial(x,y,r,...colors){return stops(this.c.createRadialGradient(x,y,0,x,y,r),...colors);}
    box(x,y,w,h,r,color){
        const c=this.c;
        c.fillStyle=color;
        if(!r)c.fillRect(x,y,w,h);
        else{c.beginPath();c.roundRect(x,y,w,h,r);c.fill();}
    }
    text(str,x,y,size,color=white,align="left",face="Segoe UI"){
        const c=this.c;
        c.fontFamily=face;c.fontSize=size;c.fillStyle=color;
        c.textAlign=align;c.textBaseline="middle";
        c.fillText(String(str),x,y);
    }
    line(x,y,xx,yy,color,width=1){
        const c=this.c;
        c.beginPath();c.moveTo(x,y);c.lineTo(xx,yy);c.lineWidth=width;c.strokeStyle=color;c.stroke();
    }
    arc(x,y,r,start,end,color,width){
        const c=this.c;
        c.beginPath();c.arc(x,y,r,start,end);
        if(width){c.strokeStyle=color;c.lineWidth=width;c.stroke();}
        else{c.fillStyle=color;c.fill();}
    }
    dot(x,y,r,color){this.arc(x,y,r,0,2*pi,color);}
    halo(x,y,r,shade){this.dot(x,y,r,this.radial(x,y,r,shade,"rgba(0,0,0,0)"));}
    handle(x,y,color,hot=false){
        this.halo(x,y,hot?19:12,"rgba(216,222,255,.44)");
        this.dot(x,y,hot?7:5.5,"#0b0f18");
        this.dot(x,y,hot?5.5:4,color);
        this.dot(x,y,2,"#ffffff");
    }
    clip(x,y,w,h,r=0){
        const c=this.c;
        c.save();c.beginPath();c.roundRect(x,y,w,h,r);c.clip();
    }
    hit(key,x,y,w,h,down){
        const {ox,oy}=this;
        const top=Math.max(this.top,y+oy),end=Math.min(this.h,y+oy+h);
        if(end>top)this.controls.push({key,x:x+ox,y:top,w,h:end-top,ox,oy,down});
        return this.hover===key||this.active?.key===key;
    }
    find(x,y){
        for(let i=this.controls.length-1;i>=0;i--){
            const b=this.controls[i];
            if(x>=b.x&&y>=b.y&&x<b.x+b.w&&y<b.y+b.h)return b;
        }
    }
    move(x,y){
        x=(x-this.ui.app.width)/this.scale;y/=this.scale;
        if(this.active){
            const b=this.active;
            b.drag(x-b.ox,y-b.oy);
            this.dirty=true;
            return;
        }
        const key=this.find(x,y)?.key||"";
        if(key!==this.hover){this.hover=key;this.dirty=true;}
    }
    press(x,y,button){
        x=(x-this.ui.app.width)/this.scale;y/=this.scale;
        const b=this.find(x,y);
        if(!b)return;
        this.dirty=true;
        const drag=b.down(x-b.ox,y-b.oy,button);
        if(typeof drag==="function")this.active={...b,drag};
    }
    release(){if(this.active){this.active=null;this.dirty=true;}}
    set(values,activate=true){
        const edits={};
        for(const [id,v] of Object.entries(values)){
            const k=knobs[id];
            if(!k){edits[id]=v;continue;}
            const raw=Math.round(v/k.step)*k.step;
            edits[id]=limit(Math.round(raw*1000)/1000,k.min,k.max);
            if(activate&&k.group)edits[k.group]=true;
        }
        this.rack.update(edits);
    }
    reset(...ids){this.set(Object.fromEntries(ids.map(id=>[id,this.rack.current.settings[id]])),false);}
    rotary(id,x,y,w,h){
        return this.hit(id,x,y,w,h,(mx,my,button)=>{
            if(button===3)return this.reset(id);
            const t=norm(id,this.p[id]);
            const speed=this.ui.shift?.001:.006;
            return (px,py)=>this.set({[id]:value(id,t+(my-py+px-mx)*speed)});
        });
    }
    pad(key,x,y,w,h,ids,fn){
        return this.hit(key,x,y,w,h,(mx,my,button)=>{
            if(button===3)return this.reset(...ids);
            const drag=(px,py)=>this.set(fn(limit((px-x)/w),limit((py-y)/h)));
            drag(mx,my);
            return drag;
        });
    }
    switchRow(id,options,x,y,w,h,accent){
        this.box(x,y,w,h,6,"rgba(0,0,0,.38)");
        const cell=w/options.length;
        options.forEach((label,i)=>{
            const xx=x+i*cell;
            const hot=this.hit(id+i,xx,y,cell,h,(_,__,button)=>button===3?this.reset(id):this.set({[id]:i}));
            const selected=this.p[id]===i;
            if(hot||selected)this.box(xx+2,y+2,cell-4,h-4,5,selected?accent:"rgba(255,255,255,.12)");
            this.text(label,xx+cell/2,y+h/2,13,selected?"#111320":hot?white:"#b9bac7","center");
        });
    }
    // A machined cap, a knurled edge and a separate calibrated bezel.
    // The ring of a bipolar knob starts at the centre detent.
    dial(x,y,r,t,color,bipolar=false,kind="graphite",hot=false){
        const c=this.c,a=.75*pi,sweep=pi*1.5,angle=a+t*sweep,base=bipolar?1.5*pi:a;
        const metal=kind==="silver",glass=kind==="glass";
        const tick=(u,start,end,ink,w)=>this.line(x+Math.cos(u)*start,y+Math.sin(u)*start,
            x+Math.cos(u)*end,y+Math.sin(u)*end,ink,w);
        c.save();
        c.lineCap="round";
        this.dot(x,y+2,r+2,"rgba(0,0,0,.45)");
        for(let i=0;i<=20;i++)tick(a+sweep*i/20,r+5,r+(i%5?6:8),i%5?"rgba(159,166,186,.42)":hot?white:"#acabb7",1);
        this.arc(x,y,r+2,a,a+sweep,"#0a0b11",3.5);
        if(Math.abs(angle-base)>.001)this.arc(x,y,r+2,Math.min(angle,base),Math.max(angle,base),color,hot?3.6:2.6);
        this.dot(x,y,r,this.gradient(x-r,y-r,2*r,2*r,"#9695a0","#181720","#060609","#595963"));
        this.dot(x,y,r-1.6,this.gradient(x-r,y,2*r,0,"#101015","#33343b","#070809"));
        if(!glass)for(let i=0;i<36;i++)tick(i*pi/18,r-3.5,r-1.6,"rgba(252,249,240,.25)",.7);
        const top=metal?"#ffffff":glass?"#6b6094":hot?"#888890":"#585a66";
        this.dot(x,y-1,r-3,this.radial(x-.28*r,y-.45*r,r*1.4,top,metal?"#b1aaa1":glass?"#342951":"#282931",
            metal?"#69625b":glass?"#130f20":"#101116"));
        this.arc(x,y-1,r-3,pi*1.04,pi*1.83,"rgba(255,255,255,.42)",.9);
        tick(angle,r*(glass?.76:.38),r-2,metal?"#222227":hot?white:color,glass?3:2.4);
        c.restore();
    }
    knob(id,x,y,r,color,kind="graphite",label=knobs[id].label,ink=white){
        const hot=this.rotary(id,x-r-12,y-r-9,2*r+24,2*r+46);
        this.dial(x,y,r,norm(id,this.p[id]),color,knobs[id].min<0,kind,hot);
        this.text(label,x,y+r+12,12,ink,"center");
        this.text(display(id,this.p[id]),x,y+r+28,12,hot?ink:color,"center",mono);
    }
    fader(id,x,y,w,color,label=knobs[id].label,ink=white){
        const k=knobs[id],v=this.p[id],t=norm(id,v);
        const hot=this.pad(id,x,y-8,w,34,[id],u=>({[id]:value(id,u)}));
        this.text(label,x,y,12,ink);
        this.text(display(id,v),x+w,y,12,color,"right",mono);
        const start=k.min<0?.5:0;
        this.box(x,y+14,w,4,2,"rgba(0,0,0,.55)");
        this.box(x+Math.min(start,t)*w,y+15,Math.abs(t-start)*w,2,1,color);
        if(start)this.line(x+.5*w,y+11,x+.5*w,y+20,gray);
        this.box(x+t*w-3.5,y+10,7,12,2,hot?white:color);
    }
    meter(x,y,w,h,peak){
        const amount=limit(1+db(peak)/60);
        this.box(x,y,w,h,1,"#08090b");
        const n=Math.floor(w/4);
        for(let i=0;i<n;i++){
            const t=i/n;
            this.box(x+i*w/n,y,w/n-1,h,0,t>=amount?"#242832":t>.95?"#ff8062":t>.78?"#ffd18a":"#69e0bf");
        }
    }
}
