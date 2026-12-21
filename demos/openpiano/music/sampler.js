// Native Nidium sampler. Sound times are score seconds, sampler positions are
// 48 kHz stereo frames. A speed change only retimes the start and damper events.
import { audioWorker, calibration, timbres } from "./sequence.js";
import { Rack } from "./rack.js";
import { rackCommand, rackBlock, coefficients, lookahead } from "./effects.js";

export const maxVariation=24;
export const maxGroove=40;
// Gain by played key, including its overtones. Taper each control over
// two octaves towards middle C, with a flat slope at both ends.
export function registerLevels(bass,treble){
    const levels=new Float64Array(128).fill(1);
    for(let pitch=21;pitch<=108;pitch++){
        const u=Math.min(1,Math.abs(pitch-60)/24);
        const weight=u*u*(3-2*u);
        levels[pitch]=2**(weight*(pitch<60?bass:treble));
    }
    return levels;
}

// Locate mezzo-forte within this performance. The median MIDI velocity in
// Clair de lune is only 36. A fixed split at 64 attenuates even its accents.
export function dynamicCenter(notes){
    const bins=new Uint32Array(128);
    for(const n of notes)bins[Math.round(n.velocity*127)]++;
    let count=0,a;
    for(let i=1;i<128;i++){
        count+=bins[i];
        if(count*2>=notes.length&&a===undefined)a=i;
        if(count*2>notes.length)return Math.max(.08,Math.min(.92,(a+i)/254));
    }
    return .5;
}

// Each take has a slow pulse drift, a direction for spreading a chord
// and a separate residual for each finger. There is no accumulated delay.
// Times are score seconds at full scale. The slider scales them live.
export function grooveOffsets(notes,played,seed){
    const shifts=new Float32Array(notes.length),last=new Array(128);
    const random=key=>{
        let v=Math.imul(seed^key,0x85ebca6b);
        v=Math.imul(v^(v>>>16),0xc2b2ae35);
        return ((v^(v>>>16))>>>0)/2147483648-1;
    };
    const phase=Math.PI*random(0x1d05);
    const max=maxGroove*.001;
    const separate=(p,n)=>{
        if(!p)return;
        const gap=Math.max(0,n.time-p.time);
        // A repeated key or finger must keep its original order.
        const budget=Math.min(.34*gap,p.depart===undefined?max:Math.max(0,n.time-p.depart)*.42);
        shifts[p.id]=Math.min(budget,shifts[p.id]);
        shifts[n.id]=Math.max(-budget,shifts[n.id]);
    };
    for(let i=0;i<notes.length;){
        let j=i+1;
        const t=notes[i].time;
        while(j<notes.length&&notes[j].time-t<.018)j++;
        const common=.21*Math.sin(t*3.2+phase)+.16*random(~i);
        const spread=random(i^0x70000000);
        // A 35 ms rubato window is larger than a note in a fast run.
        // Scale the whole group together before separating repeated keys.
        const interval=Math.min(i?t-notes[i-1].time:Infinity,j<notes.length?notes[j].time-notes[j-1].time:Infinity);
        const window=Math.min(max,.14*interval);
        for(let k=i;k<j;k++){
            const n=notes[k],rank=j-i>1?2*(k-i)/(j-i-1)-1:0;
            const drift=common+.31*spread*rank+(.32+.24*(i+1===j))*random(n.id+1);
            const delay=drift*window;
            shifts[n.id]=delay< -n.time?-delay:delay;
            separate(last[n.pitch],n);
            last[n.pitch]=n;
        }
        i=j;
    }
    if(played){
        const fingers=new Array(10);
        for(const n of played){
            const k=n.finger-1+(n.hand==="left"?0:5);
            separate(fingers[k],n);
            fingers[k]=n;
        }
    }
    return shifts;
}

// Shape each stroke once, outside the audio callback. A seek, a tempo edit
// and the visual lead all address the same MIDI note by its original id.
export function strikes(notes,seed,variation,range,center=.5){
    const values=new Float32Array(notes.length);
    for(const n of notes){
        let bits=Math.imul((n.id+1)^seed,0x9e3779b1);
        bits=Math.imul(bits^(bits>>>16),0x7feb352d);
        bits^=bits>>>15;
        const noise=((bits&65535)-(bits>>>16))/65535;
        let v=Math.min(1,Math.max(1/127,n.velocity+variation*maxVariation*noise/127));
        if(range<0)v=center+(v-center)*(1+.48*range);
        else if(range>0){
            const shape=1+range;
            v=v<center?center*(v/center)**shape:1-(1-center)*((1-v)/(1-center))**shape;
        }
        values[n.id]=Math.max(1/127,v);
    }
    return values;
}

export function recording(buffer) {
    const view = new DataView(buffer);
    if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645 ||
        view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 2 ||
        view.getUint32(24, true) !== 48000 || view.getUint16(34, true) !== 16 ||
        view.getUint32(36) !== 0x64617461 || view.getUint32(40, true) !== buffer.byteLength - 44)
        throw Error("Expected a stereo 48 kHz PCM16 WAV from the OpenPiano installer");
    return new Int16Array(buffer, 44);
}

// Nidium serializes these functions into a separate JS realm on the audio
// thread. No rendering, disk access or wall-clock timers in the mixer.
export function command(key, value, state) {
    if (key === "load") {
        state.events = value;
        state.bank ??= Object.create(null);
        state.voices = [];
        state.run = null;
    } else if (key === "sample") {
        state.bank ??= Object.create(null);
        state.bank[value.id] = value.data;
        state.longest=Math.max(state.longest||0,value.data.length/96000);
    } else if (key === "timbres") {
        state.timbres = value;
    } else if (key === "offsets") {
        state.offsets=value;
    } else if (key === "touch") {
        state.touch = value;
    } else if (key === "registers") {
        // Restart from the gain actually reached, even on a fast reversal.
        state.levels??=new Float64Array(128).fill(1);
        state.targetLevels=value;
        state.ramp=state.run?1536:0; // 32 ms at 48 kHz
        if(!state.ramp)state.levels.set(value);
    } else if (key === "play") {
        if(state.ramp){
            state.levels.set(state.targetLevels);
            state.ramp=0;
        }
        state.voices.length = 0;
        state.run = value;
        // Skip everything that cannot possibly be ringing at this seek.
        const e=state.events;
        const cutoff=value.position-value.speed*(state.longest/e.minSpeed+.001);
        let lo=0,hi=e.time.length;
        while(lo<hi){
            const mid=(lo+hi)>>>1;
            if(e.time[mid]<cutoff)lo=mid+1;else hi=mid;
        }
        state.next=lo;
        state.pending=[];
        state.frame = 0;
        state.fade = -1;
        state.retimed = false;
    } else if (key === "tempo" && state.run) {
        // Anchor the new score clock at the next block boundary. Ringing
        // strings keep their sample phase, envelopes and release tails.
        const run=state.run, now=state.frame;
        for(const v of state.voices){
            if(v.release<=now||!Number.isFinite(v.release))continue;
            v.release=now+Math.round((v.release-now)*run.speed/value);
            v.stop=Math.min(v.sampleEnd,v.release+v.tail);
        }
        run.position+=now*(run.speed-value)/48000;
        run.speed=value;
        state.retimed=true;
    } else if (key === "stop") {
        state.fade = 480;
    }
}

export function mixBlock(frames, state) {
    const [left, right] = frames.data, n = frames.size;
    left.fill(0);
    right.fill(0);
    const run = state.run;
    if (!run) return;
    const {position, speed} = run;
    const base = state.frame, end = base + n, rate = 48000 / speed;
    if (base === 0) this.send({token: run.token, start: frames.time});
    if(state.retimed){
        this.send({token:run.token,at:base/48000,position,speed});
        state.retimed=false;
    }
    const e = state.events, voices = state.voices;
    const offsets=state.offsets,groove=state.touch?.groove||0;
    // A chord's last notated note can sound first. Keep a small window
    // of unsounded events so one late finger cannot block an earlier one.
    const pending=state.pending;
    while(state.next<e.time.length&&(e.time[state.next]-position)*rate<end+.0401*groove*rate+.5)
        pending.push(state.next++);
    let retained=0;
    for(let j=0;j<pending.length;j++){
        const i=pending[j];
        const shift=groove&&e.id[i]>=0?offsets[e.id[i]]*groove:0;
        const first=Math.round((e.time[i]+shift-position)*rate);
        if(first>=end){pending[retained++]=i;continue;}
        const endShift=groove&&e.releaseId[i]>=0?offsets[e.releaseId[i]]*groove:0;
        const release=Math.round((e.release[i]+endShift-position)*rate);
        const tailFrames=e.decay[i]*48000;
        if(release + tailFrames <= base)continue;
        let sample=e.names[e.sample[i]], step=e.speed[i], level=e.level[i], modes;
        if(e.hz[i] && state.touch){
            const v=state.touch.velocities?.[e.id[i]]??e.velocity[i];
            const delta=(v-e.velocity[i])*127;
            if(state.timbres){
                const layer=state.timbres.layers[Math.round(v*127)];
                const voice=state.timbres.keys[e.pitch[i]-21][layer];
                sample=voice.sample;
                level=(.012+.72*v**1.48)*voice.trim;
                // Expand the recorded level as well as switching timbre.
                // Up to ±6 dB around the median, smooth through the pivot.
                if(state.touch.range>0){
                    const gainDb=3*state.touch.range*Math.tanh(6*(v-state.touch.center));
                    level*=10**(gainDb/20);
                }
            }
            // Quiet, slightly stretched partials below the recorded note.
            // Each mode is a damped complex rotation, no per-sample trig.
            if(state.touch.resonance>0){
                modes=[];
                const stretch=.00015+.0025*(e.pitch[i]/108)**6;
                const age=Math.max(0,base-first);
                for(const m of [2,3]){
                    const hz=e.hz[i]*m*Math.sqrt(1+stretch*(m*m-1))*(1+delta*.00012);
                    if(hz>15500)continue;
                    const omega=2*Math.PI*hz/48000;
                    const loss=(1.6+hz*.0014+m*.33)/48000;
                    const tail=tailFrames?6.907755279*Math.max(0,base-release)/tailFrames:0;
                    const mag=state.touch.resonance*.017*v**1.35*Math.exp(-age*loss-tail)*(m===2?1:.54);
                    if(mag<1e-7)continue;
                    const r=Math.exp(-loss);
                    modes.push({x:mag*Math.cos(age*omega),y:mag*Math.sin(age*omega),
                        a:r*Math.cos(omega),b:r*Math.sin(omega),pan:m===2?.89:1.12});
                }
            }
        }
        const data = state.bank[sample];
        const offset=e.offset[i]*48000;
        const sampleEnd=first+Math.min(data.length/2-offset,e.length[i]*48000)/step;
        const stop = Math.min(release + tailFrames,sampleEnd);
        if (stop <= base) continue;
        const start = Math.max(base, first);
        const decay = tailFrames ? Math.exp(-6.907755279 / tailFrames) : 1;
        voices.push({data, start, stop, step, release, decay, modes,first,sampleEnd,tail:tailFrames,pitch:e.pitch[i],
            pos: offset + (start - first) * step,
            gain: .95 * level / 32768 * Math.pow(decay, Math.max(0, start - release))});
    }
    pending.length=retained;
    const {levels,targetLevels,ramp}=state;
    const span=Math.max(n,ramp||0);
    for (let k = voices.length - 1; k >= 0; k--) {
        const v = voices[k], s = v.data;
        let p = v.pos, gain = v.gain;
        const level=levels?.[v.pitch]??1;
        const slope=ramp?(targetLevels[v.pitch]-level)/span:0;
        const last = Math.min(n, Math.ceil(v.stop - base));
        for (let i = Math.max(0, v.start - base); i < last; i++) {
            // Four-point Hermite interpolation, shared phase for both channels.
            const j = Math.floor(p), f = p - j, b = 2 * j;
            const a = Math.max(0, b - 2), c = Math.min(s.length - 2, b + 2), d = Math.min(s.length - 2, b + 4);
            const w0 = -0.5 * f * (1 - f) * (1 - f), w3 = -0.5 * f * f * (1 - f);
            const w1 = 1 - 2.5 * f * f + 1.5 * f * f * f, w2 = 1 - w0 - w1 - w3;
            const amplitude=gain*(level+slope*i);
            left[i] += amplitude * (w0*s[a] + w1*s[b] + w2*s[c] + w3*s[d]);
            right[i] += amplitude * (w0*s[a+1] + w1*s[b+1] + w2*s[c+1] + w3*s[d+1]);
            if (base + i >= v.release) gain *= v.decay;
            p += v.step;
        }
        v.pos = p;
        v.gain = gain;
        if(v.modes)for(const m of v.modes){
            let x=m.x,y=m.y;
            if(x*x+y*y<1e-14)continue;
            for(let i=Math.max(0,v.start-base);i<last;i++){
                const a=base+i>=v.release?v.decay:1;
                const wave=y*Math.min(1,(base+i-v.first)/780)*(level+slope*i);
                left[i]+=wave;right[i]+=wave*m.pan;
                const prev=x;
                x=(x*m.a-y*m.b)*a;y=(prev*m.b+y*m.a)*a;
            }
            m.x=x;m.y=y;
        }
        if (v.stop <= end) {
            voices[k] = voices[voices.length - 1];
            voices.pop();
        }
    }
    // One clock for all voices of a key, including notes that start
    // mid-block and release samples triggered during a pedal change.
    if(ramp){
        if(ramp<=n)levels.set(targetLevels);
        else for(let p=21;p<=108;p++)levels[p]+=(targetLevels[p]-levels[p])*n/span;
        state.ramp=Math.max(0,ramp-n);
    }
    for (let i = 0; i < n; i++) {
        const f = state.fade < 0 ? Math.min(1, (base + i) / 384) : Math.max(0, (state.fade - i) / 480);
        left[i] *= f;
        right[i] *= f;
    }
    if (state.fade >= 0 && (state.fade -= n) <= 0) {
        state.run = null;
        voices.length = 0;
    }
    state.frame = end;
}

export class Sampler {
    token = 0;
    volume = .71;
    bass = -.22;
    treble = .25;
    sentBass = 0;
    sentTreble = 0;
    muted = false;
    armed = false;
    variation = 19.5/maxVariation;
    range = -.35;
    groove = 35/maxGroove;
    resonance = .88;
    peaks={left:0,right:0,guard:1,compression:1};
    flushTouch(){
        if(this.bass!==this.sentBass||this.treble!==this.sentTreble){
            this.source?.set("registers",registerLevels(this.bass,this.treble));
            this.sentBass=this.bass;
            this.sentTreble=this.treble;
        }
        if(!this.notes)return;
        const {range,variation,resonance,seed,groove,center}=this;
        const prev=this.lastTouch;
        if(!prev||prev.seed!==seed){
            this.offsets=grooveOffsets(this.notes,this.played,seed);
            this.source?.set("offsets",this.offsets);
        }
        if(!prev||prev.range!==range||prev.variation!==variation||prev.seed!==seed)
            this.velocities=strikes(this.notes,seed,variation,range,center);
        else if(prev.resonance===resonance&&prev.groove===groove)return;
        this.lastTouch={range,variation,resonance,seed,groove};
        this.source?.set("touch",{velocities:this.velocities,resonance,range,center,groove});
    }

    constructor() {
        let db;
        if(typeof require==="function"){
            try{const DB=require("DB");db=new DB("private://openpiano");}catch{ /* In-memory slots remain available. */ }
        }
        this.rack=new Rack((settings,bypass)=>this.out?.set("chain",coefficients(settings,bypass)),db);
        this.installed = !!File.statSync("assets/bank.json");
        if (!this.installed) return;
        try {
            const ctx = this.ctx = Audio.getContext(512, 2, 48000);
            if (!ctx || ctx.sampleRate !== 48000) throw Error("No 48 kHz audio device");
            const src = this.source = ctx.createNode("custom-source", 0, 2);
            src.assignSetter(command);
            src.assignProcessor(mixBlock);
            src.set("timbres",timbres);
            const eq = ctx.createNode("eq", 2, 2);
            eq.set({"b0.on":1, "b0.type":"highpass", "b0.freq":22, "b0.q":1.035,
                "b1.on":1, "b1.type":"highshelf", "b1.freq":6000, "b1.gain":-0.4});
            const out = this.out = ctx.createNode("custom", 2, 2);
            out.assignSetter(rackCommand);
            out.assignProcessor(rackBlock);
            out.addEventListener("message",e=>this.peaks=e.data);
            this.rack.flush();
            this.setLevel(this.volume);
            this.meter = ctx.createNode("analyser", 2, 2);
            this.chain = [src, eq, out, this.meter, ctx.createNode("target", 2, 0)];
            for (let i = 1; i < this.chain.length; i++) {
                for (let c = 0; c < 2; c++) ctx.connect(this.chain[i-1].output[c], this.chain[i].input[c]);
            }
            src.addEventListener("message", e => {
                if(e.data.token!==this.token)return;
                if(e.data.at!==undefined)this.changes.push(e.data);
                else this.start=e.data.start;
            });
            src.play();
        } catch (error) {
            console.log("[sampler] " + error);
            this.source = null;
        }
    }

    setLevel(value, mute = false) {
        this.volume = value;
        this.muted = mute;
        if (this.out) this.out.set("level", mute ? 0 : value);
    }

    // Each id refers to one immutable recording in the installed bank.
    // Only the audio realm keeps the PCM. Concurrent loads share in-flight
    // reads, and a later song needs only the missing recordings.
    samples=new Map();
    sample(id){
        if(!this.samples.has(id)){
            const read=new Promise((resolve,reject)=>File.read("assets/grand/"+id+".wav",(err,bytes)=>{
                try{
                    if(err)throw Error("Missing recording "+id);
                    this.source.set("sample",{id,data:recording(bytes)});
                    resolve();
                }catch(error){reject(error);}
            }));
            this.samples.set(id,read);
            read.catch(()=>this.samples.delete(id));
        }
        return this.samples.get(id);
    }

    async prepare(score,active){
        if(!this.source)return;
        const {events,samples}=await new Promise((resolve,reject)=>{
            const worker=new Thread(audioWorker);
            worker.oncomplete=({data})=>data?.events?resolve(data):reject(Error(data?.error||"Cannot prepare piano audio"));
            worker.start(calibration,{notes:score.notes,pedals:score.pedals});
        });
        // A continuous stream of file completions can monopolize Nidium's
        // message loop. Limit new PCM transfers per display frame. Reusing
        // cached recordings never waits for an extra refresh.
        const pending=samples.filter(id=>!this.samples.has(id));
        const batch=this.samples.size?4:6;
        for(let i=0;i<pending.length&&active();i+=batch){
            if(i)await new Promise(resolve=>window.requestAnimationFrame(resolve));
            if(!active())return;
            await Promise.all(pending.slice(i,i+batch).map(id=>this.sample(id)));
            this.progress=Math.min(1,(i+batch)/pending.length);
        }
        if(!active())return;
        await Promise.all(samples.map(id=>this.sample(id)));
        this.progress=1;
        return events;
    }

    use(score,sounds,played){
        this.center=dynamicCenter(score.notes);
        this.tempos=score.tempos;
        this.played=played;
        this.notes=score.notes;
        this.lastTouch=null;
        if(this.source)this.source.set("load",sounds);
        this.armed=!!this.source;
        this.flushTouch();
    }
    extend(played){
        this.played=played;
        // The take, transport, ringing notes and recording bank stay alive.
        this.offsets=grooveOffsets(this.notes,played,this.seed);
        this.source?.set("offsets",this.offsets);
    }

    play(position, speed) {
        this.changes=[];
        this.start = undefined;
        this.audioPhase = undefined;
        this.position = position;
        this.speed = speed;
        this.epoch = performance.now();
        if(position===0||this.seed===undefined)this.seed=(Math.random()*4294967296)>>>0;
        this.flushTouch();
        if (this.armed) this.source.set("play", {position, speed,token: ++this.token});
    }

    tempo(speed){
        if(this.armed)this.source.set("tempo",speed);
        else{
            this.position=this.time();
            this.epoch=performance.now();
            this.speed=speed;
        }
    }

    stop() {
        ++this.token;
        if (this.source) this.source.set("stop", 1);
    }

    time() {
        if (!this.armed) return this.position + (performance.now() - this.epoch) * 0.001 * this.speed;
        if (this.start === undefined) return this.position;
        // currentTime advances by whole audio blocks. Interpolate between
        // callbacks, tracking the heard time without stepping the IK clock.
        const now = performance.now() * .001;
        const heard = this.ctx.currentTime - this.start - this.ctx.latency - lookahead/48000;
        const dt = now - this.lastFrame;
        this.lastFrame = now;
        const predicted = this.audioPhase + dt;
        this.audioPhase = Math.abs(predicted - heard) < .045
            ? predicted + (heard - predicted) * (1 - Math.exp(-dt * 12))
            : heard;
        while(this.changes.length&&this.changes[0].at<=this.audioPhase){
            const change=this.changes.shift();
            this.position=change.position;
            this.speed=change.speed;
        }
        return this.position + Math.max(0, this.audioPhase) * this.speed;
    }
}
