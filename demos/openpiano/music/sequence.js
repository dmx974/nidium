// Adapted from qiao/openpiano (fd63b7a). MIT, see ../licenses/OpenPiano.txt.
export const calibration = JSON.parse(File.readSync("music/calibration.json", { encoding: "utf8" }));
// Also runs independently of the fingering solver in a Nidium Thread.
export function audioWorker(calibration,score){
/** Event positions use the score clock. Sound lengths use the audio clock. */
const { layers, keys, resonances } = calibration;
function velocityLayer(v) {
  for (let i = 0; i < layers.length; i++) {
    if (v <= layers[i]) return i + 1;
  }
  return layers.length;
}
function dbToLinear(db) {
  return 10 ** (db / 20);
}
// One small calibration table for the mixer. Every recording for a used
// root can be reached by the live dynamic range control.
const timbres = {
  layers: Array.from({length:128}, (_,v)=>velocityLayer(v)-1),
  keys: keys.map(key=>key.gains.map((gain,i)=>({sample:key.root+"-"+(i+1),trim:dbToLinear(gain)})))
};
function noteSound(note, release, repeated) {
  const { pitch, time, velocity } = note;
  const cal = keys[pitch - 21];
  const midiVel = Math.max(1, Math.min(127, Math.round(velocity * 127)));
  const layer = velocityLayer(midiVel);
  const trim = dbToLinear(cal.gains[layer - 1]);
  const decay = repeated ? 0.13 : cal.release;
  return {
    time,
    id:note.id, velocity, pitch,
    hz: 440 * 2 ** ((pitch - 69 + cal.tune / 100) / 12),
    sample: `${cal.root}-${layer}`,
    speed: 2 ** ((pitch - cal.root + cal.tune / 100) / 12),
    level: (0.012 + 0.72 * velocity ** 1.48) * trim,
    offset: 0,
    length: Infinity,
    release,
    decay
  };
}
function resonanceSound(note, releaseTime) {
  const index = note.pitch - 21;
  if (index < 0 || index >= resonances.length) return void 0;
  const res = resonances[index];
  const held = Math.max(0, releaseTime - note.time);
  const midiVel = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
  const kind = midiVel >= 45 ? "L" : midiVel >= 31 ? "S" : "V3";
  const rtDecay = kind === "L" ? res.decayL : kind === "S" ? res.decayS : res.decayV3;
  const attenuation = dbToLinear(-rtDecay * held);
  // Skip inaudible resonance tails on very long held notes.
  if (attenuation < 0.015) return void 0;
  const cal = keys[index];
  return {
    time: releaseTime,
    pitch: note.pitch,
    sample: `harm${kind}-${res.root}`,
    speed: 2 ** ((note.pitch - res.root + cal.tune / 100) / 12),
    level: 0.065 * (0.12 + 0.88 * note.velocity) * attenuation,
    offset: 0,
    length: Infinity,
    release: Infinity,
    decay: 0
  };
}
function mechanical(time, offset, length, level) {
  return { time, sample: "mechanics", speed: 1, level, offset, length, release: Infinity, decay: 0 };
}
function dampAt(pedals, release) {
  let low = 0;
  let high = pedals.length;
  while (low < high) {
    const mid = low + high >>> 1;
    if (pedals[mid].time <= release) low = mid + 1;
    else high = mid;
  }
  if (!low) return release;
  const pedal = pedals[low - 1];
  return Math.max(release, pedal.time + pedal.duration);
}
function sequence(score) {
  const timeline = [];
  const pedals = Array.from({ length: 16 }, () => []);
  // The piano has a single physical pedal even in a file with two staves.
  let down = -1;
  let change = 0;
  for (const pedal of score.pedals) {
    const ch = pedal.channel >= 0 && pedal.channel < 16 ? pedal.channel : 0;
    pedals[ch].push(pedal);
    if (pedal.time > down + 3e-3) {
      if (down >= 0) timeline.push(mechanical(down, 47 + 1.5 * (change % 2), 1.49, 0.022));
      timeline.push(mechanical(pedal.time, 44 + 1.5 * (change % 2), 1.49, 0.015));
      change++;
    }
    down = Math.max(down, pedal.time + pedal.duration);
  }
  if (down >= 0) timeline.push(mechanical(down, 47 + 1.5 * (change % 2), 1.49, 0.022));
  const next = new Float64Array(128).fill(Infinity);
  const nextId = new Int32Array(128).fill(-1);
  for (let i = score.notes.length - 1; i >= 0; i--) {
    const note = score.notes[i];
    const { pitch, time, duration, velocity } = note;
    if (pitch < 21 || pitch > 108) continue;
    const ch = note.channel >= 0 && note.channel < 16 ? note.channel : 0;
    const again = next[pitch];
    const lift = Math.min(time + duration, again);
    const damp = dampAt(pedals[ch], lift);
    const repeated = again <= damp;
    const sound=noteSound(note, Math.min(damp, again), repeated);
    // A new strike damps the previous note. A shared pedal-up stays on
    // the score clock, an ordinary key release follows its finger.
    sound.releaseId=repeated?nextId[pitch]:damp>lift?-1:note.id;
    timeline.push(sound);
    // When dampers fall back onto vibrating strings with the pedal up, trigger sympathetic release resonance.
    if (!repeated && damp <= lift + 2e-3) {
      const resonance = resonanceSound(note, lift);
      if (resonance) {resonance.id=note.id;timeline.push(resonance);}
    }
    const noise=mechanical(lift, (pitch - 21) * 0.5, 0.49, 0.014 * Math.sqrt(velocity));
    noise.id=lift===again?nextId[pitch]:note.id;
    timeline.push(noise);
    next[pitch] = time;
    nextId[pitch] = note.id;
  }
  return timeline.sort((a, b) => a.time - b.time);
}
// Column arrays cross the thread boundary as contiguous buffers. Only the
// names table contains strings, regardless of the length of the performance.
function pack(events){
  const columns=["time","release","decay","speed","level","offset","length","velocity","hz"];
  const n=events.length,ids=new Map();
  const out={sample:new Uint16Array(n),pitch:new Uint8Array(n),id:new Int32Array(n),releaseId:new Int32Array(n),minSpeed:1};
  for(const name of columns)out[name]=new Float64Array(n);
  for(let i=0;i<n;i++){
    const e=events[i];
    if(!ids.has(e.sample))ids.set(e.sample,ids.size);
    out.sample[i]=ids.get(e.sample);
    out.id[i]=e.id??-1;out.pitch[i]=e.pitch;out.releaseId[i]=e.releaseId??-1;
    out.minSpeed=Math.min(out.minSpeed,e.speed);
    for(const name of columns)out[name][i]=e[name]??0;
  }
  out.names=Array.from(ids.keys());
  return out;
}
if(!score)return {timbres,sequence,pack};
try{
  const notes=[],pitches=new Set(),data=score.notes;
  for(let i=0;i<data.length;i+=6){
    const pitch=data[i+1];
    notes.push({id:i/6,time:data[i],pitch,duration:data[i+2],velocity:data[i+3],channel:data[i+4]});
    pitches.add(pitch);
  }
  const events=pack(sequence({notes,pedals:score.pedals}));
  const samples=new Set(events.names);
  for(const pitch of pitches)for(const voice of timbres.keys[pitch-21])samples.add(voice.sample);
  return {events,samples:Array.from(samples)};
}catch(error){return {error:String(error.message||error)};}
}
export const {timbres,sequence,pack}=audioWorker(calibration);
