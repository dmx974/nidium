// Run with Node from this demo. The portable checks need no renderer.
// --native adds a private Kaldron viewport and both sides of the arm solve.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {randomBytes} from "node:crypto";
import {setImmediate as next} from "node:timers/promises";

process.chdir(path.join(import.meta.dirname,".."));
globalThis.File={readSync:(name,options)=>fs.readFileSync(name,options)};
const {parseMidi,planPerformance,scoreWorker}=await import("../vendor/score.js");
const {gesture}=await import("../motion/concert.js");
const {nuances}=await import("../motion/expression.js");
const {Performer}=await import("../motion/performer.js");
const {Action,prepare,depression,surface,finish}=await import("../motion/action.js");
const {Camera}=await import("../camera.js");
const {command,recording,mixBlock,strikes,maxVariation,dynamicCenter,grooveOffsets}=await import("../music/sampler.js");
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
const test=at(56.4);
prepared.player.at(56.4);
assert.deepEqual(gesture(prepared.player,56.4,56.4,1,0),test);
at(33.5);
assert.deepEqual(at(56.4),test);
assert.equal(new Set(nuances.map(x=>JSON.stringify([x.brow,x.gaze,x.breath,x.lips]))).size,256);
const faces=[48,58,64,12].map(t=>at(t));
assert.ok(faces[0].blink>.98&&faces[2].blink<.05);
assert.ok(faces[0].face.MouthSmileLeft>.4&&faces[1].face.MouthPressLowerRight>.28);
assert.ok(faces[0].torso.head[0]<faces[1].torso.head[0]-8);
const forte=events.reduce((a,b)=>a.velocity>b.velocity?a:b);
const soft=events.find(n=>n.velocity<.28);
assert.ok(forte.attack>.95&&forte.time-forte.down<=.025);
assert.equal(soft.attack,0);
const wristAt=t=>at(t).hands[forte.hand==="right"?1:0][0][1];
assert.ok(wristAt(forte.time-.1)-wristAt(forte.time+.012)>20);
const camera=new Camera();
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
for(const file of fs.readdirSync("music/classics").filter(f=>f.endsWith(".mid"))){
    const score=parseMidi(bytes("music/classics/"+file),file);
    const {events}=prepare(planPerformance(score.notes,score.pedals).notes);
    const player=new Performer(events,true);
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
const {concerto}=await import("../music/concerto.js");
for(const [i,part] of concerto.entries()){
    const file="assets/"+part.path;
    if(!fs.existsSync(file))continue;
    const score=parseMidi(bytes(file),file,true);
    assert.equal(score.notes.length,[14465,6609,19229,2979,13898,15553][i]);
    assert.equal(Math.floor(score.duration),part.seconds);
    assert.equal(new Set(score.notes.map(n=>n.track)).size,i<3?4:2);
    assert.equal(sequence(score).filter(n=>n.hz).length,score.notes.length);
    assert.deepEqual(score.warnings,[]);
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
