import {portraits} from "./kaldron.js";
import {duration,studies,muscles} from "./motion/face.js";
import {velocitySlider} from "./velocity.js";

const ink="#111315",paper="#f8f2e9",gold="#f1ca8f",mint="#8fe3cf",muted="#b8b6b2";
const panel="rgba(22,24,27,.93)",hover="rgba(255,255,255,.10)";
const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
const hints={
    brow:"Brow lift / knit",inner:"Inner brow",blink:"Open / blink",squint:"Squint · sideways to puff",
    gaze:"Gaze · move freely",nose:"Wrinkle / flare",smile:"Smile / frown · sideways to stretch",
    upper:"Lift / roll · right to purse",lower:"Lower / tuck · right to press",jaw:"Jaw · open or shift"
};
const groups={Eyes:/^Eye/,Lips:/^Mouth/,Brows:/^Brow/,Face:/^(Cheek|Nose|Nasal|Jaw|Wrinkles)/};
const clock=t=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
export class PortraitUI {
    hits=[];
    mx=-1;my=-1;
    group="Lips";
    offset=0;
    dirty=true;
    constructor(app,layer){
        this.app=app;
        this.layer=layer;
        this.c=layer.getContext("2d");
        const move=e=>{
            this.mx=e.x;this.my=e.y;
            this.drag?.(e.x,e.y);
            this.dirty=true;
        };
        window.on("mousemove",move);
        window.on("mousedown",e=>{
            if(app.stage.loading||!app.stage.ready)return;
            this.mx=e.x;this.my=e.y;
            this.dirty=true;
            this.draw();
            const item=this.find();
            if(item){
                this.active=item.key;
                this.amount=null;
                this.drag=item.run(e.x,e.y,e.which===3);
            }else this.drag=app.orbit(e.x,e.y,e.which!==1);
        });
        window.on("mouseup",e=>{
            move(e);
            this.active=this.drag=null;
        });
        const blur=window._onblur;
        window._onblur=()=>{this.drag=this.active=null;blur?.();};
        window.on("wheel",e=>{
            if(app.stage.loading)return;
            if(this.panel&&e.x>app.width-297){
                this.offset+=Math.sign(e.yrel)*2;
                this.dirty=true;
            }else app.zoomBy(-Math.sign(e.yrel)*.095);
        });
    }
    resize(){this.layer.width=this.app.width;this.layer.height=this.app.height;this.dirty=true;}
    find(){
        for(let i=this.hits.length-1;i>=0;i--){
            const b=this.hits[i];
            if(this.over(b.x,b.y,b.w,b.h))return b;
        }
    }
    over(x,y,w,h){return this.mx>=x&&this.mx<x+w&&this.my>=y&&this.my<y+h;}
    hit(x,y,w,h,run,key){
        this.hits.push({x,y,w,h,run,key});
        return this.over(x,y,w,h);
    }
    box(x,y,w,h,r,col){
        const c=this.c;
        c.fillStyle=col;
        c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
    }
    text(str,x,y,size=13,col=paper,align="left",family="Segoe UI",max=3000){
        const c=this.c;
        c.fontFamily=family;c.fontSize=size;c.textAlign=align;c.textBaseline="middle";c.fillStyle=col;
        if(c.measureText(str).width>max){
            while(str.length>1&&c.measureText(str+"…").width>max)str=str.slice(0,-1);
            str+="…";
        }
        c.fillText(str,x,y);
    }
    dot(x,y,r,col){
        const c=this.c;
        c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
    }
    button(x,y,w,label,fn,on=false,h=32){
        const over=this.hit(x,y,w,h,()=>{fn();});
        this.box(x,y,w,h,8,on?"#29483f":over?"#383936":"#202327");
        this.text(label,x+w/2,y+h/2,13,on?mint:over?gold:paper,"center","Segoe UI",w-10);
    }
    handles(w,h){
        const a=this.app,s=a.stage,ratio=w*s.h/(h*s.w);
        this.points=[];
        if(!a.handles||!s.visibleLens)return;
        for(const [key,u,v] of s.visibleLens){
            const x=(.5+(u-.5)/Math.min(1,ratio))*w,y=(.5+(v-.5)/Math.min(1,1/ratio))*h;
            if(x<8||y<8||x>w-8||y>h-8)continue;
            this.points.push({x,y,key});
        }
        const nearest=this.points.reduce((best,p)=>{
            const dist=(p.x-this.mx)**2+(p.y-this.my)**2;
            return dist<best.dist?{key:p.key,dist}:best;
        },{dist:16*16});
        const hot=this.active||nearest.key;
        for(const {x,y,key} of this.points){
            const active=hot===key;
            const pair=active||a.mirror&&hot&&hot.replace(/Left|Right/,"")===key.replace(/Left|Right/,"");
            const r=active?6:pair?5:3.8;
            if(pair)this.dot(x,y,r+9,"rgba(108,221,193,.17)");
            this.dot(x,y,r+1.1,"rgba(5,9,10,.75)");
            this.dot(x,y,r,pair?mint:"rgba(255,245,221,.85)");
            this.dot(x,y,r-1.2,"#222323");
            if(pair)this.dot(x,y,2,mint);
        }
        if(!hot)return;
        const pt=this.points.find(p=>p.key===hot);
        if(!pt)return;
        const {x,y}=pt;
        this.hit(x-16,y-16,32,32,(u,v,clear)=>a.point(hot,u,v,clear),hot);
        const label=hints[hot.replace(/Left|Right/,"")]+(this.active&&this.amount!==null?"    "+this.amount+"%":"");
        const c=this.c;c.fontFamily="Segoe UI";c.fontSize=13;
        const width=c.measureText(label).width+24;
        const tx=clamp(x+17,6,w-width-6),ty=Math.max(8,y-42);
        this.box(tx,ty,width,30,7,ink);
        this.text(label,tx+12,ty+15,13,mint);
    }
    fine(w,h){
        const a=this.app,x=w-294,y=77;
        const raw=a.stage.dials||[],list=raw.filter(([id])=>groups[this.group].test(id));
        const rows=Math.max(1,Math.floor((h-y-177)/45));
        this.offset=clamp(this.offset,0,Math.max(0,list.length-rows));
        this.box(x,y,274,86+rows*45,13,panel);
        this.hit(x,y,274,86+rows*45,()=>{});
        Object.keys(groups).forEach((name,i)=>this.button(x+9+i*64,y+10,61,name,()=>{
            this.group=name;this.offset=0;
        },this.group===name,28));
        const base=muscles(a.pose);
        list.slice(this.offset,this.offset+rows).forEach(([id,label,lo,hi],i)=>{
            const top=y+51+i*45;
            const v=a.dials[id]??base[id]??0;
            const live=id in a.dials,left=x+16,span=239;
            this.text(label,left,top+3,12,live?mint:paper,"left","Segoe UI",188);
            this.text(Math.round(v*100)+"%",left+span,top+3,12,live?mint:muted,"right");
            this.box(left,top+20,span,3,1,"#464749");
            const zero=left+span*(-lo)/(hi-lo),end=left+span*(v-lo)/(hi-lo);
            this.box(Math.min(zero,end),top+20,Math.abs(zero-end),3,1,gold);
            this.dot(end,top+21,4,gold);
            this.hit(x+8,top-7,256,40,(mx,my,clear)=>{
                a.manual();
                if(clear){delete a.dials[id];return;}
                const set=u=>{
                    a.dials[id]=Math.round((lo+clamp((u-left)/span)*(hi-lo))*100)/100;
                    a.wake();
                };
                set(mx);
                return set;
            });
        });
        const by=y+58+rows*45;
        this.text((this.offset+1)+"–"+Math.min(this.offset+rows,list.length)+" of "+list.length,x+16,by+6,12,muted);
        this.button(x+114,by-9,80,"Clear edits",()=>{a.manual();a.dials={};},false,27);
        this.button(x+198,by-9,30,"‹",()=>{this.offset-=rows;},false,27);
        this.button(x+232,by-9,30,"›",()=>{this.offset+=rows;},false,27);
    }
    draw(){
        this.dirty=false;
        const a=this.app,s=a.stage,w=a.width,h=a.height;
        this.c.clearRect(0,0,w,h);
        this.hits.length=0;
        if(s.loading||!s.ready){
            this.box(0,0,w,h,0,"#121417");
            this.text("Expressions",w/2,h/2-54,38,paper,"center","Georgia");
            this.text(portraits[s.index]?.label||"Kaldron",w/2,h/2-11,15,gold,"center");
            if(s.loading){
                this.box(w/2-138,h/2+32,276,3,1,"#42423d");
                this.box(w/2-138,h/2+32,276*s.progress,3,1,mint);
            }
            this.text(s.status||"Install the local Kaldron renderer with tools/build-kaldron.mjs",w/2,h/2+60,13,muted,"center");
            return;
        }
        this.handles(w,h);
        const small=w<840;
        if(!small){
            this.text("O P E N P I A N O",26,32,11,gold);
            this.text("Expressions",25,64,30,paper,"left","Georgia");
        }
        let xx=small?12:w-20-portraits.length*119-86;
        portraits.forEach((p,i)=>{
            this.button(xx,21,114,p.label,()=>a.choose(i),s.index===i);
            xx+=119;
        });
        this.button(xx+3,21,83,"Fine tune",()=>{this.panel=!this.panel;},this.panel);
        const studiesY=small?79:119,row=Math.min(37,(h-studiesY-159)/10);
        if(row>=24&&(!small||!this.panel)){
            const x=21,sw=small?103:149;
            for(const [i,name] of Object.keys(studies).entries()){
                const y=studiesY+row*i,on=a.selected===name;
                const over=this.hit(x,y,sw,row-2,()=>{a.set(name);});
                if(on||over)this.box(x,y,sw,row-2,8,on?"#2e2c26":hover);
                if(!small)this.text(("0"+(i+1)).slice(-2),x+12,y+row/2,11,on?gold:muted);
                this.text(name,x+(small?10:42),y+row/2,14,on?gold:paper);
                if(on)this.dot(x+sw-13,y+row/2,2.6,gold);
            }
            const sy=studiesY+row*10+14;
            this.button(x,sy,sw,"+  Keep pose   K",()=>a.save(),false,30);
            for(const [i,key] of a.keys.entries())this.button(x+36*i,sy+36,31,String(i+1),()=>a.set("Take "+(i+1),key),a.selected==="Take "+(i+1),28);
        }
        if(this.panel)this.fine(w,h);
        if(w>975&&!this.panel){
            this.text("Drag a point to pose",w-28,h-181,15,paper,"right");
            this.text("Right-click a point to reset",w-28,h-156,12,muted,"right");
            this.text("Drag to orbit   ·   Right-drag to pan",w-28,h-135,12,muted,"right");
            this.text("Scroll to zoom",w-28,h-114,12,muted,"right");
        }
        const ty=h-72;
        this.box(18,ty,w-36,52,15,panel);
        const sw=small?145:176,inline=w>=570;
        const x0=small?95:170,x1=w-(small?238:396)-(inline?sw+16:0);
        this.button(28,ty+9,small?58:127,a.playing?"Pause":small?"Play":"Play reference",()=>a.play(),a.playing,34);
        if(x1>x0+24){
            this.box(x0,ty+25,x1-x0,3,1,"#4a4845");
            const head=x0+(x1-x0)*a.time/duration;
            this.box(x0,ty+25,head-x0,3,1,gold);this.dot(head,ty+26,5,gold);
            this.hit(x0-5,ty+5,x1-x0+10,42,mx=>{
                const scrub=x=>a.scrub(duration*clamp((x-x0)/(x1-x0)));
                scrub(mx);return scrub;
            });
        }
        if(!small)this.text(clock(a.time)+" / 0:31",x1+17,ty+26,12,muted);
        const bx=w-(small?222:302);
        const sx=inline?bx-sw-13:28,sy=inline?ty+7:ty-47;
        const read=velocitySlider(this.c,sx,sy,sw,a.velocity);
        this.hit(sx,sy,sw,38,(mx,my,clear)=>{
            const set=x=>a.setVelocity(clear?0:read(x));
            set(mx);
            if(!clear)return set;
        });
        this.button(bx,ty+10,small?64:86,small?"Points":"Points   H",()=>{a.handles=!a.handles;},a.handles);
        this.button(bx+(small?69:91),ty+10,small?61:83,small?"Mirror":"Mirror   M",()=>{a.mirror=!a.mirror;},a.mirror);
        this.button(w-(small?87:125),ty+10,small?58:96,small?"Reset":"Reset    R",()=>a.reset());
        if(!small&&!this.panel)this.text(Math.round(a.zoom*100)+"%",w-28,86,12,muted,"right");
    }
}
