// Run with Node from this demo. The portable checks need no renderer.
// --native adds a private Kaldron viewport and both sides of the arm solve.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {randomBytes} from "node:crypto";
import {setImmediate as next} from "node:timers/promises";

process.chdir(path.join(import.meta.dirname,".."));
globalThis.File={statSync:()=>false,readSync:(name,options)=>fs.readFileSync(name,options)};
const {parseMidi,planPerformance,scoreWorker}=await import("../vendor/score.js");
const {gesture,passage}=await import("../motion/concert.js");
const {analyse,harmony}=await import("../motion/harmony.js");
const {phrasing,phrasingPlan}=await import("../motion/phrasing.js");
const {nuances}=await import("../motion/expression.js");
const {Performer}=await import("../motion/performer.js");
const {Action,prepare,depression,surface,finish}=await import("../motion/action.js");
const {Camera}=await import("../camera.js");
const {Controls}=await import("../ui.js");
const {concertVelocity,response}=await import("../velocity.js");
const {Sampler,command,recording,mixBlock,strikes,maxVariation,dynamicCenter,grooveOffsets,registerLevels}=await import("../music/sampler.js");
const {sequence,timbres,pack,audioWorker,calibration}=await import("../music/sequence.js");
const {unpack,pose}=await import("../music/import.js");
const bytes=f=>Uint8Array.from(fs.readFileSync(f)).buffer;
const song=parseMidi(bytes("music/classics/141.mid"),"Clair de lune");
const plan=planPerformance(song.notes,song.pedals);
let raw;
const result=scoreWorker.call({send:d=>{if(d.notes)raw=d;}},{bytes:bytes("music/classics/141.mid"),title:"Clair de lune"});
const decoded=finish(unpack(raw.notes));
assert.deepEqual(decoded,song.notes);
const prepared=finish(pose(decoded,result.played));
assert.deepEqual(audioWorker(calibration,raw).events,pack(sequence(song)));
assert.match(scoreWorker.call({},{bytes:new ArrayBuffer(0)}).error,/Standard MIDI/);
const {events,keysDown}=prepare(plan.notes);
const musician=new Performer(events,true),action=new Action(keysDown);
const at=t=>{
    musician.at(t);
    action.at(t);
    return gesture(musician,t,t,1,0);
};
assert.equal(plan.unplayed.length,0);
assert.equal(events.length,1490);
for(const n of events){
    assert.equal(depression(n,n.time),1);
    assert.ok(n.down<=n.time&&n.release>=n.time&&n.leave<=n.up);
}
const repeat=events.filter(n=>n.pitch===events[0].pitch);
assert.ok(new Set(repeat.map(n=>n.x)).size>2);
// A 27.6 ms leap followed by a repeated note. Even a frame arriving
// 16 ms late should still see the old key returning under its own spring.
{
    const run=prepare([60,72,72].map((pitch,id)=>{
        const time=.1+id*.02764;
        return {id,pitch,time,release:time+.012,hand:"right",finger:1,velocity:.8};
    }));
    const [low,high,again]=run.events;
    const keyboard=new Action(run.keysDown);
    assert.ok(low.leave<high.down&&low.up>high.onset);
    assert.ok(keyboard.at(low.onset+.016)[2*(60-21)]>.8);
    assert.ok(high.up<=again.down);
    const index=2*(72-21);
    assert.equal(keyboard.at(high.up)[index],0);
    assert.equal(keyboard.at(again.onset)[index],1);
}
const test=at(56.4);
prepared.player.at(56.4);
assert.deepEqual(gesture(prepared.player,56.4,56.4,1,0),test);
at(33.5);
assert.deepEqual(at(56.4),test);
assert.equal(new Set(nuances.map(x=>JSON.stringify([x.brow,x.gaze,x.breath,x.lips]))).size,256);
const faces=[48,58,64,12].map(t=>at(t));
// The sustained note softens the lids without closing them completely.
// Keep spontaneous blinks, a small smile and a quiet head movement.
assert.ok(faces[0].blink>.2&&faces[0].blink<.6&&faces[1].blink>.9&&faces[2].blink<.05);
assert.ok(faces[0].face.MouthSmileLeft>.08&&faces[0].face.MouthSmileLeft<.25&&faces[1].face.MouthPressLowerRight>.28);
assert.ok(Math.abs(faces[0].torso.head[0]-faces[1].torso.head[0])<4);
assert.ok(faces.every(g=>g.face.JawOpen===0));
// Use the same attacks for both takes. A velocity edit changes force,
// while a faster tempo, a hand leap or a wider chord raises difficulty.
const phrase=(dx,pitches)=>[{clusters:Array.from({length:14},(_,i)=>{
    const time=i*.21;
    return {time,x:i%2*dx,notes:pitches.map(pitch=>({time,id:i,pitch,velocity:.31}))};
})}];
const line=phrase(10,[60]);
const simple=passage(line,1.25);
assert.ok(passage(line,1.25,{speed:1.7}).difficulty>simple.difficulty);
assert.ok(passage(phrase(210,[60]),1.25).difficulty>simple.difficulty);
assert.ok(passage(phrase(10,[60,64,72]),1.25).difficulty>simple.difficulty);
const powerful=passage(line,1.25,{velocities:Array(14).fill(.92)});
assert.ok(powerful.strength>simple.strength+.5);
assert.equal(powerful.difficulty,simple.difficulty);
assert.ok(passage(line,1.25,{speed:1.7}).rate>simple.rate);
// Isolate the inputs. Chord size, note rate, played force, tempo and
// travel difficulty must each have a measurable effect on amplitude.
{
    const notes=Array.from({length:241},(_,time)=>({time,velocity:.65,pitch:65}));
    const chord=notes.flatMap(n=>Array.from({length:5},(_,i)=>({...n,pitch:60+i*3})));
    const intensity=(changes={},t=80,bpm=105,score=notes)=>phrasing(score,t,bpm,{...simple,...changes}).intensity;
    const base=intensity();
    assert.ok(intensity({strength:.93})>base+.15);
    assert.ok(intensity({difficulty:1})>base+.05);
    assert.ok(intensity({rate:27})>base+.12);
    assert.ok(intensity({},80,160)>base+.025);
    assert.ok(intensity({},80,105,chord)>base+.1);
    assert.ok(intensity({},1)<base*.5&&intensity({},234)>base);
    assert.ok(intensity({},235)<intensity({strength:.96,difficulty:.97,rate:30},213));
    assert.equal(phrasingPlan(notes).cues.length,0);
    const cues=phrasingPlan(song.notes).cues;
    assert.equal(cues.length,2);
    for(const t of cues){
        const {face}=at(t);
        assert.ok(face.JawOpen>.10&&face.JawOpen<.23);
        assert.equal(at(t-.3).face.JawOpen,0);
        assert.equal(at(t+.55).face.JawOpen,0);
        assert.deepEqual(face,at(t).face);
    }
}
// The tonic pedal disambiguates the relative modes. Transpose every
// study to make sure the interpretation does not depend on the register.
const colours={};
musician.at(.81);
for(const [mode,steps] of Object.entries({
    Major:[0,2,4,5,7,9,11],Minor:[0,2,3,5,7,8,10],Dorian:[0,2,3,5,7,9,10],
    Phrygian:[0,1,3,5,7,8,10],Lydian:[0,2,4,6,7,9,11],Mixolydian:[0,2,4,5,7,9,10],
    Locrian:[0,1,3,5,6,8,10],"Harmonic minor":[0,2,3,5,7,8,11],"Melodic minor":[0,2,3,5,7,9,11],
    "Whole tone":[0,2,4,6,8,10],Diminished:[0,1,3,4,6,7,9,10]
}))for(const root of [0,5,9]){
    const notes=[{time:0,pitch:36+root,duration:4,velocity:1},
        ...steps.map((x,i)=>({time:i*.18,pitch:60+root+x,duration:.23,velocity:.8}))];
    const result=analyse(notes,null,.81);
    assert.equal(result.mode,mode);
    const take={notes,tempos:[{time:0,bpm:84},{time:2,bpm:140}],speed:.5};
    assert.equal(harmony(null,.81,take).bpm,42);
    assert.equal(harmony(null,2.27,take).bpm,70);
    if(root===0)colours[mode]=gesture(musician,.81,.81,1,0,{notes,seed:113});
}
// Change only the harmony input, leaving the playing hands, tempo,
// dynamics, phrase timing and random offsets exactly the same.
const bright=colours.Lydian,dark=colours.Phrygian;
assert.deepEqual(bright.hands,dark.hands);
assert.ok(Math.abs(bright.torso["eye.l"][0]-dark.torso["eye.l"][0])>.1);
assert.ok(Object.keys(bright.face).some(key=>/^Mouth/.test(key)&&Math.abs(bright.face[key]-dark.face[key])>.02));
assert.equal(bright.face.JawOpen+dark.face.JawOpen,0);
musician.at(12);
const expression=(seed,value)=>gesture(musician,12,12,1,0,{seed,velocities:new Float32Array(song.notes.length).fill(value)});
const delicate=expression(731,.1),accented=expression(731,.96);
assert.deepEqual(delicate,expression(731,.1));
assert.notDeepEqual(delicate.face,expression(998,.1).face);
assert.ok(accented.face.JawClenchLeft>delicate.face.JawClenchLeft);
assert.ok(accented.face.NasalFlareRight>delicate.face.NasalFlareRight);
assert.notEqual(delicate.torso["eye.l"][0],delicate.torso["eye.r"][0]);
assert.notEqual(delicate.face.BrowInnerUpLeft,delicate.face.BrowInnerUpRight);
assert.notEqual(delicate.face.MouthPurseLowerLeft,delicate.face.MouthPurseLowerRight);
// Quiet notes and accents both carry motion through the whole face.
for(const t of [12,18,48,58,64,121]){
    const a=at(t).face,b=at(t+.32).face;
    assert.ok(Object.values(b).every(Number.isFinite));
    for(const region of [/^Brow/,/^Eye/,/^Cheek/,/^Nas|^Nose/,/^Mouth/,/^Jaw/]){
        assert.ok(Object.keys(b).some(key=>region.test(key)&&Math.abs(b[key]-a[key])>1e-5),
            "No motion in "+region+" at "+t);
    }
}
const forte=events.reduce((a,b)=>a.velocity>b.velocity?a:b);
const soft=events.find(n=>n.velocity<.28);
assert.ok(forte.attack>.95&&forte.time-forte.down<=.025);
assert.equal(soft.attack,0);
const wristAt=t=>at(t).hands[forte.hand==="right"?1:0][0][1];
assert.ok(wristAt(forte.time-.1)-wristAt(forte.time+.012)>20);
const camera=new Camera();
// Check hit targets even when the transport has faded or the window is narrow.
for(const width of [360,520,720,850,1120,1440]){
    const app={cam:new Camera(),velocity:concertVelocity,position:.5,sampler:new Sampler(),speed:1};
    const s=app.sampler;
    assert.deepEqual([s.volume,s.resonance,s.variation*24,s.range,s.groove*40,Math.round(response(app.velocity)*100)],
        [.71,.88,19.5,-.35,35,132]);
    const ctx=new Proxy({},{get:()=>()=>{}});
    const ui=Object.assign(Object.create(Controls.prototype),{app,ctx,hits:[],alpha:0,viewIcon(){},text(){}});
    const menuY=ui.views(width);
    assert.equal(ui.hits.length,10);
    let end=0;
    for(const [i,{bounds:[x,y,w],run}] of ui.hits.slice(0,10).entries()){
        assert.equal(y,49);
        assert.ok(x>=end&&w>=24);
        end=x+w;
        run();
        assert.equal(app.cam.index,i);
    }
    assert.ok(end<width&&(menuY>49||end<width-38-409));
    const popup=name=>{
        ui.hits=[];ui.menu=name;
        ui.popup(width-(width<850?16:38),menuY+49,640,width);
        return ui.hits.filter(hit=>hit.slide);
    };
    assert.equal(popup("speed").length,1);
    const controls=popup("sound");
    assert.equal(controls.length,9);
    const {bounds:[left,top,span],run:position}=controls[8];
    assert.ok(top>controls[7].bounds[1]+26&&top+26<640);
    for(const x of [0,1,.5]){
        position(left+span*x);
        assert.equal(app.position,x);
    }
    for(const [index,obj,key] of [[1,app.sampler,"bass"],[2,app.sampler,"treble"],[7,app,"velocity"]]){
        const {bounds:[x,y,w],run}=controls[index];
        assert.ok(x>=0&&x+w<=width&&y>0&&y<640);
        assert.equal(obj[key],{bass:-.22,treble:.25,velocity:.58}[key]);
        run(x);assert.equal(obj[key],-1);
        run(x+w);assert.equal(obj[key],1);
        run(x+w/2);assert.equal(obj[key],0);
    }
}
console.log("Camera row, Velocity slider, passage difficulty and seeded facial asymmetry OK");
// Repeated notes may vary their touch, including at the strict end.
// A held finger must not slide when Position changes mid-note.
{
    const notes=Array.from({length:10},(_,id)=>({id,time:id*.34,pitch:62,duration:.19,
        velocity:.62,hand:"left",finger:3,release:id*.34+.19}));
    const take=position=>{
        const {events}=prepare(notes),player=new Performer(events,true);
        const velocity=notes.map(n=>n.velocity),points=[],poses=[];
        for(const n of events){
            player.articulate(n.time,velocity,null,0,position,47);
            player.at(n.time);
            const x=n.x,z=n.touchZ;
            points.push(x);poses.push(player.left.origin.toArray());
            player.articulate(n.time+.07,velocity,null,0,1-position,47);
            assert.equal(n.x,x);assert.equal(n.touchZ,z);
        }
        assert.ok(new Set(points).size===notes.length);
        return poses;
    };
    assert.notDeepEqual(take(0),take(1));
    assert.deepEqual(take(.5),take(.5));
}
camera.choose(8);
camera.update(.5,1.6,musician);
camera.zoom(-120);
const before=camera.target.clone();
at(62.9);
camera.update(.2,1.6,musician);
assert.ok(before.distanceTo(camera.target)>2);
assert.ok(camera.current[2]<344);
camera.focusAt(.4,.8);
assert.deepEqual(camera.pick.slice(1),[.4,.8]);
camera.choose(3);
assert.equal(camera.pick,null);
camera.update(1,1.6,musician);
for(const depth of [140,2850,320,735]){
    camera.beginDrag(.65,.55);
    const look=camera.eye.clone().sub(camera.target).normalize();
    const fixed=camera.eye.clone().addScaledVector(look,-depth);
    camera.drag(104,-58,true,900);
    camera.setDepth(camera.probe.id,depth);
    camera.update(1/165,1.6,musician);
    const ndc=fixed.applyMatrix4(camera.vp);
    assert.ok(Math.abs(ndc.x*720-104)<.01&&Math.abs(ndc.y*450-58)<.01);
    for(let i=0;i<200;i++)camera.drag(5,2,true,900);
    camera.update(1/165,1.6,musician);
    const here=camera.target.clone();
    camera.drag(60,0,true,900);
    camera.update(1/165,1.6,musician);
    assert.ok(Math.abs(here.applyMatrix4(camera.vp).x*720-60)<.01);
    camera.drag(70,-30,false,900);
    camera.update(1/165,1.6,musician);
}
const key=events.find(n=>n.release-n.time>.7);
const hand=key.hand==="right"?musician.right:musician.left;
at(key.time);
const x=hand.tips[key.finger-1].pos.x;
at(key.time+.32);
assert.equal(hand.tips[key.finger-1].pos.x,x);
const fastPoses=[];
for(const file of fs.readdirSync("music/classics").filter(f=>f.endsWith(".mid"))){
    const score=parseMidi(bytes("music/classics/"+file),file);
    const {events}=prepare(planPerformance(score.notes,score.pedals).notes);
    const player=new Performer(events,true);
    if(file==="031.mid"){
        // Presto agitato. The right hand leaves an octave for a low D#.
        // Check both directions of time traversal with the real fingerings.
        const defaults=new Sampler();
        const values=strikes(score.notes,113,defaults.variation,defaults.range,dynamicCenter(score.notes));
        const offsets=grooveOffsets(score.notes,events,113);
        for(const [speed,velocity,groove] of [[1,0,0],[2,concertVelocity,defaults.groove]]){
            let last,peak=0;
            for(let i=0;i<=48/speed;i++){
                const t=27.29+i*speed/165;
                player.articulate(t,values,offsets,groove);
                player.at(t,velocity);
                const hand=player.right;
                if(speed===2)fastPoses.push(gesture(player,t,t/speed,1,0,{speed,seed:113,velocities:values,offsets,groove}));
                if(last)peak=Math.max(peak,last.distanceTo(hand.origin)/speed);
                last=hand.origin.clone();
                for(const tip of hand.tips)if(tip.touch)assert.equal(tip.pos.x,tip.event.x);
            }
            assert.ok(peak>13&&peak<30,"Unexpected movement per frame "+peak);
            player.at(27.42,velocity);
            const mid=player.right.origin.x;
            player.at(27.32,velocity);
            assert.ok(player.right.origin.x>mid+90);
            player.at(27.52,velocity);
            assert.ok(player.right.origin.x<mid-90);
        }
    }
    for(let i=0;i<=80;i++){
        const t=score.duration*i/80;
        player.at(t);
        const {hands,torso,face}=gesture(player,t,t,1,0);
        assert.ok(hands.flat(3).every(Number.isFinite));
        assert.ok(Object.values(torso).flat().every(Number.isFinite));
        assert.ok(Object.values(face).every(x=>x>=0&&x<=1));
    }
}
console.log("Six scores, wrist dynamics, 256 facial nuances, seek, focus and repeated pan OK");

// Unproject with the actual view-projection matrix, independently of the
// camera controller. Also check corrections arriving several moves late.
for(const [w,h,depth] of [[1440,900,58],[640,990,290],[2440,970,3700]]){
    const aspect=w/h;
    camera.choose(1);
    camera.update(1,aspect,musician);
    const u=.73,v=.36;
    const point=camera.eye.clone().set(2*u-1,1-2*v,0).applyMatrix4(camera.vp.clone().invert());
    const ray=point.sub(camera.eye),forward=camera.target.clone().sub(camera.eye).normalize();
    point.multiplyScalar(depth/ray.dot(forward)).add(camera.eye);
    const check=(dx=0,dy=0)=>{
        camera.update(1/165,aspect,musician);
        const q=point.clone().applyMatrix4(camera.vp);
        assert.ok(Math.abs(((q.x+1)*.5-u)*w-dx)<.001);
        assert.ok(Math.abs(((1-q.y)*.5-v)*h-dy)<.001);
    };
    camera.beginDrag(u,v);
    camera.drag(119,-57,false,h);
    camera.drag(25,4,false,h);
    camera.setDepth(camera.probe.id,depth);
    check();
    camera.zoom(-64,u,v);
    camera.setDepth(camera.probe.id,depth);
    for(let j=0;j<50;j++)check();
    const distance=camera.current[2];
    assert.ok(distance<depth);
    camera.beginDrag(u,v);
    const old=camera.probe.id;
    camera.beginDrag(u,v);
    camera.drag(-84,66,true,h);
    camera.setDepth(old,7777);
    check(-84,66);
    camera.setDepth(camera.probe.id,distance);
    check(-84,66);
}
console.log("Off-axis orbit, wheel, pan, stale depth and portrait windows OK");

const pair=[{id:0,velocity:.3},{id:1,velocity:.68}];
const span=range=>{const [a,b]=strikes(pair,1,0,range);return b-a;};
assert.ok(span(-2)<.02&&Math.abs(span(0)-.38)<1e-6&&span(2)>.75);
const varied=strikes(song.notes,1,1,0);
const maxDelta=Math.max(...song.notes.map(n=>Math.abs(varied[n.id]-n.velocity)*127));
assert.ok(maxDelta>20&&maxDelta<=maxVariation+.0001);
const accent=events.find(n=>n.velocity>.62&&n.velocity<.68);
const stroke=range=>{
    musician.articulate(accent.time,strikes(song.notes,2,0,range));
    musician.at(accent.time-.09);
    return [accent.attack,musician[accent.hand].origin.y];
};
const quiet=stroke(-2),loud=stroke(2);
assert.ok(loud[0]>quiet[0]+.45&&Math.abs(loud[1]-quiet[1])>1);
const pivot=dynamicCenter(song.notes);
assert.equal(Math.round(pivot*127),36);
const vals=strikes(song.notes,42,0,2,pivot);
const shifts=grooveOffsets(song.notes,events,42);
assert.ok(Math.max(...shifts)<=.040001&&Math.min(...shifts)>=-.040001);
assert.deepEqual(shifts,grooveOffsets(song.notes,events,42));
assert.notDeepEqual(shifts,grooveOffsets(song.notes,events,43));
const straight=strikes(song.notes,1,0,0);
for(const n of song.notes){
    if(n.velocity<pivot-.01&&n.velocity>.02)assert.ok(vals[n.id]<n.velocity);
    if(n.velocity>pivot+.01&&n.velocity<.99)assert.ok(vals[n.id]>n.velocity);
    assert.ok(n.time+shifts[n.id]>=0);
}
for(const part of musician.parts)for(const finger of part.fingers){
    let last=-Infinity;
    for(const n of finger){
        musician.articulate(n.time,vals,shifts,1);
        assert.ok(n.onset>=last&&n.onset===n.time+shifts[n.id]);
        assert.equal(depression(n,n.onset),1);
        last=n.onset;
    }
}
for(const note of events)musician.articulate(note.time,straight);
// Identical notated attacks, reversed sounding order across two blocks.
const track={};
const chord=[0,1].map(id=>({time:.01,id,sample:"s",release:.2,decay:.1,level:.1,speed:1,offset:0,length:1}));
command("sample",{id:"s",data:new Int16Array(96000)},track);
command("load",pack(chord),track);
command("offsets",[.008,-.006],track);
command("touch",{groove:1},track);
command("play",{speed:1,position:0},track);
const block=()=>mixBlock.call({send(){}},{size:512,time:0,data:[new Float32Array(512),new Float32Array(512)]},track);
block();assert.deepEqual(track.voices.map(v=>v.first),[192]);
block();assert.deepEqual(track.voices.map(v=>v.first),[192,864]);
command("touch",{groove:0},track);
command("play",{speed:1,position:0},track);
block();assert.deepEqual(track.voices.map(v=>v.first),[480,480]);
console.log("Worker parity, dynamic split, groove, reordered chords and hand timing OK");

// A constant stereo signal isolates gain from the attack and timbre of a
// particular recording. Check both the whole keyboard and a live reversal.
{
    const flat=registerLevels(0,0),bass=registerLevels(1,0),treble=registerLevels(0,-1);
    assert.ok(flat.every(v=>v===1));
    assert.equal(bass[36],2);assert.equal(treble[84],.5);
    for(let key=21;key<=108;key++){
        if(key>=60)assert.equal(bass[key],1);
        if(key<=60)assert.equal(treble[key],1);
        if(key===21)continue;
        for(const curve of [bass,treble]){
            const db=20*Math.log10(curve[key-1]/curve[key]);
            assert.ok(db>=0&&db<.38);
        }
    }
    const state={};
    const event={sample:"constant",time:0,offset:0,speed:1,level:1,decay:0,length:1,release:1,pitch:30};
    command("load",pack([event]),state);
    command("sample",{id:event.sample,data:new Int16Array(24000).fill(8192)},state);
    command("play",{position:0,speed:1},state);
    const block=()=>{
        const data=[new Float32Array(512),new Float32Array(512)];
        mixBlock.call({send(){}},{data,size:512,time:state.frame/48000},state);
        assert.deepEqual(data[0],data[1]);
        return data[0];
    };
    block();
    command("registers",bass,state);
    const up=block();
    command("registers",registerLevels(-1,0),state);
    const samples=[...up,...block(),...block(),...block(),...block()];
    assert.equal(samples[0],Math.fround(.25*.95));
    assert.ok(samples[512]>.33*.95);
    assert.equal(samples[2048],Math.fround(.125*.95));
    for(let i=1;i<samples.length;i++)assert.ok(Math.abs(samples[i]-samples[i-1])<.0002);
    command("registers",flat,state);
    block();block();block();assert.ok(block().every(x=>x===Math.fround(.25*.95)));
    const sounds=sequence({notes:[{pitch:36,time:0,duration:.1,id:0,velocity:.8}],pedals:[]});
    assert.ok(sounds.some(e=>e.sample.startsWith("harm")&&e.pitch===36));
    assert.ok(sounds.every(e=>e.sample!=="mechanics"||!e.pitch));
    console.log("Bass and treble, 88 keys, stereo ramp, held notes and release resonance OK");
}
const {concerto}=await import("../music/concerto.js");
const finales=[];
for(const [i,part] of concerto.entries()){
    const file="assets/"+part.path;
    if(!fs.existsSync(file))continue;
    const score=parseMidi(bytes(file),file,true);
    assert.equal(score.notes.length,[14465,6609,19229,2979,13898,15553][i]);
    assert.equal(Math.floor(score.duration),part.seconds);
    assert.equal(new Set(score.notes.map(n=>n.track)).size,i<3?4:2);
    assert.equal(sequence(score).filter(n=>n.hz).length,score.notes.length);
    assert.deepEqual(score.warnings,[]);
    if(![2,4,5].includes(i))continue;
    // Later voicings affect the optimal hand split in the introduction.
    const events=planPerformance(score.notes,score.pedals).notes;
    const packed=Float64Array.from(events.flatMap(n=>[n.id,n.time,n.duration,n.release,
        n.finger*(n.hand==="left"?-1:1),n.delay||0,n.forced?1:0]));
    const {action,player}=finish(pose(score.notes,packed));
    const take={notes:score.notes,tempos:score.tempos,seed:113,speed:1,groove:.875,offsets:grooveOffsets(score.notes,player.notes,113),
        velocities:strikes(score.notes,113,.8125,-.35,dynamicCenter(score.notes))};
    let count=0,error=0;
    for(const n of score.notes){
        if(n.time>=20)break;
        const t=n.time+take.offsets[n.id]*take.groove;
        player.articulate(t,take.velocities,take.offsets,take.groove,.5,take.seed);
        player.at(t,concertVelocity);
        const data=action.at(t,take);
        const key=2*(n.pitch-21);
        assert.equal(data[key],1,"Missing key at "+t);
        assert.equal(data[key+1],1,"Missing hammer at "+t);
        if(n.time<5||n.time>=15)continue;
        const event=player.notes.find(e=>e.id===n.id);
        if(!event||event.delay){assert.equal(i,2);continue;}
        const hand=player[event.hand],f=event.finger-1;
        assert.equal(hand.tips[f].event?.id,n.id);
        assert.ok(hand.tips[f].touch);
        error=Math.max(error,Math.abs(hand.pads[f].x*(event.hand==="left"?-1:1)-event.x));
        count++;
        // The display rarely samples an exact onset. The first visible
        // frame of a fast leap should still show a depressed key.
        if(i!==2)for(const hz of [60,90,150]){
            const frame=5+Math.ceil((t-5)*hz)/hz;
            player.articulate(frame,take.velocities,take.offsets,take.groove,.5,take.seed);
            assert.ok(action.at(frame,take)[key]>.9,"Key disappeared at "+hz+" Hz, "+t);
        }
    }
    assert.ok(error<4,"Finale pad horizontal error "+error);
    if(part.arrangement==="Solo B"){
        const {cues}=phrasingPlan(score.notes);
        assert.equal(cues.length,3);
        const expressionAt=t=>{
            player.articulate(t,take.velocities,take.offsets,take.groove,.5,take.seed);
            player.at(t,concertVelocity);
            const {face}=gesture(player,t,t,1,0,take);
            return {intensity:player.intensity,jaw:face.JawOpen};
        };
        const intro=expressionAt(2);
        assert.ok(intro.intensity<.42&&intro.jaw===0);
        for(const t of cues){
            const peak=expressionAt(t);
            assert.ok(peak.jaw>.1&&peak.jaw<.23&&peak.intensity>intro.intensity+.25);
            assert.equal(expressionAt(t-1).jaw,0);
            assert.equal(expressionAt(t+1).jaw,0);
        }
        console.log("Solo B breaths in score seconds",cues.map(t=>t.toFixed(2)).join(", "));
    }
    console.log("Finale",part.arrangement,count,"finger attacks at 5–15 s, worst horizontal error",error.toFixed(2),"mm");
    finales.push({action,player,take,arrangement:part.arrangement});
}
console.log("Velocity curve, hand accent, variation and installed concertos OK");

if(fs.existsSync("assets/bank.json")){
    const bank=JSON.parse(fs.readFileSync("assets/bank.json"));
    assert.equal(bank.files,550);
    assert.equal(fs.readdirSync("assets/grand").filter(f=>f.endsWith(".wav")).length,550);
    const note={...sequence(song).find(n=>n.hz),id:0};
    const state={};
    command("timbres",timbres,state);
    command("load",pack([{...note,time:0,release:.8}]),state);
    for(const {sample:id} of timbres.keys[note.pitch-21]){
        command("sample",{id,data:recording(bytes("assets/grand/"+id+".wav"))},state);
    }
    function take(seed,variation,resonance,position=0,range=0){
        command("touch",{velocities:strikes([note],seed,variation,range),resonance},state);
        command("play",{position,speed:1,seed,token:1},state);
        const result=[];
        for(let i=0;i<18;i++){
            const data=[new Float32Array(512),new Float32Array(512)];
            mixBlock.call({send(){}},{data,size:512,time:i*512/48000},state);
            result.push(...data[0],...data[1]);
        }
        assert.ok(result.every(Number.isFinite));
        return result;
    }
    const raw=take(1,0,0);
    assert.ok(raw.some(v=>Math.abs(v)>.00001));
    assert.deepEqual(raw,take(2,0,0));
    assert.notDeepEqual(raw,take(2,0,.3));
    assert.notDeepEqual(take(1,.48,.26),take(2,.48,.26));
    assert.deepEqual(take(2,.48,.26),take(2,.48,.26));
    assert.ok(take(1,.48,.26,30).every(v=>v===0));
    assert.notDeepEqual(take(1,0,0,0,-2),take(1,0,0,0,2));
    const live=state.voices[0],pos=live.pos,release=live.release,frame=state.frame;
    command("tempo",.1,state);
    assert.equal(live.pos,pos);
    assert.equal(live.release,frame+(release-frame)*10);
    command("tempo",2,state);
    assert.equal(live.release,frame+Math.round((release-frame)/2));
    assert.equal(live.pos,pos);
    command("tempo",1,state);
    assert.ok(Math.abs(state.run.position)<1e-9);
    assert.equal(state.next,1);
    // Measure the PCM after the velocity layer and gain have both changed.
    function energy(velocity,range){
        const velocities=strikes([{velocity,id:0}],3,0,range,pivot);
        command("touch",{velocities,range,center:pivot,resonance:0},state);
        command("play",{position:0,speed:1,token:2},state);
        let sum=0;
        for(let i=0;i<18;i++){
            const data=[new Float32Array(512),new Float32Array(512)];
            mixBlock.call({send(){}},{data,size:512,time:i*512/48000},state);
            for(const x of data[0])sum+=x*x;
        }
        return sum;
    }
    const gain=v=>10*Math.log10(energy(v,2)/energy(v,0));
    const softDb=gain(.22),accentDb=gain(.42);
    assert.ok(softDb< -3&&accentDb>3);
    console.log("Dynamic range +2, soft and accented level changes in dB",softDb.toFixed(1),accentDb.toFixed(1));
    console.log("WAV bank, samples only, damped partials, take variation, repeat and late seek OK");
}

if(process.argv.includes("--native")){
    const {watchPlayer}=await import("./watch-player.mjs");
    let stop=false;
    const guard=watchPlayer(()=>stop=true);
    const {Kaldron}=await import("./kaldron.mjs");
    const k=new Kaldron(1440,900);
    try{
        await k.load(0);
        assert.ok(k.actor.channels.has("EyeBlinkLeft")&&k.actor.channels.has("MouthSmileLeft"));
        assert.ok(k.physics.tuningDamping<1.5&&k.physics.breastSoftness>0);
        const joints=[],pads=[];
        const distal=["l","r"].flatMap(side=>["thumb","index","middle","ring","pinky"].map(d=>d+".3."+side));
        const gaps=[];
        for(let n=0;n<1150;n++){
            if(n%32===0)await next();
            if(stop)throw Error("Interactive player started");
            const t=n*.21;
            k.actor.update(at(t));
            joints.push(...k.actor.errors());
            pads.push(...k.actor.padErrors);
            if(k.actor.padErrors.some(e=>e>=1))console.warn("Missed contact",t,k.actor.byFinger);
            if(n%9===0){
                // Independent measurement from the posed, skinned cage.
                const samples=k.k.boneContactSurface(k.actor.id,distal);
                const tips=[...musician.left.tips,...musician.right.tips];
                for(const [i,tip] of tips.entries()){
                    const note=tip.event;
                    if(!tip.touch||t<note.time||t>note.release)continue;
                    let gap=Infinity;
                    for(let j=0;j<samples.length;j+=4){
                        if(samples[j]!==i)continue;
                        const top=surface(note.dark,1000*samples[j+3],depression(note,t));
                        gap=Math.min(gap,1000*samples[j+2]-733-top);
                    }
                    gaps.push(gap);
                }
            }
        }
        gaps.sort((a,b)=>a-b);
        assert.ok(gaps.length>100&&gaps.every(Number.isFinite));
        assert.ok(gaps[Math.floor(gaps.length*.95)]<.8&&gaps[Math.floor(gaps.length*.05)]> -2);
        console.log("Skinned pad to key plane mm",gaps.length,"median",gaps[Math.floor(gaps.length/2)]);
        // The original score requests a one-octave little-finger leap here.
        // Check actual continuity at playback cadence, independently of seeks.
        let previous;
        for(let i=0;i<108;i++){
            k.actor.update(at(127.8+i/90));
            const pose=k.actor.angles;
            if(previous)for(const [name,xyz] of Object.entries(pose)){
                if(!/^(pinky|ring|index|thumb|middle)\.[123]\./.test(name))continue;
                assert.ok(xyz.every((x,j)=>Math.abs(x-previous[name][j])<=981/90));
            }
            previous=pose;
        }
        for(const [name,series] of Object.entries({wristWorld:joints,modelTip:pads})){
            series.sort((a,b)=>a-b);
            console.log(name,series.length,"p99 and max in mm",series[Math.floor(.99*(series.length-1))],series.at(-1));
            assert.ok(series.at(-1)<1);
        }
        // Retarget the rapid octave transfer to the installed figure too.
        // Include acceleration and braking, with the normal joint limits.
        let lastWrist,fastest=0,maxLag=0;
        for(const frame of fastPoses){
            k.actor.update(frame);
            const wrist=k.actor.expected[1].at;
            const grip=k.actor.grip[1];
            maxLag=Math.max(maxLag,wrist.distanceTo(grip.origin.clone().add(grip.shift)));
            if(lastWrist)fastest=Math.max(fastest,lastWrist.distanceTo(wrist));
            lastWrist=wrist;
        }
        console.log("Presto 2x, peak right wrist step and tracking error in mm",fastest,maxLag);
        assert.ok(fastest>25&&fastest<60&&maxLag<8);
        for(const {player,take,arrangement} of finales){
            const errors=[];
            let previousPalm,leap=0;
            // Warm up the arm state for 240 ms, then measure the first
            // presented frame on each attack with the installed skeleton.
            for(let j=-36;j<1500;j++){
                if(j%32===0)await next();
                if(stop)throw Error("Interactive player started");
                const t=5+j/150;
                player.articulate(t,take.velocities,take.offsets,take.groove,.5,take.seed);
                player.at(t,concertVelocity);
                k.actor.update(gesture(player,t,t,1,0,take));
                if(arrangement==="Solo B"&&t>=14.16&&t<=14.26){
                    const palm=k.k.getBoneWorldPosition(k.actor.id,"hand.l");
                    if(previousPalm)leap=Math.max(leap,1000*Math.hypot(...palm.map((v,i)=>v-previousPalm[i])));
                    previousPalm=palm;
                }
                for(const [index,tip] of [...player.left.tips,...player.right.tips].entries()){
                    if(j<0||!tip.touch||t<tip.event.onset||t>=tip.event.onset+1/150)continue;
                    const id=distal[index].replace(".3.",".");
                    errors.push(k.actor.byFinger[id]);
                }
            }
            errors.sort((a,b)=>a-b);
            const p99=errors[Math.floor(errors.length*.99)];
            console.log("Finale",arrangement,errors.length,"model contacts at 150 Hz, p99 / max mm",p99,errors.at(-1));
            assert.ok(errors.length>130&&errors.every(Number.isFinite)&&p99<2&&errors.at(-1)<9);
            if(arrangement==="Solo A")assert.equal(errors.length,395);
            if(arrangement!=="Solo B")continue;
            assert.equal(errors.length,354);
            console.log("Solo B left wrist, largest step at 14.2 s in mm",leap);
            assert.ok(leap>15&&leap<51);
            // A high presentation rate can hide a motionless joint
            // jumping straight to its next target. Measure the actual
            // distal bones throughout the opening, including releases.
            const samples=165,landings=new Map(),prior=[],steps=[],deltas=[];
            let jumps=0,repeated=0;
            for(let j=0;j<20*samples;j++){
                if(j%32===0)await next();
                if(stop)throw Error("Interactive player started");
                const t=j/samples;
                player.articulate(t,take.velocities,take.offsets,take.groove,.5,take.seed);
                player.at(t,concertVelocity);
                k.actor.update(gesture(player,t,t,1,0,take));
                const fingers=[...player.left.tips,...player.right.tips];
                for(const [index,id] of distal.entries()){
                    const tip=fingers[index];
                    if(tip.touch&&t>=tip.event.onset&&t<tip.event.onset+1/samples)
                        landings.set(tip.event.id,k.actor.byFinger[id.replace(".3.",".")]);
                    const p=k.k.getBoneWorldPosition(k.actor.id,id);
                    if(j){
                        const delta=Array.from(p,(x,i)=>1000*(x-prior[index][i]));
                        const step=Math.hypot(...delta);
                        if(step<.001)repeated++;
                        if(j>1){
                            if(Math.hypot(...steps[index])<.2&&step>3)jumps++;
                            deltas.push(Math.hypot(...delta.map((v,i)=>v-steps[index][i])));
                        }
                        steps[index]=delta;
                    }
                    prior[index]=p;
                }
            }
            const worst=Math.max(...landings.values());
            const change=deltas.sort((a,b)=>a-b)[Math.floor(.99*deltas.length)];
            console.log("Solo B 0–20 s at 165 Hz, contacts / max error mm / repeats / stops then jumps / p99 step change mm",
                landings.size,worst,repeated,jumps,change);
            assert.equal(landings.size,take.notes.filter(n=>n.time<20).length);
            assert.ok(worst<2&&repeated<10&&jumps<15&&change<10);
            // In slow motion a pause followed by a correction can hide
            // between the attacks. Inspect the actual posed bone throughout.
            for(const speed of [.25,.1]){
                const step=speed/150,slow={...take,speed};
                let last,max=0,count=0,error=0,forward=0;
                for(let j=-Math.ceil(.12/step);j<.30/step;j++){
                    if(j%32===0)await next();
                    if(stop)throw Error("Interactive player started");
                    const t=14.15+j*step;
                    player.articulate(t,slow.velocities,slow.offsets,slow.groove,.5,slow.seed);
                    player.at(t,concertVelocity);
                    k.actor.update(gesture(player,t,t/speed,1,0,slow));
                    const palm=k.k.getBoneWorldPosition(k.actor.id,"hand.l");
                    if(j>=0&&t<14.26){
                        max=Math.max(max,1000*Math.hypot(...palm.map((v,i)=>v-last[i])));
                        if(t>14.204&&t<14.22){
                            assert.ok(palm[0]<last[0],"Wrist stopped or reversed in flight");
                            if(!forward){
                                k.actor.update(gesture(player,t,t/speed+.003,1,0,slow));
                                const held=k.k.getBoneWorldPosition(k.actor.id,"hand.l");
                                assert.ok(1000*Math.hypot(...held.map((v,i)=>v-palm[i]))<.01,"Wrist drift on pause");
                            }
                            forward++;
                        }
                    }
                    last=palm;
                    for(const [index,tip] of player.left.tips.entries()){
                        if(j<0||!tip.touch||t<tip.event.onset||t>=tip.event.onset+step)continue;
                        const id=distal[index].replace(".3.",".");
                        error=Math.max(error,k.actor.byFinger[id]);count++;
                    }
                }
                console.log("Solo B",speed,"speed, strikes / peak step / max contact error in mm",count,max,error);
                assert.ok(forward>=8&&count>=15&&max<60*speed&&error<2);
            }
        }
        const lens=[1.8,.34,1770,38,160,150,38];
        const slots=[0,1,2],pending=[],times=[];
        k.k.createFrameTargets(randomBytes(16).toString("hex"),slots.length);
        const wait=async fence=>{
            const start=performance.now();
            while(k.k.getCompletedFrameFence()<fence){
                if(performance.now()-start>5000)throw Error("DX12 frame timed out");
                await next();
            }
        };
        let peak=0;
        for(let i=0;i<860;i++){
            if(i%8===0)await next();
            if(stop)throw Error("Interactive player started");
            const t=12+i/75,begin=performance.now();
            if(!slots.length){
                const oldest=pending.shift();
                await wait(oldest.fence);
                slots.push(oldest.slot);
            }
            const slot=slots.pop();
            const {fence,visiblePropTriangles,propTriangles}=k.render({...at(t),keys:Array.from(action.data),camera:lens,
                light:0,aperture:.9,exposure:-.44,cut:false},slot);
            if(i===60)assert.ok(propTriangles>0&&visiblePropTriangles<propTriangles);
            if(i>=60&&i%20===0)peak=Math.max(peak,k.k.getFigureSoftTissue(k.actor.id).liveBreastBounceMm);
            pending.push({slot,fence});
            if(i>=60)times.push(performance.now()-begin);
        }
        await wait(pending.at(-1).fence);
        assert.ok(peak>.01&&Number.isFinite(peak));
        console.log("Animated props, seated physics and facial channels OK, peak displacement mm",peak);
        times.sort((a,b)=>a-b);
        console.log("DX12 producer ms including slot reuse, median / p95 / max",times[400],times[760],times.at(-1));
    }finally{guard.close();k.close();}
}
