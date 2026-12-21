import {shots} from "./camera.js";
import {profiles} from "./kaldron.js";
import {limit} from "./motion/action.js";
import {maxVariation,maxGroove} from "./music/sampler.js";
import {response,velocityValue} from "./velocity.js";
import {RackPanel} from "./rack-ui.js";
const cream="#fcf4e6", gold="#ecc28a", dim="#c5bdb3", ink="#151310";
const clock=t=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
const simplify=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/rachmaninov/g,"rachmaninoff");
const credit=p=>p.arrangement?p.composer+"   ·   "+p.arrangement:p.composer;
const lights=["Recital","Nocturne","Studio"];

export class Controls {
    menu="";
    hits=[];
    mx=-1;my=-1;
    idle=0;
    alpha=1;
    query="";
    offset=0;
    constructor(app,library){
        this.app=app;this.library=library;
        this.rack=new RackPanel(this);
        const layer=this.layer=new Canvas(app.width,app.height);
        Object.assign(layer,{position:"relative",left:0,top:0,pointerEvents:false});
        document.canvas.add(layer);
        this.ctx=layer.getContext("2d");
        // Window events run before the frame callback and keep arriving
        // outside the canvas during SDL capture, for either mouse button.
        const move=e=>{
            this.idle=0;
            if(app.rackOpen&&!this.drag)this.rack.move(e.x,e.y);
            if(this.drag)this.drag(e.x,e.y);
            this.mx=e.x;this.my=e.y;
            if(this.orbit)return;
            let hover=this.hits.length-1;
            while(hover>=0&&!this.over(...this.hits[hover].bounds))hover--;
            if(this.drag||hover!==this.hover||this.hits[hover]?.slide)this.dirty=true;
            this.hover=hover;
        };
        window.on("mousemove",move);
        window.on("mousedown",e=>{
            if(app.stage.loading)return;
            if(this.orbit)return;
            this.flushDrag();
            this.mx=e.x;this.my=e.y;
            this.idle=0;
            if(app.rackOpen&&e.x>=app.width)return this.rack.press(e.x,e.y,e.which);
            const hit=this.hits.slice().reverse().find(b=>this.over(...b.bounds));
            if(hit){
                this.wake();
                if(hit.slide)this.drag=hit.run;
                return hit.run(e.x,e.y,e.which);
            }
            if(this.menu){this.menu="";this.wake();return;}
            const pan=this.shift||e.which===3||e.which===2;
            const id=app.cam.press(e.x/app.width,e.y/app.height,app.stage.visibleLens);
            app.stage.probe();
            this.orbit={x:e.x,y:e.y,dx:0,dy:0,pan,button:e.which,id};
            this.moved=false;
            this.drag=(x,y)=>{
                if(app.cam.anchor?.id!==id)return;
                const dx=x-(this.moved?this.mx:e.x),dy=y-(this.moved?this.my:e.y);
                if(!(dx||dy)||(!this.moved&&dx*dx+dy*dy<9))return;
                this.orbit.dx+=dx;
                this.orbit.dy+=dy;
                this.orbit.time=performance.now();
                this.moved=true;
            };
        });
        window.on("mouseup",e=>{
            this.rack.release();
            if(this.orbit&&this.orbit.button!==e.which)return;
            if(this.orbit){move(e);if(this.moved)this.tail=this.orbit;}
            if(this.orbit&&!this.orbit.pan&&!this.moved&&!app.stage.loading){
                const {x,y,id}=this.orbit;
                app.cam.focusAt(x/app.width,y/app.height,id);
                this.mark=performance.now();
            }
            this.drag=this.orbit=null;
            this.wake();
        });
        const blur=window._onblur;
        window._onblur=()=>{this.rack.release();this.drag=this.orbit=this.tail=null;this.shift=false;blur?.();};
        window.on("wheel",e=>{
            if(app.stage.loading||!e.yrel)return;
            this.idle=0;
            if(app.rackOpen&&e.x>=app.width){
                this.rack.scroll(Math.sign(e.yrel));
            }else if(this.menu==="library"){
                this.offset=limit(this.offset+Math.sign(e.yrel)*3,0,Math.max(0,this.matches.length-this.rows));
                this.wake();
            }else if(!this.menu){
                this.flushDrag();
                if(this.orbit)this.moved=true;
                app.cam.zoom(e.yrel,e.x/app.width,e.y/app.height,!!this.orbit,app.stage.visibleLens);
                app.stage.probe();
            }
        });
        window.on("keydown",e=>this.key(e.keyCode));
        window.on("keyup",e=>{if(e.keyCode===16)this.shift=false;});
    }
    flushDrag(dt){
        // Distribute bursts of mouse reports across refreshes. The residual
        // survives button-up so even a short flick moves the full distance.
        const p=this.orbit||this.tail;
        if(!p)return;
        if(this.app.cam.anchor?.id!==p.id||!(p.dx||p.dy)){this.tail=null;return;}
        const k=dt&&p.dx*p.dx+p.dy*p.dy>.04?1-Math.exp(-dt/.006):1;
        const dx=p.dx*k,dy=p.dy*k;
        this.app.cam.drag(dx,dy,p.pan,this.app.height);
        this.app.cam.input=p.time;
        p.dx-=dx;p.dy-=dy;
        if(k===1)this.tail=null;
    }
    resize(){
        this.layer.width=this.app.width;this.layer.height=this.app.height;
        this.hits=[];this.drag=this.orbit=this.tail=null;
        this.rack.resize();
        this.wake();
    }
    wake(){this.idle=0;this.dirty=true;}
    scoreChanged(){
        this.bins=new Float32Array(460);
        const score=this.app.score;
        for(const n of score.notes){
            const i=Math.floor(n.time/score.duration*this.bins.length);
            this.bins[i]+=n.velocity**2;
        }
        this.wake();
    }
    choose(which){
        if(which==="rack"){
            this.menu="";
            this.rack.browse=false;
            this.app.rackOpen=!this.app.rackOpen;
            this.app.resize();
            return;
        }
        this.menu=this.menu===which?"":which;
        if(this.menu==="library"){this.query="";this.offset=this.app.index;}
        this.wake();
    }
    key(k){
        if(this.app.stage.loading)return;
        this.wake();
        const a=this.app;
        if(k===16)this.shift=true;
        if(k===27){
            if(this.rack.browse){this.rack.browse=false;this.rack.dirty=true;}
            else if(this.menu)this.menu="";
            else if(a.rackOpen)this.choose("rack");
            return;
        }
        if(this.menu==="library"){
            if(k===8)this.query=this.query.slice(0,-1);
            else if(k===13&&this.matches[this.offset]!==undefined){this.menu="";a.load(this.matches[this.offset],true);return;}
            else if(k===38||k===40){this.offset=limit(this.offset+k-39,0,Math.max(0,this.matches.length-1));return;}
            else if(k===32||(k>=65&&k<=90)||(k>=48&&k<=57))this.query+=String.fromCharCode(k).toLowerCase();
            this.offset=0;return;
        }
        if(k>=48&&k<=57){a.cam.choose((k-39)%10);this.menu="";}
        else if(k===32)a.toggle();
        else if(k===37||k===39)a.seek(a.time+5*(k-38));
        else if(k===36)a.seek(0);
        else if(k===67)a.cam.choose((a.cam.index+1)%shots.length);
        else if(k===76)this.choose("library");
        else if(k===69)this.choose("rack");
        else if(k===77)this.mute();
        else if(k===78||k===80)a.step(k===78?1:-1);
        else if(k===79)a.open();
        else if(k===82)a.cam.choose(a.cam.index);
        else if(k===70)window.maximized?window.restore():window.maximize();
        else if(k===68)a.cam.toggleDepth();
        else if(k===72)this.hide=!this.hide;
        else if(k===73)a.stage.stats=!a.stage.stats;
        else if(k===187||k===189)a.tempo(a.speed+(k===187?.05:-.05));
    }
    mute(){const s=this.app.sampler;s.setLevel(s.volume,!s.muted);}
    over(x,y,w,h){return this.mx>=x&&this.my>=y&&this.mx<x+w&&this.my<y+h;}
    hit(x,y,w,h,run,slide=false){
        this.hits.push({bounds:[x,y,w,h],run,slide});
        return this.over(x,y,w,h);
    }
    rect(x,y,w,h,r,color){
        const c=this.ctx;
        c.fillStyle=color;
        if(!r){c.fillRect(x,y,w,h);return;}
        c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
    }
    text(str,x,y,size,color=cream,align="left",face="Segoe UI",width=3000){
        const c=this.ctx;
        c.fontFamily=face;c.fontSize=size;c.fillStyle=color;
        c.textAlign=align;c.textBaseline="middle";
        if(c.measureText(str).width>width){
            while(str.length>1&&c.measureText(str+"…").width>width)str=str.slice(0,-1);
            str+="…";
        }
        c.fillText(str,x,y);
    }
    path(points,color,fill=false,weight=1.5){
        const c=this.ctx;
        c.beginPath();c.moveTo(...points[0]);
        for(let i=1;i<points.length;i++)c.lineTo(...points[i]);
        if(fill){c.fillStyle=color;c.fill();}
        else{c.strokeStyle=color;c.lineWidth=weight;c.stroke();}
    }
    draw(dt){
        const a=this.app,c=this.ctx,w=a.width,h=a.height;
        const now=performance.now(),stage=a.stage;
        if(a.rackOpen)this.rack.draw();
        if(stage.loading){
            const step=Math.floor((now-stage.started)/70);
            const signature=[step,stage.index,w,h,stage.status,stage.progress].join("/");
            if(this.splash===signature)return;
            this.splash=signature;
            this.hits=[];
            this.drag=this.orbit=this.tail=null;
            this.dirty=true;
            c.globalAlpha=1;
            this.rect(0,0,w,h,0,"#110f10");
            const x=w/2,y=h/2,span=Math.min(w*.68,306);
            for(let i=-4;i<=4;i++){
                const amp=(20-3*Math.abs(i))*(.77+.23*Math.sin(i*.95+step*.31));
                this.rect(x+i*6-1.5,y-72-amp,3,amp*2,1.5,gold);
            }
            this.text("OpenPiano",x,y-16,39,cream,"center","Georgia");
            this.text(profiles[stage.index].label,x,y+23,14,gold,"center");
            this.rect(x-span/2,y+65,span,2,1,"#403731");
            this.rect(x-span/2,y+65,span*stage.progress,2,1,gold);
            this.text(stage.status,x,y+89,12,dim,"center");
            return;
        }
        this.splash=null;
        this.idle+=dt;
        const target=this.hide||(!a.stage.stats&&!this.menu&&a.playing&&this.idle>3&&!this.drag)?0:1;
        const old=this.alpha;
        this.alpha=limit(this.alpha+(target?dt*6:-dt*3));
        const status=a.error||a.stage.status||(a.loading?
            (a.phase||"Reading MIDI")+"    ·    "+this.library[a.pendingIndex].title:
            !a.sampler.installed?"Run the installer for sound":"");
        const signature=[status,a.index,a.cam.index,a.stage.index,a.playing,a.sampler.muted,a.cam.aperture,a.stage.show,a.velocity,a.position,Math.floor(a.time*12)].join("-");
        const fps=a.stage.show?a.stage.fps:a.fps;
        const fade=limit(1-(now-(stage.reveal??-Infinity))/230);
        const mark=limit(1-(now-(this.mark??-Infinity))/740);
        if(!this.dirty&&!mark&&!fade&&old===this.alpha&&(!this.alpha||this.signature===signature&&(!a.stage.stats||this.prevFps===fps)))return;
        this.prevFps=fps;
        this.signature=signature;this.dirty=false;
        c.clearRect(0,0,w,h);
        this.hits=[];
        if(fade||mark)this.dirty=true;
        if(fade)this.rect(0,0,w,h,0,"rgba(17,15,16,"+fade+")");
        if(mark&&a.cam.pick){
            const [seq,u,v]=a.cam.pick,x=u*w,y=v*h;
            const r=12+Math.max(0,mark-.7)*20;
            const color=stage.focus?.focus===seq&&!stage.focus.hit?dim:gold;
            c.globalAlpha=limit(mark*2.4);
            for(const i of [-1,1])for(const j of [-1,1])
                this.path([[x+(r-7)*i,y+r*j],[x+r*i,y+r*j],[x+r*i,y+(r-7)*j]],color);
            this.rect(x-1,y-1,2,2,1,color);
            c.globalAlpha=1;
        }
        if(!this.alpha){
            if(!this.hide)this.views(w);
            return;
        }
        c.globalAlpha=this.alpha;
        const small=w<850, edge=small?16:38, center=w*.5,cy=h-105;
        const gradient=c.createLinearGradient(0,0,0,h);
        for(const [pos,opacity] of [[0,.8],[.19,0],[.67,0],[1,.94]])gradient.addColorStop(pos,"rgba(8,7,8,"+opacity+")");
        c.fillStyle=gradient;c.fillRect(0,0,w,h);
        const chipY=this.views(w);
        const chip=(x,len,label,id)=>{
            const hover=this.hit(x,chipY,len,38,()=>this.choose(id));
            this.rect(x,chipY,len,38,19,hover||this.menu===id?"#574331":"rgba(24,23,23,.80)");
            this.text(label,x+16,chipY+19,14,cream,"left","Segoe UI",len-43);
            this.path([[x+len-23,chipY+17],[x+len-19,chipY+21],[x+len-15,chipY+17]],gold);
        };
        const right=w-edge,top=chipY+49,unit=Math.min(1,(right-edge)/409);
        chip(right-136*unit,136*unit,"Lighting","lighting");
        chip(right-297*unit,153*unit,profiles[a.stage.index].label,"players");
        chip(right-409*unit,104*unit,"Library","library");
        if(status)this.text(status,edge,top+8,13,gold,"left","Segoe UI",w-2*edge);
        else if(a.stage.stats){
            const route=a.stage.show?(a.stage.ring?"DX12 shared":"DX12 readback"):"WebGL";
            const lag=a.stage.show?"    ·    "+Math.round(a.stage.delay*1000)+" ms":"";
            const size=a.stage.show?"    ·    "+a.stage.w+" × "+a.stage.h+(a.stage.photo?" Photo":" Live"):"";
            this.text(route+size+"    ·    "+fps+" FPS"+lag,edge,top+8,13,gold,"left","Segoe UI",w-2*edge);
        }
        const title=a.piece;
        if(title&&w>135){
            const y=small?cy-60:cy;
            this.text(credit(title).toUpperCase().split("").join(" "),edge,y-17,11,gold,"left","Segoe UI",small?w-2*edge:center-edge-115);
            this.text(title.title,edge,y+12,small?21:28,cream,"left","Georgia",small?w-2*edge:center-edge-110);
        }
        const play=this.hit(center-29,cy-29,58,58,()=>a.toggle());
        this.rect(center-28,cy-28,56,56,28,play?"#ffffff":cream);
        if(a.playing)for(const x of [-8,3])this.rect(center+x,cy-10,5,20,1,ink);
        else this.path([[center-6,cy-11],[center+11,cy],[center-6,cy+11]],ink,true);
        for(const s of [-1,1]){
            const x=center+s*63;
            const color=this.hit(x-20,cy-20,40,40,()=>a.step(s))?gold:cream;
            this.path([[x-7*s,cy-8],[x+5*s,cy],[x-7*s,cy+8]],color,true);
            this.rect(x+s*7-1,cy-8,2,16,1,color);
        }
        if(w>590){
            const hover=this.hit(right-184,cy-18,77,36,()=>this.choose("speed"));
            this.text(a.speed.toFixed(2)+"×",right-145,cy,15,hover?gold:cream,"center");
        }
        if(w>=710)this.fxButton(right-243,cy);
        else if(w>=320)this.fxButton(edge,cy);
        if(w>=395){
            const sound=this.hit(right-100,cy-18,100,36,()=>this.choose("sound"));
            this.rect(right-100,cy-18,100,36,18,sound?"#574331":"rgba(30,29,29,.85)");
            for(let i=0;i<3;i++){
                const x=right-84+5*i,off=[2,-3,0][i];
                this.rect(x,cy-7,1,14,0,gold);this.rect(x-1,cy+off,3,3,1,gold);
            }
            this.text(a.sampler.muted?"Muted":"Sound",right-61,cy,14);
        }else if(w>=320){
            this.hit(right-59,cy-17,59,34,()=>this.choose("sound"));
            this.text("Sound",right,cy,13,gold,"right");
        }
        const x=edge+58,length=w-2*x,yy=h-42;
        if(a.score){
            const ratio=a.time/a.score.duration;
            const seek=this.hit(x,yy-19,length,38,px=>a.seek(a.score.duration*limit((px-x)/length)),true);
            this.text(clock(a.time),edge,yy,13,gold);
            this.text(clock(a.score.duration),right,yy,13,dim,"right");
            const n=Math.floor(length/4);
            for(let i=0;i<n;i++){
                const energy=this.bins[Math.floor(i/n*this.bins.length)];
                const amp=1+Math.min(11,4.8*Math.sqrt(energy));
                this.rect(x+i*length/n,yy-amp,2,2*amp,0,i/n<ratio?gold:"rgba(248,239,226,.46)");
            }
            this.rect(x+ratio*length-1,yy-15,2,30,1,cream);
            if(seek)this.text(clock(a.score.duration*(this.mx-x)/length),this.mx,yy-28,12,cream,"center");
        }
        if(this.menu)this.popup(right,top,h,w);
    }
    fxButton(x,y){
        const selected=this.app.rackOpen;
        const hover=this.hit(x,y-17,51,34,()=>this.choose("rack"));
        this.rect(x,y-16,51,32,10,selected?gold:hover?"#574331":"#292623");
        this.text("FX",x+21,y,13,selected?ink:cream,"center");
        this.rect(x+35,y-3,6,6,3,this.app.sampler.rack.bypass?"#827972":selected?"#226155":"#8ae1bd");
    }
    // Keep the views on the stage. These are vector symbols in the HUD,
    // independent of the player, the native renderer and its render queue.
    views(w,available=w){
        const a=this.app,c=this.ctx;
        const left=w<850?16:38;
        const space=available-2*left,stack=space<860;
        if(space<210)return 49;
        const y=49,gap=space<610?3:6;
        const cell=Math.min(38,Math.floor((space+gap)/shots.length)-gap);
        c.save();
        c.globalAlpha=.64+.36*this.alpha;
        for(let i=0;i<shots.length;i++){
            const x=left+i*(cell+gap);
            const selected=a.cam.index===i;
            const hover=this.hit(x,y,cell,38,()=>{
                this.menu="";
                a.cam.choose(i);
                this.wake();
            });
            const radius=Math.min(11,cell*.29);
            this.rect(x,y,cell,38,radius,selected?"#ffdfac":hover?"#b29774":"rgba(215,198,176,.24)");
            this.rect(x+1,y+1,cell-2,36,radius-1,selected?gold:hover?"#47362a":"rgba(13,12,14,.85)");
            this.viewIcon(i,x+cell/2,y+19,selected?ink:gold);
        }
        c.restore();
        return stack?y+46:y;
    }
    viewIcon(i,x,y,color){
        const c=this.ctx;
        c.save();c.translate(x,y);
        c.strokeStyle=c.fillStyle=color;c.lineWidth=1.45;c.lineCap=c.lineJoin="round";
        const stroke=(...p)=>{
            c.beginPath();c.moveTo(p[0],p[1]);
            for(let j=2;j<p.length;j+=2)c.lineTo(p[j],p[j+1]);
            c.stroke();
        };
        const circle=(x,y,r)=>{c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.stroke();};
        const box=(x,y,w,h,r=2)=>{c.beginPath();c.roundRect(x,y,w,h,r);c.stroke();};
        switch(i){
            case 0: // keyboard
                box(-9,-6,18,12);
                for(const k of [-4.5,0,4.5]){
                    c.fillRect(k-1.45,-6,2.9,7);
                    stroke(k,1,k,6);
                }
                break;
            case 1: // pianist on a bench
                circle(-4,-6,2.2);
                stroke(-4,-1,-4,4,1,4,3,8);
                stroke(-4,-1,0,1,4,0);
                stroke(-8,5,-4,5);stroke(-7,5,-7,8);
                stroke(4,-3,9,-3,9,8);
                break;
            case 2: // grand with raised lid
                stroke(-9,-2,8,-2,8,2,-5,2,-5,0,-9,0,-9,-2);
                stroke(-6,-2,-6,-8,8,-2);
                stroke(-4,3,-4,8);stroke(6,3,6,8);
                break;
            case 3: // overhead
                for(const side of [-1,1]){
                    stroke(-9,4*side,-9,7*side,-5,7*side);
                    stroke(9,4*side,9,7*side,5,7*side);
                }
                circle(0,0,3.5);c.fillRect(-1,-1,2,2);
                break;
            case 4: // sight line along the keys
                stroke(-9,-3,0,-6,9,-3,0,0,-9,-3);
                stroke(-9,1,0,4,9,1);stroke(-9,5,0,8,9,5);
                break;
            case 5: // hammers
                for(let j=0;j<3;j++){
                    const dx=-7+j*6,dy=j===1?-8:-4;
                    stroke(dx,7,dx+2,dy+3);
                    box(dx,dy,4,3,1);
                }
                break;
            case 6: // director
                box(-9,-6,12,12,2.5);
                stroke(3,-2,9,-5,9,5,3,2);circle(-4,-1,1.5);
                break;
            case 7:case 8: // mirrored hands
                if(i===8)c.scale(-1,1);
                stroke(-5,8,-8,2,-8,-3,-7,-4,-5,-3,-5,0,-5,-6,-4,-7,-2,-6,-2,-1,
                    -2,-8,0,-9,1,-8,1,-1,1,-6,3,-7,4,-6,4,1,7,-2,9,-1,9,0,4,8,-5,8);
                break;
            case 9: // portrait
                circle(0,-3,3.8);stroke(-7,7,-6,4,-3,2,3,2,6,4,7,7);
                break;
        }
        c.restore();
    }
    popup(right,top,h,w){
        const a=this.app,id=this.menu;
        const split=id==="sound"&&right>=580;
        const width=Math.min(right-12,id==="library"?450:split?568:284),x=right-width;
        const column=split?width/2:width;
        const panel=(y,hh)=>{
            this.rect(x,y,width,hh,15,"rgba(20,18,17,.98)");
            this.hit(x,y,width,hh,()=>{});
        };
        const row=(label,y,click,on=false,tip="",size=column)=>{
            const hover=this.hit(x+7,y,size-14,31,click);
            if(hover||on)this.rect(x+7,y,size-14,31,7,hover?"#4c3929":"#332b22");
            this.text(label,x+18,y+15,14,on?gold:cream,"left","Segoe UI",size-66);
            if(tip)this.text(tip,x+size-18,y+15,12,dim,"right");
        };
        const slider=(name,y,v,change,units,neutral,start=x)=>{
            const left=start+18,span=column-36;
            this.text(name,left,y,13,cream);
            this.text(units,left+span,y,13,gold,"right");
            this.hit(left-6,y+6,span+12,26,mx=>change(limit((mx-left)/span)),true);
            this.rect(left,y+17,span,3,1,"#4a433c");
            this.rect(left,y+17,v*span,3,1,gold);
            if(neutral!==undefined)this.rect(left-1+neutral*span,y+13,2,11,1,dim);
            this.rect(left-5+v*span,y+13,10,10,5,cream);
        };
        if(id==="lighting"){
            panel(top,157);
            const lamp=a.stage.show?"Lights   ·   "+lights[a.stage.light]:"Dust   ·   "+(a.renderer.particles?"On":"Off");
            row(lamp,top+8,()=>{
                if(a.stage.show)a.stage.light=(a.stage.light+1)%lights.length;
                else a.renderer.particles=!a.renderer.particles;
            },true,"›");
            slider("Depth of field",top+60,a.cam.aperture/2,v=>a.cam.aperture=2*v,a.cam.aperture.toFixed(2));
            slider("Exposure",top+111,(a.cam.exposure+2)/3,v=>a.cam.exposure=v*3-2,a.cam.exposure.toFixed(2)+" EV");
        }else if(id==="players"){
            panel(top,18+32*profiles.length);
            profiles.forEach((p,i)=>row(p.label,top+9+i*32,()=>{this.menu="";if(i!==a.stage.index)a.stage.select(i);},a.stage.index===i,p.file?"DX12":""));
        }else if(id==="sound"){
            const s=a.sampler,step=split?49:limit(Math.floor((h-272)/8),36,49);
            const height=step*(split?4:8)+(split?120:157),y=Math.max(5,h-133-height);
            const first=y+24,second=split?first:first+4*step,control=right-column;
            panel(y,height);
            if(split)this.rect(control,y+16,1,height-32,0,"#413831");
            slider("Volume",first,s.volume,v=>s.setLevel(v),Math.round(s.volume*100)+"%");
            const register=(name,key,top)=>{
                const value=s[key];
                slider(name,top,(value+1)/2,v=>s[key]=Math.abs(v-.5)<.008?0:Math.round(v*200-100)/100,
                    (value>0?"+":"")+value.toFixed(2),.5);
            };
            register("Bass","bass",first+step);
            register("Treble","treble",first+2*step);
            slider("String resonance",first+3*step,s.resonance,v=>s.resonance=v,Math.round(s.resonance*100)+"%");
            row(s.muted?"Unmute":"Mute",y+height-43,()=>this.mute(),s.muted,"M",column-69);
            this.fxButton(x+column-69,y+height-28);
            slider("Velocity variation",second,s.variation,v=>s.variation=v,"±"+(s.variation*maxVariation).toFixed(1),undefined,control);
            slider("Dynamic range",second+step,(s.range+2)/4,v=>s.range=Math.round((v-.5)*80)/20,
                (s.range>0?"+":"")+s.range.toFixed(2),.5,control);
            slider("Groove",second+2*step,s.groove,v=>s.groove=Math.round(v*maxGroove)/maxGroove,
                s.groove?"±"+Math.round(s.groove*maxGroove)+" ms":"Off",undefined,control);
            const hand=second+3*step;
            slider("Velocity  ·  hands & face",hand,(a.velocity+1)/2,v=>a.velocity=velocityValue(v),
                Math.round(response(a.velocity)*100)+"%",.5,control);
            for(const [i,label] of ["Smooth","Normal","Accurate"].entries()){
                const xx=control+18+i*(column-36)/2;
                this.text(label,xx,hand+44,12,a.velocity===i-1?gold:dim,["left","center","right"][i]);
                this.hit(xx-29*i,hand+32,58,24,()=>a.velocity=i-1);
            }
            const position=a.position??.5,top=hand+Math.max(65,step+22);
            slider("Position",top,position,v=>a.position=Math.round(100*v)/100,position.toFixed(2),.5,control);
            for(const [i,label] of ["Strict","Natural","Random"].entries()){
                const xx=control+18+i*(column-36)/2;
                this.text(label,xx,top+46,12,position===i/2?gold:dim,["left","center","right"][i]);
                this.hit(xx-29*i,top+33,58,26,()=>a.position=i/2);
            }
        }else if(id==="speed"){
            const y=h-226;
            panel(y,89);
            slider("Tempo",y+22,(a.speed-.1)/1.9,v=>a.tempo(.1+1.9*v),a.speed.toFixed(2)+"×",.9/1.9);
            this.text("0.10×",x+18,y+66,12,dim);
            this.text("1.00×",x+18+(width-36)*.9/1.9,y+66,12,gold,"center");
            this.hit(x+18+(width-36)*.9/1.9-26,y+53,52,26,()=>a.tempo(1));
            this.text("2.00×",right-18,y+66,12,dim,"right");
        }else if(id==="library"){
            this.matches=[];
            const query=simplify(this.query);
            this.library.forEach((p,i)=>{if(simplify(credit(p)+" "+p.title).includes(query))this.matches.push(i);});
            const n=this.rows=Math.max(2,Math.floor((h-top-207)/45));
            this.offset=limit(this.offset,0,Math.max(0,this.matches.length-n));
            panel(top,n*45+105);
            this.text(this.query||"Type to search",x+18,top+26,16,this.query?gold:dim,"left","Segoe UI",width-97);
            this.text(String(this.matches.length),right-18,top+26,13,gold,"right");
            this.matches.slice(this.offset,this.offset+n).forEach((index,i)=>{
                const p=this.library[index],y=top+49+i*45;
                if(this.hit(x+6,y,width-12,44,()=>{this.menu="";a.load(index,true);})||index===a.index)
                    this.rect(x+7,y,width-14,44,6,"#433326");
                this.text(p.title,x+18,y+14,14,cream,"left","Segoe UI",width-78);
                this.text(credit(p),x+18,y+32,12,dim,"left","Segoe UI",width-44);
                if(p.seconds)this.text(clock(p.seconds),right-16,y+16,12,gold,"right");
            });
            row("Open a MIDI file…",top+n*45+61,()=>{this.menu="";a.open();},false,"O");
        }
    }
}
