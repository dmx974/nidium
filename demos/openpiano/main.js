import { concerto } from "./music/concerto.js";
import { Sampler } from "./music/sampler.js";
import { importScore } from "./music/import.js";
import { limit, ease, after } from "./motion/action.js";
import { Renderer } from "./renderer.js";
import { Camera, shots } from "./camera.js";
import { Stage,profiles } from "./kaldron.js";
import { Controls } from "./ui.js";
import { dockWidth } from "./rack-ui.js";
import { concertVelocity } from "./velocity.js";

const featured=["141","041","015","029","192","031"];
const catalogue=JSON.parse(File.readSync("music/catalogue.json",{encoding:"utf8"}));
const idOf=p=>p.path.slice(9,12);
// Local arrangements are separate from the downloadable catalogue.
const concertos=concerto.filter(p=>File.statSync("assets/"+p.path));
const library=featured.map(id=>catalogue.find(e=>idOf(e)===id))
    .concat(catalogue.filter(p=>!featured.includes(idOf(p))&&File.statSync("assets/"+p.path)));
library.splice(1,0,...concertos);
// The samples come apart (install.bat, sh install.sh): said in the window, six scores play without a sound meanwhile.
require("AssetNotice").check({name:"OpenPiano",files:["assets/bank.json"],
    detail:"No sound without the samples of the piano (1.3 GB). Six scores play, silent, meanwhile."});

function report(e){ console.log("[openpiano] "+e+"\n"+e.stack); }

class Concert {
    index=0;
    loading=false;
    playing=false;
    speed=1;
    velocity=concertVelocity;
    position=.5;
    time=0;
    elapsed=0;
    activity=0;
    fps=0;
    error="";
    constructor(){
        const root=document.canvas;
        const canvas=new Canvas(window.innerWidth,window.innerHeight);
        Object.assign(canvas,{position:"relative",left:0,top:0,pointerEvents:false});
        root.add(canvas);
        this.cam=new Camera();
        this.renderer=new Renderer(canvas);
        this.sampler=new Sampler();
        this.resize();
        this.stage=new Stage(this);
        this.ui=new Controls(this,library);
        if(profiles.length>2&&!process.argv.includes("--portable")){
            this.cam.choose(1);
            this.cam.current=this.cam.goal.slice();
        }
        window.addEventListener("resize",()=>this.resize());
    }
    resize(){
        this.fullWidth=Math.max(1,window.innerWidth);
        this.height=Math.max(1,window.innerHeight);
        this.width=this.fullWidth-(this.rackOpen?dockWidth(this.fullWidth):0);
        this.renderer.resize(this.width,this.height);
        this.ui?.resize();
    }
    installScore(index,result,play){
        const {player,action,score,sounds,timing,until}=result;
        this.loadStats=timing;
        this.openingEnd=until;
        this.sampler.use(score,sounds,player.notes);
        this.player=player;
        this.action=action;
        this.score=score;
        this.index=index;
        this.piece=library[index];
        this.time=this.restTime=0;
        this.lastT=undefined;
        this.ui.scoreChanged();
        this.loading=false;
        this.autoplay=play&&this.stage.loading;
        if(play&&!this.autoplay)this.toggle();
    }
    // A small LRU avoids running the fingering solver again when stepping
    // between songs. External files are read anew to pick up edits.
    libraryCache=new Map();
    async load(index,play=false) {
        this.sampler.stop();
        this.autoplay=this.playing=false;
        this.loading=true;
        this.sampler.progress=0;
        this.error="";
        const piece=library[index];
        const job=this.job=(this.job||0)+1;
        const active=()=>this.job===job;
        this.openingEnd=this.waitingForMotion=undefined;
        this.pendingIndex=index;
        const progress=phase=>{if(active()){this.phase=phase;this.ui.wake();}};
        try{
            const path=piece.local || (featured.includes(idOf(piece))?"music/":"assets/")+piece.path;
            const cached=this.libraryCache.get(path);
            const result=cached||await importScore(path,piece,this.sampler,active,progress,
                intro=>this.installScore(index,intro,play));
            if(!active())return;
            const {player,action,score,timing}=result;
            if(!piece.local){
                this.libraryCache.delete(path);
                this.libraryCache.set(path,result);
                if(this.libraryCache.size>2)this.libraryCache.delete(this.libraryCache.keys().next().value);
            }
            if(this.openingEnd!==undefined){
                // Only swap the hand plan. Keep the running mixer and playback
                // cursor intact, including any tempo edit made during import.
                const resume=this.waitingForMotion;
                this.openingEnd=this.waitingForMotion=undefined;
                this.loadStats={...this.loadStats,...timing};
                this.sampler.extend(player.notes);
                this.player=player;
                this.action=action;
                this.lastT=undefined;
                this.loading=false;
                if(resume)this.toggle();
            }else this.installScore(index,cached?{...result,timing:{cached:true}}:result,play);
            console.log("[openpiano] "+piece.title+", "+player.notes.length+" fingered, "+
                (score.notes.length-player.notes.length)+" audio only "+JSON.stringify(this.loadStats));
        }catch(e){
            if(!active())return;
            this.job++;
            this.loading=false;
            if(this.openingEnd!==undefined){
                this.sampler.stop();
                this.autoplay=this.playing=false;
            }
            this.error=e.message;
            this.ui.wake();
            report(e);
        }
    }
    toggle(){
        if(this.loading||!this.score)return;
        if(this.time>=this.score.duration)this.time=0;
        this.playing=!this.playing;
        if(this.playing)this.sampler.play(this.time,this.speed);
        else this.sampler.stop();
    }
    seek(t) {
        if(!this.score)return;
        this.restTime=0;
        this.time=limit(t,0,this.score.duration);
        if(this.openingEnd!==undefined){
            const resume=this.waitingForMotion??this.playing;
            if(this.time>=this.openingEnd){
                this.waitingForMotion=resume;
                this.sampler.stop();
                this.playing=false;
                this.loading=true;
                this.ui.wake();
                return;
            }
            this.waitingForMotion=undefined;
            this.loading=false;
            this.playing=resume;
        }
        if(this.playing)this.sampler.play(this.time,this.speed);
    }
    tempo(rate){
        const speed=Math.round(limit(rate,.1,2)*100)/100;
        if(speed===this.speed)return;
        this.speed=speed;
        if(this.playing)this.sampler.tempo(speed);
    }
    step(direction){this.load(((this.loading?this.pendingIndex:this.index)+direction+library.length)%library.length,this.playing);}
    open(){
        window.openFileDialog(["mid","midi","kar"],files=>{
            if(!files?.length)return;
            const file=files[0];
            const path=typeof file==="string"?file:file.filename||file.path;
            if(!path){this.error="Cannot read this MIDI file";this.ui.wake();return;}
            const existing=library.findIndex(entry=>entry.local===path);
            if(existing>=0)return this.load(existing,true);
            const title=path.split(/[\\/]/).pop().replace(/\.(mid|midi|kar)$/i,"");
            library.push({local:path,path:"",title,composer:"Local MIDI"});
            this.load(library.length-1,true);
        });
    }
    tick(dt){
        this.ui.flushDrag(dt);
        this.sampler.flushTouch();
        this.elapsed+=dt;
        const r=this.renderer;
        if(this.autoplay&&!this.stage.loading&&!this.loading){this.autoplay=false;this.toggle();}
        if(this.playing) {
            this.time=this.sampler.time();
            if(this.openingEnd!==undefined&&this.time>=this.openingEnd)this.seek(this.time);
            if(this.time>=this.score.duration){
                this.toggle();
                this.time=this.score.duration;
            }
        }
        if(this.player){
            if(!this.playing&&this.time>=this.score.duration)this.restTime=Math.min(3,this.restTime+dt);
            else this.restTime=0;
            const t=this.waitingForMotion!==undefined?this.lastT??0:
                this.time+this.restTime+(this.playing&&this.stage.show?this.speed*this.stage.delay:0);
            this.activity+=(Number(this.playing)-this.activity)*(1-Math.exp(-dt*3));
            if(this.lastT!==t||this.touch!==this.sampler.lastTouch||this.player.velocity!==this.velocity||
                this.player.position!==this.position||this.player.seed!==(this.sampler.seed??0)){
                this.touch=this.sampler.lastTouch;
                this.player.articulate(t,this.sampler.velocities,this.sampler.offsets,this.sampler.groove,this.position,this.sampler.seed);
                this.player.at(t,this.velocity);
                this.action.at(t,this.sampler);
                this.lastT=t;
            }
            const pedals=this.score.pedals;
            const i=after(pedals,t+.085);
            let pedal=0;
            for(let j=Math.max(0,i-12);j<i;j++){
                const p=pedals[j];
                pedal=Math.max(pedal,ease((t-p.time+.085)/.085)*ease((p.time+p.duration+.07-t)/.07));
            }
            this.cam.update(dt,this.width/this.height,this.player);
            if(this.stage.show){
                if(this.stage.present())r.present(this.stage,this.cam,this.elapsed);
            }
            else if(!this.stage.loading){
                r.preparePortable();
                if(r.visible)r.actor.pose(this.player,t,this.elapsed,this.activity,pedal);
                r.render(this.cam,this.action.data,pedal,this.elapsed);
            }
            this.stage.submit(t,pedal);
        }
        this.ui?.draw(dt);
    }
}
window.addEventListener("ready",()=>{
    try{
        const app=globalThis.openPiano=new Concert();
        app.load(0,process.argv.includes("--play"));
        let start=performance.now(),last=start,count=0;
        function frame(stamp){
            const now=Number.isFinite(stamp)?stamp:performance.now(),dt=limit((now-last)*.001,.001,.1);
            last=now;
            count++;
            if(now-start>=1000) {
                app.fps=Math.round(1000*count/Math.max(1,now-start));
                count=0; start=now;
            }
            try{app.tick(dt);window.requestAnimationFrame(frame);}catch(e){report(e);}
        }
        window.requestAnimationFrame(frame);
    }catch(e){report(e);}
});
