// Run the same stereo processor that Nidium serializes to the audio thread.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {Rack,banks,patches,units} from "../music/rack.js";
import {coefficients,lookahead,rackBlock,rackCommand} from "../music/effects.js";
process.chdir(path.join(import.meta.dirname,".."));
globalThis.File={readSync:fs.readFileSync,statSync:()=>false};
const {RackPanel}=await import("../rack-ui.js");

assert.equal(patches.length,50);
assert.equal(banks.length,5);
assert.equal(new Set(patches.map(p=>p.name)).size,50);
for(const {settings:p} of patches)for(const unit of units){
    assert.equal(typeof p[unit.key],"boolean");
    for(const k of unit.knobs){
        assert.ok(p[k.id]>=k.min&&p[k.id]<=k.max,k.id+" outside range");
    }
}
const db=new Map();
const custom=new Rack(null,db);
custom.select(43);
custom.change("wet",55);
custom.store(3);
custom.change("wet",1);
const restored=new Rack(null,db);
restored.select(53);
assert.equal(restored.settings.wet,55);
assert.equal(restored.settings.width,patches[43].settings.width);
assert.notEqual(patches[43].settings.wet,55);

const legacy={...patches[1].settings};
for(const u of units)for(const k of u.knobs.slice(4))delete legacy[k.id];
db.set("rack-0",JSON.stringify({name:"Legacy",settings:legacy}));
const migrated=new Rack(null,db);
migrated.select(50);
assert.equal(migrated.settings.lowCut,patches[0].settings.lowCut);
assert.equal(migrated.settings.decay,legacy.decay);

const {dockWidth}=await import("../rack-ui.js");
const {responseAt}=await import("../rack-digital.js");
const {equalizer}=await import("../music/effects.js");
globalThis.document={canvas:{add(){}}};
globalThis.Canvas=class {
    getContext(){return new Proxy({},{get:()=>()=>({addColorStop(){}})});}
};
for(const [fullWidth,height] of [[390,640],[810,660],[1440,868],[2160,1160]]){
    const rack=new Rack(),width=fullWidth-dockWidth(fullWidth);
    const app={width,fullWidth,height,rackOpen:true,sampler:{rack,peaks:{left:0,right:0,compression:1,guard:1,tail:0}}};
    const panel=new RackPanel({app});
    panel.resize();panel.draw();
    assert.equal(panel.layer.left,width);
    assert.equal(panel.layer.width+width,fullWidth);
    const act=(key,dx=0,dy=0,button=1)=>{
        const b=panel.controls.find(row=>row.key===key);
        assert.ok(b,"Missing "+key);
        const x=b.x+b.w/2,y=b.y+b.h/2;
        assert.ok(x>=0&&x<=560&&y>=0&&y<panel.h,key+" out of range");
        assert.equal(panel.find(x,y).key,key);
        panel.press(width+x*panel.scale,y*panel.scale,button);
        panel.move(width+(x+dx)*panel.scale,(y+dy)*panel.scale);
        panel.release();panel.draw();
    };
    act("field",80,18);
    assert.ok(rack.settings.decay>4&&rack.settings.damping>60);
    act("motion1");act("lfo",50,0);
    assert.ok(rack.settings.rate>.7);
    act("jump-eq");act("band7");act("silk",0,-45);act("brightness",64);
    assert.ok(rack.settings.silk>0&&rack.settings.brightness>10);
    act("zoom");act("shine-point",112,18);
    assert.ok(rack.settings.shineHz>16000&&rack.settings.brightness<8);
    act("eq-graph",211,-25);
    assert.ok(rack.settings.silkHz>20000&&rack.settings.silk>0);
    act("jump-valve");act("drive",0,-30);
    assert.ok(rack.settings.drive>6&&rack.settings.valve);
    act("drive",0,0,3);
    assert.equal(rack.settings.drive,6);
    act("jump-comp");act("threshold",0,29);
    assert.ok(rack.settings.comp&&rack.settings.threshold< -19);
    act("ratio-point",0,26);assert.equal(rack.settings.ratio,4);
    act("jump-piano");act("lid-pad");
    assert.equal(rack.settings.felt,50);
    panel.scroll(100);panel.draw();
    assert.equal(panel.offset,panel.maximum);
    act("presets");
    for(let i=0;i<=banks.length;i++)act("bank"+i);
    act("store1");
    assert.equal(rack.index,51);
    act("presets");act("bank4");act("recall41");
    assert.equal(rack.index,41);
    act("jump-space");act("fold-space");act("fold-space");
    act("bypass");assert.ok(rack.bypass);
    app.rackOpen=false;
    panel.resize();
    assert.equal(panel.layer.opacity,0);
}

function chain(settings,bypass=false){
    const s={};
    rackCommand("chain",coefficients(settings,bypass),s);
    rackCommand("level",1,s);
    return s;
}
const host={send(m){assert.ok(Object.values(m).every(Number.isFinite));}};
const apply=(state,data)=>rackBlock.call(host,{data,size:data[0].length},state);
const probe=[0,1].map(c=>Float32Array.from({length:16384},(_,i)=>{
    const t=i/48000;
    if(i>4096)return 0;
    return .37*Math.sin(t*(c?725:1270))+.14*Math.cos(t*6800)+.11*Math.sin(t*45780);
}));
function render(settings){
    const data=probe.map(a=>a.slice());
    apply(chain(settings),data);
    assert.ok(data.every(a=>a.every(x=>Math.abs(x)<.89001)));
    return data;
}
const responses=patches.map(({settings})=>{
    const [l,r]=render(settings);
    return l.reduce((sum,x,i)=>sum+x*x+r[i]*r[i],0).toFixed(6);
});
assert.equal(new Set(responses).size,50);
const all={...patches[31].settings};
for(const module of units)all[module.key]=true;
// A flat parametric bell has no audible frequency or Q until it is boosted.
for(const id of ["sub","mid","presence","silk","brightness"])all[id]=4;
const base=render(all);
for(const unit of units)for(const k of unit.knobs){
    const data=render({...all,[k.id]:all[k.id]===k.max?k.min:k.max});
    assert.ok(data.some((a,j)=>a.some((x,i)=>Math.abs(x-base[j][i])>1e-6)),k.id+" is silent");
}
const off=chain(all,true);
const click=[new Float32Array(512),new Float32Array(512)];
click[0][0]=.25;click[1][0]=-.125;
apply(off,click);
assert.equal(click[0][lookahead],.375);
assert.equal(click[1][lookahead],-.1875);
assert.equal(click[0].filter(Boolean).length,1);
// A peak one sample before a block boundary must be caught after the
// boundary. Stereo gain should preserve the balance even in bypass.
const loud=chain(all,true);
let peak=0;
for(let j=0;j<5;j++){
    const l=Float32Array.from({length:512},(_,i)=>i===511?8:Math.sin(i*.07)*1.6);
    const r=l.map(x=>-x*.5);
    apply(loud,[l,r]);
    for(let i=0;i<512;i++){
        peak=Math.max(peak,Math.abs(l[i]));
        assert.ok(Math.abs(r[i]+l[i]*.5)<1e-6);
    }
}
assert.ok(peak>.88&&peak<.89001);
const sweep=chain(all);
for(const {settings} of patches){
    rackCommand("chain",coefficients(settings),sweep);
    for(let j=0;j<4;j++){
        const data=probe.map(a=>a.slice(512*j,512*(j+1)));
        apply(sweep,data);
        for(const channel of data)assert.ok(channel.every(x=>Math.abs(x)<.89001));
    }
}
console.log("50 distinct stereo patches,",units.reduce((n,m)=>n+m.knobs.length,0),
    "audible controls, recall, live switches and linked limiter OK");

// Compare the plot with measured sine gain on both sides of the shelf,
// including the last octave of the piano recordings.
const dry={...patches[20].settings,piano:false,eq:true};
function measured(p,f){
    const l=Float32Array.from({length:9600},(_,i)=>.02*Math.sin(i*2*Math.PI*f/48000));
    const r=l.slice();
    apply(chain(p),[l,r]);
    const energy=l.subarray(4800).reduce((sum,x)=>sum+x*x,0);
    return 10*Math.log10(energy/(2400*.03**2));
}
for(const [type,f] of [[0,16000],[1,400],[2,20000],[3,12000],[4,12000],[5,21000]]){
    const p={...dry,silkType:type,silk:7,silkQ:1.8,shineHz:14000,brightness:6};
    assert.ok(Math.abs(measured(p,f)-responseAt(equalizer(p),f))<.015);
}
const bright={...dry,brightness:9};
assert.ok(measured(bright,20000)>8&&Math.abs(measured(bright,1000))<.1);
console.log("Brightness +9 dB at 12 kHz, measured at 1 and 20 kHz",
    measured(bright,1000).toFixed(3),measured(bright,20000).toFixed(3),"dB");

const space={...dry,space:true,wet:100,delay:60,decay:2,duck:0};
const silence=n=>[new Float32Array(n),new Float32Array(n)];
const energy=signal=>signal.reduce((sum,x)=>sum+x*x,0);
function impulse(settings){
    const s=chain(settings),data=silence(96000);
    data[0][0]=data[1][0]=.3;
    apply(s,data);
    assert.ok(data.every(channel=>channel.every(x=>Number.isFinite(x)&&Math.abs(x)<.891)));
    return data;
}
const tails=new Set();
for(let algorithm=0;algorithm<4;algorithm++){
    const [a,b]=impulse({...space,algorithm});
    assert.equal(a.findIndex(x=>x!==0),lookahead+space.delay*48);
    assert.ok(energy(a.subarray(18000))>1e-7);
    assert.ok(energy(a.map((x,i)=>x-b[i]))>1e-4);
    tails.add(energy(a.subarray(18000)).toFixed(9));
}
assert.equal(tails.size,4);
const mono=impulse({...space,spread:0});
assert.deepEqual(mono[0],mono[1]);
const short=energy(impulse({...space,decay:.5})[0].subarray(48000));
const long=energy(impulse({...space,decay:6})[0].subarray(48000));
assert.ok(long>short*1000);
const frozen=chain(space);
apply(frozen,probe.map(a=>a.slice()));
rackCommand("chain",coefficients({...space,freeze:1}),frozen);
const sustain=silence(144000);
apply(frozen,sustain);
const ratio=energy(sustain[0].subarray(96000))/energy(sustain[0].subarray(48000,96000));
assert.ok(ratio>.7&&ratio<1.3,"Freeze gain drift "+ratio);
rackCommand("chain",coefficients({...space,space:false}),frozen);
const muted=silence(4800);
apply(frozen,muted);
assert.ok(energy(muted[0].subarray(3000))<1e-14);
console.log("Four decay fields, pre-delay, stereo spread, decay length, freeze and bypass OK");

if(fs.existsSync("assets/bank.json")){
    const {Sampler,command,recording,mixBlock,registerLevels,dynamicCenter,strikes,grooveOffsets}=await import("../music/sampler.js");
    const {parseMidi}=await import("../vendor/score.js");
    const {pack,sequence,timbres}=await import("../music/sequence.js");
    const {concerto}=await import("../music/concerto.js");
    const file="assets/"+concerto[3].path;
    const ossia=fs.existsSync(file);
    const bytes=name=>Uint8Array.from(fs.readFileSync(name)).buffer;
    const song=parseMidi(bytes(ossia?file:"music/classics/031.mid"),"Peak test",ossia);
    const start=ossia?115:70;
    const events=sequence(song).filter(e=>e.time>=start-2&&e.time<start+4);
    const s={},sampler=new Sampler(),seed=113;
    const center=dynamicCenter(song.notes);
    const velocities=strikes(song.notes,seed,sampler.variation,sampler.range,center);
    command("load",pack(events),s);
    command("timbres",timbres,s);
    command("offsets",grooveOffsets(song.notes,null,seed),s);
    command("registers",registerLevels(sampler.bass,sampler.treble),s);
    command("touch",{velocities,range:sampler.range,groove:sampler.groove,resonance:sampler.resonance,center},s);
    const bank=new Set(events.map(e=>e.hz?timbres.keys[e.pitch-21][timbres.layers[Math.round(velocities[e.id]*127)]].sample:e.sample));
    for(const id of bank)command("sample",{id,data:recording(bytes("assets/grand/"+id+".wav"))},s);
    command("play",{position:start,speed:1,token:1},s);
    // The native audio context passes both custom nodes the same scope.
    const output=s;
    rackCommand("chain",coefficients(sampler.rack.settings),output);
    rackCommand("level",sampler.volume,output);
    let raw=0,post=0,guard=1;
    const data=[new Float32Array(512),new Float32Array(512)];
    for(let i=0;i<375;i++){
        mixBlock.call({send(){}},{data,time:i*512/48000,size:512},s);
        for(const a of data)for(const x of a)raw=Math.max(raw,Math.abs(x));
        apply(output,data);
        for(const a of data)for(const x of a)post=Math.max(post,Math.abs(x));
        guard=Math.min(guard,output.pianoFX.minGain);
    }
    assert.ok(post>.01&&post<.89001);
    console.log(ossia?"Ossia":"Presto",bank.size,"WAVs, before rack / output peak / minimum guard gain",
        ...[raw,post,guard].map(x=>x.toFixed(4)));
}
