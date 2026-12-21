import {units,patches,banks} from "./music/rack.js";
import {limit} from "./motion/action.js";
import {Faceplate,db,display,mono,gold,gray,white} from "./rack-widgets.js";
import {spatial,equalizerPanel} from "./rack-digital.js";
import {preamp,compressor,grand} from "./rack-studio.js";

const header=124,width=560;
const devices=[
    ["space","Reverb",456,spatial],["eq","EQ",404,equalizerPanel],
    ["valve","Preamp",270,preamp],["comp","Compressor",297,compressor],["piano","Piano",272,grand]
].map(([key,label,height,draw])=>({...units.find(u=>u.key===key),label,height,draw}));
const no=i=>String(i+1).padStart(2,"0");
export const dockWidth=w=>Math.round(Math.min(640,w*.51,Math.max(458,w*.4)));

// The concert and the rack have independent back buffers. Moving the
// meters does not invalidate the concert HUD or redraw the faceplates.
export class RackPanel extends Faceplate {
    offset=0;
    folded=new Set();
    band=6;
    spectrum=true;
    bank=0;
    live=[];
    bins=new Float32Array(1024).fill(-130);
    constructor(ui){
        super();
        this.ui=ui;
        this.rack=ui.app.sampler.rack;
    }
    resize(){
        const a=this.ui.app;
        this.release();
        if(!a.rackOpen){
            if(this.layer)this.layer.opacity=0;
            return;
        }
        const w=a.fullWidth-a.width;
        this.scale=w/width;
        this.h=a.height/this.scale;
        if(!this.layer){
            this.layer=new Canvas(w,a.height);
            Object.assign(this.layer,{position:"relative",top:0,pointerEvents:false});
            document.canvas.add(this.layer);
            this.c=this.layer.getContext("2d");
        }
        this.layer.left=a.width;
        this.layer.width=w;
        this.layer.height=a.height;
        this.layer.opacity=1;
        this.controls=[];
        this.dirty=true;
    }
    scroll(delta){
        if(this.active)return;
        if(this.browse)this.page=limit(this.page+delta,0,this.maxPage||0);
        else this.offset=limit(this.offset+delta*68,0,this.maximum);
        this.dirty=true;
    }
    layout(){
        let y=0;
        for(const m of devices){
            m.start=y;
            m.span=this.folded.has(m.key)?44:m.height;
            y+=m.span+10;
        }
        this.maximum=Math.max(0,y-(this.h-header));
        this.offset=limit(this.offset,0,this.maximum);
    }
    jump(m){
        this.browse=false;
        this.folded.delete(m.key);
        this.layout();
        this.offset=Math.min(this.maximum,m.start);
        this.dirty=true;
    }
    watch(y,h,paint,keys=false){
        if(this.oy+y+h<=header||this.oy+y>=this.h)return;
        this.live.push({x:this.ox,y:this.oy,paint,keys});
        if(keys)this.keyboardVisible=true;
    }
    keysChanged(){
        const travel=this.ui.app.action?.data;
        if(!this.keyboardVisible||!travel)return false;
        this.pressed??=new Uint8Array(88);
        let dirty=false;
        for(let i=0;i<88;i++){
            const down=+(travel[2*i]>.08);
            if(this.pressed[i]!==down){this.pressed[i]=down;dirty=true;}
        }
        return dirty;
    }
    draw(){
        const {c,rack:r,peaks}=this;
        const refresh=this.dirty||this.revision!==r.revision;
        const meters=refresh||(this.previous!==peaks&&(peaks.left||peaks.right||peaks.preL||peaks.preR||
            this.previous?.left||this.previous?.right||this.previous?.preL||this.previous?.preR));
        const keyboard=this.keysChanged();
        if(!meters&&!keyboard)return;
        this.previous=peaks;
        c.save();
        c.scale(this.scale,this.scale);
        if(refresh){
            this.dirty=false;
            this.revision=r.revision;
            this.controls.length=this.live.length=0;
            this.keyboardVisible=false;
            this.box(0,0,width,this.h,0,"#0b0c10");
            this.top=header;
            this.layout();
            if(this.browse)this.library();
            else for(const m of devices){
                const y=header+m.start-this.offset;
                if(y+m.span<=header||y>=this.h)continue;
                this.ox=10;this.oy=y;
                c.save();c.translate(10,y);
                m.draw(this,m,this.folded.has(m.key));
                c.restore();
                this.ox=this.oy=0;
            }
            this.top=0;
            if(this.maximum&&!this.browse)this.scrollbar();
            this.master();
        }
        if(this.live.length){
            this.clip(0,header,width,this.h-header);
            for(const region of this.live){
                if(!refresh&&!(region.keys?keyboard:meters))continue;
                c.save();c.translate(region.x,region.y);region.paint();c.restore();
            }
            c.restore();
        }
        if(meters)this.output();
        c.restore();
    }
    scrollbar(){
        const track=this.h-header-10;
        const thumb=Math.max(34,track*track/(track+this.maximum));
        const span=track-thumb,top=header+this.offset/this.maximum*span;
        const hot=this.hit("scroll",545,header,15,track,(_,y)=>{
            const grab=y>=top&&y<=top+thumb?y-top:thumb/2;
            const drag=(_,my)=>this.offset=limit((my-grab-header)/span)*this.maximum;
            drag(0,y);
            return drag;
        });
        this.box(550,header,4,track,2,"#1d1f24");
        this.box(550,top,4,thumb,2,hot?gold:"#565864");
    }
    output(){
        const {left,right,guard}=this.peaks;
        this.meter(158,17,139,5,left);
        this.meter(158,25,139,5,right);
        const peak=db(Math.max(left,right));
        this.box(300,11,48,24,0,"#1a1b21");
        this.text(peak<=-90?"−∞":peak.toFixed(1),344,23,12,guard<.999?"#ff9072":"#a2e6cf","right",mono);
    }
    master(){
        const r=this.rack,custom=r.index>=patches.length;
        this.box(0,0,width,header,0,"#1a1b21");
        this.box(0,0,1,this.h,0,"#3c3c40");
        for(const [i,len] of [4,8,12,7,10,5].entries())this.box(16+i*4,23-len,2.3,2*len,1,gold);
        this.text("Studio Rack",50,22,17,white,"left","Segoe UI Semibold");
        this.text("L",151,18,9,gray,"center",mono);this.text("R",151,28,9,gray,"center",mono);
        const hot=this.rotary("trim",352,7,82,32);
        this.box(353,10,78,26,5,hot?"#4c4034":"#292a32");
        this.text(display("trim",this.p.trim),392,23,13,gold,"center",mono);
        this.button("bypass",440,10,69,26,r.bypass?"Bypassed":"Bypass",()=>{r.bypass=!r.bypass;r.flush();},r.bypass?"#ffb379":null);
        const close=this.hit("close",516,3,42,38,()=>this.ui.choose("rack"));
        for(const s of [-1,1])this.line(531,23-s*6,543,23+s*6,close?gold:white,1.6);
        const open=this.hit("presets",12,45,367,36,()=>{
            this.browse=!this.browse;this.bank=Math.floor(r.index/10);this.page=0;
        });
        this.box(12,45,368,36,6,open?"#383137":"#0d0e13");
        for(let i=0;i<3;i++)this.line(25,59+4*i,38,59+4*i,gold,1.6);
        this.text(custom?"S"+(r.index-patches.length+1):no(r.index),51,63,14,gold,"left",mono);
        this.text(r.current.name+(r.edited?"  *":""),80,62,15,white);
        this.text(custom?"User":banks[Math.floor(r.index/10)],343,63,12,gray,"right");
        this.chevron(361,63,this.browse,gold);
        for(const dir of [-1,1]){
            const x=425+dir*20;
            const over=this.hit("step"+dir,x-18,45,36,36,()=>{
                const n=patches.length;
                r.select(((custom?dir>0?-1:0:r.index)+n+dir)%n);
                this.bank=Math.floor(r.index/10);this.page=0;
            });
            this.box(x-18,45,36,36,5,over?"#544437":"#2d2e36");
            for(const s of [-1,1])this.line(x-2*dir,63-5*s,x+3*dir,63,white,1.4);
        }
        this.button("save",470,45,77,36,"Save",()=>{this.browse=true;this.bank=banks.length;this.page=0;},gold);
        this.box(0,88,width,36,0,"#111217");
        if(this.browse){
            this.text("Presets",18,104,14,white);
            this.button("back",449,92,97,25,"Back to rack",()=>{this.browse=false;});
            return;
        }
        const atEnd=this.maximum&&this.offset>=this.maximum-1;
        const focused=atEnd?devices.at(-1):devices.filter(m=>m.start<=this.offset+20).at(-1);
        const edges=[9,118,197,306,443,550];
        devices.forEach((m,i)=>{
            const x=edges[i],w=edges[i+1]-x;
            const on=focused===m,over=this.hit("jump-"+m.key,x,88,w,36,()=>this.jump(m));
            if(on||over)this.box(x,88,w,32,2,"#23242d");
            if(on)this.box(x,118,w,2,1,m.color);
            this.dot(x+16,104,3,this.p[m.key]&&!r.bypass?m.color:"#575965");
            this.text(m.label,x+w/2+6,103,13,on||over?white:"#c6c6d1","center");
        });
    }
    button(id,x,y,w,h,label,run,on=null){
        const hot=this.hit(id,x,y,w,h,run);
        this.box(x,y,w,h,5,on||(hot?"#48434a":"#30313a"));
        this.text(label,x+w/2,y+h/2,13,on?"#171519":white,"center");
    }
    chevron(x,y,up,color){
        for(const s of [-1,1])this.line(x+s*5,y+(up?2:-2),x,y+(up?-3:3),color,1.6);
    }
    chassis(m,top,bottom,edge,ink=white){
        const {key,span:h,color}=m;
        this.box(0,0,534,h,10,edge);
        this.box(1,1,532,h-2,9,this.gradient(0,0,0,h,top,bottom));
        this.box(1,1,532,1,0,"rgba(255,255,255,.09)");
        const hot=this.hit("power-"+key,7,4,37,36,()=>this.rack.change(key,!this.p[key]));
        const lamp=this.p[key]?color:"#7e818d";
        this.dot(25,22,13,hot?"#3e3b43":"rgba(6,7,10,.77)");
        if(this.p[key])this.halo(25,22,15,"rgba(200,185,238,.21)");
        this.arc(25,22,6.4,-1.01,4.15,lamp,1.7);
        this.line(25,13.5,25,22,lamp,1.9);
        const fold=this.hit("fold-"+key,486,2,47,39,()=>{
            if(this.folded.has(key))this.folded.delete(key);else this.folded.add(key);
        });
        this.chevron(509,22,!this.folded.has(key),fold?color:ink);
        if(!this.p[key])this.text("OFF",483,22,11,ink,"right",mono);
    }
    library(){
        const r=this.rack,user=this.bank===banks.length;
        const title=user?"Save or recall a personal preset":"Factory presets";
        this.text(title,20,153,19,white,"left","Segoe UI Semibold");
        this.text(user?(r.db?"Private storage":"This session"):"50 patches",534,154,13,gold,"right");
        for(const [i,label] of [...banks,"User"].entries()){
            this.button("bank"+i,16+i*88,181,84,33,label,()=>{this.bank=i;this.page=0;},i===this.bank?gold:null);
        }
        const entries=user?r.slots:patches.slice(this.bank*10,this.bank*10+10);
        const rows=Math.max(1,Math.floor((this.h-275)/48));
        this.maxPage=Math.max(0,entries.length-rows);this.page=limit(this.page||0,0,this.maxPage);
        entries.slice(this.page,this.page+rows).forEach((entry,index)=>{
            const i=index+this.page,id=this.bank*10+i,y=228+48*index;
            const hot=entry&&this.hit("recall"+id,16,y,user?421:527,43,()=>{r.select(id);this.browse=false;});
            this.box(16,y,527,43,6,hot?"#38343a":r.index===id?"#3a3027":"#1a1b21");
            this.text(user?"S"+(i+1):no(id),31,y+22,14,gold,"left",mono);
            this.text(entry?.name||"Empty slot",72,y+21,15,entry?white:gray);
            if(user)this.button("store"+i,440,y+6,94,31,entry?"Replace":"Store",()=>{r.store(i);this.browse=false;});
            else{
                this.text(entry.settings.space?display("decay",entry.settings.decay):"Dry",426,y+21,13,gray,"right",mono);
                devices.forEach((m,j)=>this.dot(456+j*17,y+22,4,entry.settings[m.key]?m.color:"#40414a"));
            }
        });
        if(this.maxPage){
            this.button("pageUp",17,this.h-43,110,30,"Previous",()=>this.scroll(-rows));
            this.button("pageDown",431,this.h-43,110,30,"Next",()=>this.scroll(rows));
        }
    }
}
