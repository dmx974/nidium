// Adapted from qiao/openpiano (fd63b7a). MIT, see ../licenses/OpenPiano.txt.
import { Vector3 } from "../vendor/geometry.js";
export const keys = JSON.parse(File.readSync("motion/keys.json", { encoding: "utf8" }));
export const limit = (x, a = 0, b = 1) => Math.max(a, Math.min(x, b));
export const mix = (a, b, t) => a + (b - a) * t;
// Millimetres available outside contact. Both wrist planning and knuckle
// reach need to release the old chord at the same rate during a leap.
export const travelAllowance = seconds => seconds * (300 + 15000 * seconds);
export function ease(x) {
  const t = limit(x);
  return t * t * (3 - 2 * t);
}
/** C^2-smooth minimum-jerk step (zero velocity and acceleration at both endpoints). */
export function smoother(x) {
  const t = limit(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function pulse(t, center, width) {
  return Math.exp(-(((t - center) / width) ** 2));
}
export function after(notes, t) {
  let l = 0;
  let r = notes.length;
  while (l < r) {
    const m = l + r >> 1;
    if (notes[m].time > t) r = m;
    else l = m + 1;
  }
  return l;
}
export function depression(a, t) {
  if (t < a.down || t > a.up) return 0;
  if (t < a.onset) return ease((t - a.down) / (a.onset - a.down));
  if (t > a.release) return 1 - ease((t - a.release) / (a.up - a.release));
  return 1;
}
export const KEY_TRAVEL = 0.0454;
export const BALANCE = 222;
export function surface(dark, z, depression2) {
  const angle = KEY_TRAVEL * depression2;
  return ((dark ? 12.5 : 0) + 15 - Math.sin(angle) * (z + BALANCE)) / Math.cos(angle) - 15;
}
export function strikeTime(note,velocity,shift=0){
  // Retain the sorted score times for seeks. Only the contact envelope
  // moves. Always derive it from the original times, never the last take.
  note.onset=note.time+shift;
  if(note.off!==undefined){
    note.release=note.off+shift;
    note.up=note.lift+shift;
    note.leave=note.depart+shift;
  }
  note.attack=ease((velocity-.36)/.37);
  const lead=mix(mix(.078,.031,velocity),.023,note.attack);
  note.down=Math.max(note.earliest+shift,note.onset-lead);
}
// Native tests and tools use the same iterators synchronously. The interactive
// importer yields to Nidium between small batches of notes and IK solves.
export function finish(steps){
  let step;
  do step=steps.next(); while(!step.done);
  return step.value;
}
export function prepare(notes){return finish(prepareSteps(notes));}
export function* prepareSteps(notes) {
  const keysDown = keys.map(() => []);
  const events = [];
  const last = new Map();
  for (const note of notes) {
    if((events.length&255)===255)yield;
    const key = keys[note.pitch - 21];
    const bucket = keysDown[note.pitch - 21];
    const other = bucket.at(-1);
    const before = last.get(note.hand + note.finger);
    const start = note.time;
    const n = {
      ...note,
      earliest: -Infinity,
      x: key.x,
      dark: key.black,
      up: note.release + 0.049,
      leave: note.release + 0.018,
      touchZ: 0,
      center: 0
    };
    // Give incompatible grips a flight phase. At 28 ms per attack the
    // usual 18 ms release plus a 23 ms descent would pin both voicings at
    // once. A released key can finish returning after the pad has lifted.
    for(let i=events.length-1;i>=0;i--){
      const prior=events[i],dt=start-prior.time;
      if(dt>.155)break;
      if(dt<.018||prior.hand!==n.hand||prior.release>=start-.001)continue;
      const dx=(n.x-prior.x)*(n.hand==="right"?1:-1);
      const required=Math.abs(dx-22*(n.finger-prior.finger));
      const pressure=ease((required-14)/55)*ease((.155-dt)/.058);
      if(pressure>0){
        // A very fast leap is a staccato stroke. Leave the key as soon
        // as it sounds, using both sides of the gap for horizontal travel.
        // Allow for the thumb and little finger already spanning an
        // octave. Parallel octaves a step apart need no extra shortening.
        const travel=Math.min(Math.abs(dx),Math.abs(dx-40*(n.finger-prior.finger)));
        const leap=ease((travel-82)/48)*ease((.066-dt)/.032);
        const takeoff=prior.time+dt*mix(mix(.46,.29,pressure),.12,leap);
        prior.release=Math.min(prior.release,prior.time+dt*mix(.46,.29,pressure));
        prior.leave=Math.min(prior.leave,takeoff);
        prior.up=Math.min(prior.up,prior.release+.042);
        n.earliest=Math.max(n.earliest,start-dt*mix(mix(.31,.2,pressure),.12,leap));
      }
    }
    strikeTime(n,note.velocity);
    if (other) {
      n.down = Math.max(n.down, mix(other.release, start, 0.49));
      other.up = Math.min(other.up, n.down);
      n.earliest=Math.max(n.earliest,other.up,mix(other.release,start,.49));
    }
    if (before) {
      if (before.pitch !== n.pitch) {
        const gap = start - before.release;
        const cut = before.release + Math.max(gap * 0.7, gap - Math.max(0.018, gap * 0.223));
        n.down = Math.max(n.down, cut);
        n.earliest=Math.max(n.earliest,cut);
        // A new pitch only shortens contact. Cutting the spring return
        // to the same interval made a fast octave vanish between frames.
        // Only a repeat of this key (above) needs an earlier reset.
        const lift = Math.min(before.up, before.release + gap * 0.29);
        const jump=ease((Math.abs(n.x-before.x)-24)/66)*ease((.135-gap)/.08);
        before.leave=Math.min(before.leave,mix(lift,before.release,jump));
      }
    }
    if (before) before.leave = Math.min(before.leave, before.up);
    if (other) other.leave = Math.min(other.leave, other.up);
    last.set(note.hand + note.finger, n);
    bucket.push(n);
    events.push(n);
  }
  for(let i=0;i<events.length;i++){
    if((i&511)===511)yield;
    const n=events[i];
    n.off=n.release;n.lift=n.up;n.depart=n.leave;
  }
  return { keysDown, events };
}
export class Action {
  /** Pairs of key travel and hammer travel in pitch order. */
  data = new Float32Array(88 * 2);
  byKey;
  constructor(byKey) {
    this.byKey = byKey;
  }
  at(t,take) {
    for (let i = 0; i < 88; ++i) {
      const list = this.byKey[i];
      let key = 0, hammer = 0;
      const stop = after(list, t + 0.13);
      // A trill can contain more than three attacks inside the lookahead.
      let start=stop-1;
      while(start>0&&list[start].time>t-.041)start--;
      for (let k = Math.max(0,start); k < stop; k++) {
        const a = list[k];
        if(a.independent)strikeTime(a,take?.velocities?.[a.id]??a.velocity,
          take?.groove?take.groove*take.offsets[a.id]:0);
        if (t < a.down || t > a.up) continue;
        const d = depression(a, t);
        key = Math.max(key, d);
        const strike = t < a.onset ? d * d : 0.46 + 0.54 * Math.exp(-(t - a.onset) * 62);
        hammer = Math.max(hammer, t < a.release ? strike : d * strike);
      }
      this.data[i * 2] = key;
      this.data[i * 2 + 1] = hammer;
    }
    return this.data;
  }
}
// Solve in a right hand frame. Reflect the completed left hand at the end.
export const home = [-54, -28, -5, 17, 39];
const reaches = [112, 160, 174, 165, 146];
const offsetsBlack = [63.5, 75, 82, 77, 68];
const reachMinOffset = [-7, 12, 36, 63, 93];
const reachMaxOffset = [-103, -75, -46, -18, 1];
function afterCluster(clusters, t) {
  let l = 0;
  let r = clusters.length;
  while (l < r) {
    const m = l + r >> 1;
    if (clusters[m].time > t) r = m;
    else l = m + 1;
  }
  return l;
}
/** Monotone Fritsch-Carlson cubic Hermite slope at knot `k` (zero overshoot, smooth carry-through). */
function hermiteSlope(tPrev, vPrev, tCur, vCur, tNext, vNext, flow) {
  if (flow <= 1e-3) return 0;
  const h0 = tCur - tPrev;
  const h1 = tNext - tCur;
  if (h0 <= 1e-4 || h1 <= 1e-4) return 0;
  const d0 = (vCur - vPrev) / h0;
  const d1 = (vNext - vCur) / h1;
  // Opposite directions or flat segment -> gentle settle at the turn (no overshoot).
  if (d0 * d1 <= 0) return 0;
  // Weighted harmonic mean guarantees monotonicity inside [vPrev, vNext].
  const w0 = 2 * h1 + h0;
  const w1 = h1 + 2 * h0;
  const slope = (w0 + w1) / (w0 / d0 + w1 / d1);
  return slope * flow;
}
function evalHermite(v0, v1, m0, m1, u, span) {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * m0 * span + (-2 * u3 + 3 * u2) * v1 + (u3 - u2) * m1 * span;
}
export class Part {
  side;
  all;
  fingers;
  clusters;
  onKeys;
  /** `onKeys` starts the hand at its first notes. Without it, the hand starts in the lap. */
  constructor(events, hand, onKeys = false) {
    if(events)finish(this.plan(events,hand,onKeys));
  }
  *plan(events,hand,onKeys){
    this.onKeys = onKeys;
    this.side = hand === "right" ? 1 : -1;
    this.all=[];
    this.fingers=Array.from({length:5},()=>[]);
    for(let i=0;i<events.length;i++){
      if((i&511)===511)yield;
      const n=events[i];
      if(n.hand!==hand)continue;
      this.all.push(n);
      this.fingers[n.finger-1].push(n);
      n.center=n.x*this.side-home[n.finger-1];
    }
    this.clusters = yield* this.buildClusters();
    let tail = -Infinity;
    for (const c of this.clusters) {
      tail = Math.max(tail, c.leave);
      c.tail = tail;
      c.weight = Math.sqrt(c.notes.reduce((a,n) => a + n.velocity ** 2, 0));
    }
    // Pick a point on the key once. A held finger must not slide with the wrist.
    let count=0;
    for (const n of this.all) {
      if((++count&63)===0)yield;
      const landing = this.phrase(n.time);
      const z = 0.5 * (landing.position.z + this.phrase(n.release).position.z);
      const natural = limit(
        reaches[n.finger - 1] - z,
        n.finger === 1 ? 8 : 36,
        n.finger === 1 ? 12 : 42.3
      );
      const deeper = n.finger === 1 ? 0 : limit(83 - z, 0, 28) * 0.77;
      n.touchZ = -(n.dark ? offsetsBlack[n.finger - 1] + deeper : natural);
      if (!n.dark && n.finger !== 1) {
        // In an octave the little finger lands further forward. This leaves
        // the wrist back and lets the long fingers curve onto the white caps.
        if (n.finger === 5) this.place(n, limit(natural - 14, 22, 28));
        else this.place(n, Math.min(n.finger === 3 ? 35.5 : 38.5, natural));
      } else if (!n.dark) {
        // Leave room for the outer edge of the thumb on a wide reach.
        const reach = landing.position.x - n.x * this.side;
        n.x -= 1.42 * this.side * ease((reach - 30) / 38);
        n.touchZ = -4.7;
      }
    }
  }
  *buildClusters() {
    const groups = [];
    for (const n of this.all) {
      const last = groups[groups.length - 1];
      if (last && n.time - last[0].time < 0.018) last.push(n);
      else groups.push([n]);
    }
    const clusters=[];
    for(const notes of groups){
      if((clusters.length&255)===255)yield;
      let sx = 0;
      let sw = 0;
      let blackW = 0;
      let thumb = 0;
      let outer = 0;
      let inside = 0;
      let rollSum = 0;
      let low = -Infinity;
      let high = Infinity;
      let time = Infinity;
      let down = Infinity;
      let release = -Infinity;
      let leave = -Infinity;
      for (const n of notes) {
        if (n.time < time) time = n.time;
        if (n.down < down) down = n.down;
        if (n.release > release) release = n.release;
        if (n.leave > leave) leave = n.leave;
        const anchor = n.finger === 1 || n.finger === 5 ? 1.25 : 1;
        const w = anchor * (0.75 + 0.45 * n.velocity);
        sx += w * n.center;
        sw += w;
        if (n.dark) blackW += w;
        if (n.finger === 1) thumb = Math.max(thumb, n.dark ? 2 : 1);
        if (n.dark && n.finger === 5) outer = 1;
        if (!n.dark && n.finger !== 1) inside = 1;
        rollSum += w * (n.finger - 3) * 0.04;
        const p = n.x * this.side;
        low = Math.max(low, p - reachMinOffset[n.finger - 1]);
        high = Math.min(high, p - reachMaxOffset[n.finger - 1]);
      }
      const meanX = sx / (sw || 1);
      const x = low <= high ? limit(meanX, low, high) : (low + high) / 2;
      const depth = blackW / (sw || 1);
      const across = Math.max(0, thumb - 1);
      const z = mix(122 - 19 * depth - 22 * Math.min(1, thumb), 47, across);
      clusters.push({
        time,
        down,
        release,
        leave,
        x,
        low,
        high,
        z,
        yOffset: 0,
        depth,
        thumb: Math.min(1, thumb),
        across,
        outer,
        inside,
        roll: limit(-rollSum / (sw + 2e-3), -0.12, 0.12),
        notes
      });
    }
    // Two light Zhu-style phrase-smoothing passes over adjacent clusters so rapid runs and
    // black-key approaches anticipate smoothly instead of zigzagging note-by-note.
    for (let pass = 0; pass < 2; pass++) {
      const nextX = clusters.map((c) => c.x);
      const nextZ = clusters.map((c) => c.z);
      for (let k = 0; k < clusters.length; k++) {
        if((k&511)===511)yield;
        const cur = clusters[k];
        let wx = 1;
        let sumX = cur.x;
        let wz = 1;
        let sumZ = cur.z;
        if (k > 0) {
          const prev = clusters[k - 1];
          const dt = cur.time - prev.time;
          if (dt < 0.38) {
            const w = smoother(1 - dt / 0.38) * 0.28;
            sumX += prev.x * w;
            wx += w;
          }
          if (dt < 0.45) {
            const w = smoother(1 - dt / 0.45) * 0.22;
            sumZ += prev.z * w;
            wz += w;
          }
        }
        if (k + 1 < clusters.length) {
          const next = clusters[k + 1];
          const dt = next.time - cur.time;
          if (dt < 0.42) {
            const w = smoother(1 - dt / 0.42) * 0.34;
            sumX += next.x * w;
            wx += w;
          }
          if (dt < 0.5) {
            // Anticipate upcoming black-key / thumb-on-black depth up to ~500 ms early (Furuya 2013).
            const w = smoother(1 - dt / 0.5) * (next.across > 0.5 ? 0.36 : 0.24);
            sumZ += next.z * w;
            wz += w;
          }
        }
        const candX = sumX / wx;
        nextX[k] = cur.low <= cur.high ? limit(candX, cur.low, cur.high) : (cur.low + cur.high) / 2;
        nextZ[k] = sumZ / wz;
      }
      for (let k = 0; k < clusters.length; k++) {
        clusters[k].x = nextX[k];
        clusters[k].z = nextZ[k];
      }
    }
    return clusters;
  }
  /**
   * Align each cluster's target pose with the actual steered IK landing pose so the wrist
   * glides directly from one real playing posture to the next without release/arrival lurches.
   */
  *calibrate(sample) {
    const targets=[];
    for(const c of this.clusters){
      if((targets.length&31)===31)yield;
      const base = this.phrase(c.time).position;
      const landed = sample(c.time);
      targets.push({
        x: landed.x,
        z: landed.z,
        yOffset: limit(landed.y - base.y, -12, 12)
      });
    }
    for (let k = 0; k < this.clusters.length; k++) {
      this.clusters[k].x = targets[k].x;
      this.clusters[k].z = targets[k].z;
      this.clusters[k].yOffset = targets[k].yOffset;
    }
  }
  /**
   * Put the pad of a finger on a white key, at a depth from the front edge. Only the narrow
   * part of a white key goes between the black keys, thus a deep pad moves to its centre.
   */
  place(n, depth) {
    const { x, stem } = keys[n.pitch - 21];
    n.touchZ = -depth;
    n.x = mix(x, (stem[0] + stem[1]) * 0.5, mix(0.45, 1, ease((depth - 42) / 10)));
  }
  rest(t) {
    const next = this.all[after(this.all, t)];
    // A hand that starts on the keys moves to the lap only before a long rest.
    let last = this.onKeys ? 0 : -Infinity;
    // A held bass can outlast many attacks in a second voice.
    for (const list of this.fingers) {
      const prev = list[after(list, t) - 1];
      if (prev) last = Math.max(last, prev.leave);
    }
    const nextDown = next?.down ?? Infinity;
    const gap = nextDown - last;
    // Only withdraw to the lap on genuine multi-measure rests (>= 3.6 s),
    // never detouring toward neutral during short 1-3 s pauses.
    const longEnough = smoother((gap - 3.6) / 1.4);
    if (longEnough <= 0) return 0;
    // Product of two C^2 ramps eliminates the V-shaped midpoint cusp and arrives
    // seamlessly right into nextDown without freezing early above the keys.
    const out = last === -Infinity ? 1 : smoother((t - last - 1.22) / 1.48);
    const back = nextDown === Infinity ? 1 : ease((nextDown - t + 0.02) / 1.15);
    return longEnough * out * back;
  }
  phrase(t) {
    const i = after(this.all, t);
    const recent = [];
    let w = 0;
    let accent = 0, raise = 0, rebound = 0, rotation = 0, fan = 0;
    for (let j = Math.max(i - 22, 0); j < Math.min(this.all.length, i + 21); j++) {
      const n = this.all[j];
      if (n.time > t + 1.05) break;
      const dt = Math.max(0, n.down - t, t - n.leave);
      const strength = 0.75 + 0.45 * n.velocity;
      w += strength * pulse(dt, 0, 0.38);
      if (dt < 0.35) {
        recent.push(n);
        // Accumulate gestures before limiting them. Maxima would introduce a cusp
        // where two notes trade control of the wrist in a fast run.
        const force = 0.28 + n.velocity * n.velocity * 1.5;
        const impulse = pulse(t, n.onset + 0.014, 0.087) * force;
        accent += impulse;
        raise += pulse(t, n.onset - 0.122, 0.12) * force;
        const short = smoother((0.38 - (n.release - n.onset)) / 0.32);
        rebound += pulse(t, n.onset + 0.154, 0.134) * force * (0.57 + short + (n.dark ? 0.34 : 0));
        rotation += (3 - n.finger) * impulse * 0.48;
        if(n.finger>=4)fan+=pulse(dt,0,.154)*(n.finger===5?1:.36)*strength;
      }
    }
    // Evaluate continuous C^2 cluster-to-cluster wrist trajectory (Fritsch-Carlson Hermite
    // during flowing passages, minimum-jerk bell curve across detached gaps).
    const cs = this.clusters;
    const ci = afterCluster(cs, t);
    const prev = cs[ci - 1];
    const next = cs[ci];
    // Transfer weight over the hand while a note is held. The palm tips
    // forward as the wrist arches, leaving a loaded fingertip on the key.
    let arch = 0, turn = 0, carry = 0;
    for (let j = Math.max(0,ci-12); j < Math.min(cs.length,ci+4); j++) {
      const c = cs[j], d = cs[j+1];
      const held = c.leave-c.time;
      const room = Math.min(held, (d?.time ?? Infinity)-c.time+.16);
      const sustain = ease((room-.19)/.51);
      const dt = t-c.time;
      const peak = Math.min(.48, room*.52);
      arch += (.54+.46*Math.min(1,c.weight))*sustain*pulse(dt,peak,.19+peak*.37);
      if (d) {
        const dx = d.x-c.x, span = Math.max(.12,d.time-c.time);
        const move = Math.tanh(dx/105)*pulse(dt,span*.57,Math.min(.42,span*.48));
        turn += move;
        carry += Math.abs(move)*ease((span-.07)/.24);
      }
    }
    arch = Math.tanh(1.52*arch);
    turn = Math.tanh(turn);
    const gap = (next?.down ?? Infinity) - (prev?.tail ?? Infinity);
    const free = prev ? t-prev.tail : 0;
    const hang = prev ? ease((gap-.36)/.97)*smoother(free/Math.min(.72,Math.max(.22,gap*.46)))*
      smoother(((next?.down ?? Infinity)-t)/.83)*(1-smoother((free-1.04)/1.08)) : 0;
    let x = 159;
    let z = 122;
    let yOffset = 0;
    let depth = 0;
    let thumb = 0;
    let across = 0;
    let outer = 0;
    let inside = 0;
    let roll = 0;
    let leap = 0;
    let floatArc = 0;
    if (!prev && next) {
      x = next.x;
      z = next.z;
      yOffset = next.yOffset;
      depth = next.depth;
      thumb = next.thumb;
      across = next.across;
      outer = next.outer;
      inside = next.inside;
      roll = next.roll;
    } else if (prev && !next) {
      x = prev.x;
      z = prev.z;
      yOffset = prev.yOffset;
      depth = prev.depth;
      thumb = prev.thumb;
      across = prev.across;
      outer = prev.outer;
      inside = prev.inside;
      roll = prev.roll;
    } else if (prev && next) {
      const freeGap = next.down - prev.leave;
      const holdDur = prev.leave - prev.time;
      const stepDur = next.time - prev.time;
      // Only wait near prev.leave on genuine long sustained holds (> 0.65 s, e.g. whole-note bass).
      // During flowing melodies and arpeggios, let the wrist glide continuously from prev.time to next.time
      // (while the reach envelope below keeps held fingers comfortably anchored).
      const waitHold = smoother((holdDur - 0.55) / 0.45) * smoother(freeGap / 0.14);
      const tStart = mix(prev.time, Math.max(prev.time, prev.leave - 0.12), waitHold);
      // Adjacent clusters can be just 35 ms apart. Finish on the attack.
      const span = next.time - tStart;
      const u = limit((t - tStart) / span);
      // Fritsch-Carlson monotone Hermite tangents carry momentum smoothly through multi-note
      // phrases and arpeggios up to ~0.85 s/note without pausing on every note or overshooting turns.
      const prev2 = cs[ci - 2];
      const next2 = cs[ci + 1];
      const flow0 = prev2 && waitHold < 0.85 ? (1 - waitHold) * smoother((0.85 - Math.max(stepDur, prev.time - prev2.time)) / 0.45) : 0;
      const flow1 = next2 && waitHold < 0.85 ? (1 - waitHold) * smoother((0.85 - Math.max(stepDur, next2.time - next.time)) / 0.45) : 0;
      const s = smoother(u);
      const blendHermite = Math.max(flow0, flow1);
      if (blendHermite > 1e-3) {
        const mx0 = prev2 ? hermiteSlope(prev2.time, prev2.x, prev.time, prev.x, next.time, next.x, flow0) : 0;
        const mx1 = next2 ? hermiteSlope(prev.time, prev.x, next.time, next.x, next2.time, next2.x, flow1) : 0;
        const mz0 = prev2 ? hermiteSlope(prev2.time, prev2.z, prev.time, prev.z, next.time, next.z, flow0) : 0;
        const mz1 = next2 ? hermiteSlope(prev.time, prev.z, next.time, next.z, next2.time, next2.z, flow1) : 0;
        const hx = evalHermite(prev.x, next.x, mx0, mx1, u, span);
        const hz = evalHermite(prev.z, next.z, mz0, mz1, u, span);
        x = mix(mix(prev.x, next.x, s), hx, blendHermite);
        z = mix(mix(prev.z, next.z, s), hz, blendHermite);
      } else {
        x = mix(prev.x, next.x, s);
        z = mix(prev.z, next.z, s);
      }
      yOffset = mix(prev.yOffset, next.yOffset, s);
      depth = mix(prev.depth, next.depth, s);
      thumb = mix(prev.thumb, next.thumb, s);
      across = mix(prev.across, next.across, s);
      outer = mix(prev.outer, next.outer, s);
      inside = mix(prev.inside, next.inside, s);
      roll = mix(prev.roll, next.roll, s);
      if (freeGap > 0.02) {
        const drift = Math.abs(prev.x - next.x);
        const airU = limit((t - prev.leave) / Math.max(0.04, next.down - prev.leave));
        const airArc = Math.sin(airU * Math.PI) ** 2;
        const leapAmp = Math.min(26, Math.max(0, drift - 42) * 0.132) * smoother(freeGap / 0.08);
        leap = leapAmp * airArc;
        // Single gentle floating breath across longer in-air pauses (replaces abrupt idle bumps).
        floatArc = smoother((freeGap - 0.35) / 0.85) * airArc;
      }
    }
    // Keep the wrist inside the feasible reach envelope of any simultaneously held voices.
    let low = -Infinity;
    let high = Infinity;
    for (const n of recent) {
      const gap = Math.max(n.down - t, t - n.release, 0);
      const p = n.x * this.side;
      const move = travelAllowance(gap);
      low = Math.max(low, p - reachMinOffset[n.finger - 1] - move);
      high = Math.min(high, p - reachMaxOffset[n.finger - 1] + move);
    }
    if (Number.isFinite(low)) x = low <= high ? limit(x, low, high) : (low + high) / 2;
    const idle = 1 - smoother(w / 0.55);
    const breath = Math.sin(t * 2.9 + this.side);
    const extension = outer * (1 - 0.9 * across);
    raise = Math.tanh(raise);
    accent = Math.tanh(accent);
    rebound = Math.tanh(rebound);
    const lift = 83*hang;
    const archHeight = 35*arch + 14*Math.tanh(carry);
    const y = 48 + yOffset + 4.2 * depth + 3 * extension * inside +
      10 * raise - 9.5 * accent + 10 * rebound + 1.3 * breath + floatArc * 7 + leap - 5 * across +
      lift + archHeight;
    z += 2.1 * breath + floatArc * 10 + 2.3 * rebound - 1.7 * raise - 13*arch + 36*hang;
    return {
      position: new Vector3(x, y, z),
      idle,
      leap: leap + lift + archHeight*.22,
      recent,
      roll: roll - 0.238 * extension - 0.105 * thumb * (1 - across) + 0.055 * Math.tanh(rotation) - .123*turn,
      pitch: 0.016 + 0.025 * raise - 0.021 * accent - 0.032 * rebound + 0.02 * breath + 0.05 * across + 0.099 * thumb + 0.072 * extension * inside - .0085*archHeight - .055*hang,
      // Each hand is solved in its mirrored frame. Lead outer notes with
      // the whole wrist, before finger contact and through the release.
      yaw: limit((150 - x) * .00038, -.17, .12) - .11*across - .08*turn - .285*Math.tanh(fan)
    };
  }
}
