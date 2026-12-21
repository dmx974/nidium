// Adapted from qiao/openpiano (fd63b7a). MIT, see ../licenses/OpenPiano.txt.
import { Euler, Matrix4, Quaternion, Vector3 } from "../vendor/geometry.js";
import {placeStroke,posture} from "./posture.js";
const skeleton = JSON.parse(File.readSync("motion/rig.json", { encoding: "utf8" }));
const pads = JSON.parse(File.readSync("motion/pads.json", { encoding: "utf8" }));
import {
  after,
  depression,
  ease,
  finish,
  home,
  keys,
  KEY_TRAVEL,
  limit,
  mix,
  Part,
  pulse,
  strikeTime,
  travelAllowance,
  smoother,
  surface
} from "./action.js";
const digits = skeleton.map((points, i) => {
  const joints = points.map((p) => new Vector3(...p));
  const delta = joints.slice(1).map((p, k) => p.clone().sub(joints[k]));
  const length = delta.map((v) => v.length());
  return {
    joints,
    dirs: delta.map((v) => v.normalize()),
    length,
    reach: length[0] + length[1] + length[2],
    radius: [9.22, 7.28, 7.63, 7.42, 6.35][i]
  };
});
const fingerY = [13.2, 18.6, 19.3, 18.4, 16.5];
const fingerZ = [-110, -158, -171, -161, -133];
function goal(t, part, i, wrist, base, flight) {
  const notes = part.fingers[i];
  let index = after(notes, t);
  while(index&&notes[index-1].onset>t)index--;
  while(index<notes.length&&notes[index].onset<=t)index++;
  const prev = notes[index - 1], next = notes[index];
  if(flight){
    if(prev&&prev.leave>flight.start)flight.start=prev.leave;
    if(next&&next.down<flight.end)flight.end=next.down;
  }
  const neutral = new Vector3(home[i], 0, fingerZ[i]).applyQuaternion(base).add(wrist.position);
  neutral.y = fingerY[i] + wrist.idle * 10 + wrist.leap + limit(wrist.position.y - 51, -3, 4) + 1.25 * Math.sin(t * 3.3 + i * 0.82);
  const a = prev ? t - prev.leave : Infinity;
  const b = next ? next.down - t : Infinity;
  const d = digits[i];
  const exact = (n2) => new Vector3(n2.x * part.side, surface(n2.dark, n2.touchZ, depression(n2, t)) + d.radius, n2.touchZ);
  if (a <= 0 || b <= 0) {
    const n2 = b <= 0 ? next : prev;
    return { pos: exact(n2), pin: 1, event: n2, touch: true };
  }
  // Let the finger leave the old key before its pad moves sideways.
  if (prev && next && a + b < 0.39 && (prev.pitch !== next.pitch || a + b < 0.255)) {
    const phase = a / (a + b);
    const lift = Math.sin(Math.PI * phase) ** 2;
    const p2 = exact(prev).lerp(exact(next), smoother(phase));
    if (prev.pitch === next.pitch) {
      // Stay over the key while it resets. The pad rises a few millimetres
      // above the moving keytop. Let the other fingers steer the wrist
      // while it hovers, especially across a wide intervening chord.
      p2.y += Math.min(5, (a + b) * 26) * lift;
      return { pos: p2, pin: 1 - .18 * lift, event: a < b ? prev : next, touch: false };
    }
    const leap = Math.min(11, Math.abs(prev.x - next.x) * 0.083);
    const pass = i === 0 && (prev.dark || next.dark) ? ease((Math.abs(prev.x - next.x) - 24) / 46) : 0;
    p2.z += pass * (prev.dark && next.dark ? 33 : 18) * lift;
    p2.y += lift * (Math.min(11, (a + b) * 85) + leap + 0.31 * wrist.leap) * (1 - pass * 0.74);
    return { pos: p2, pin: 1 - 0.36 * lift, event: a < b ? prev : next, touch: false };
  }
  const left = a < (a + b) * 0.42;
  const n = left ? prev : next;
  if (!n) return { pos: neutral, pin: 0, touch: false };
  const distance = Math.abs(neutral.x - n.x * part.side);
  const time = (left ? a : b) / Math.min(
    (a + b) * (left ? 0.42 : 0.58),
    (left ? 0.177 : 0.215) + limit(distance * 51e-5, 0, 0.12)
  );
  const weight = 1 - smoother(time);
  if (weight <= 0) return { pos: neutral, pin: 0, touch: false };
  const p = neutral.lerp(exact(n), weight);
  p.y += (4.9 + Math.min(13, distance * 0.12)) * Math.sin(Math.PI * time) ** 2;
  return { pos: p, pin: weight, event: n, touch: false };
}
function openHand(tips) {
  // Only the thumb can pass below another finger. Spread the free fingers
  // around the fingers that have to stay on a particular key.
  for (let k = 0; k < 4; ++k) {
    for (let j = 1; j < 4; ++j) {
      const i = k % 2 === 0 ? j : 4 - j;
      const a = tips[i], b = tips[i + 1];
      const gap = 17.2 - limit(Math.abs(a.pos.z - b.pos.z) - 5, 0, 10) * 0.51;
      const push = gap - (b.pos.x - a.pos.x);
      if (push <= 0) continue;
      const freeA = 1 - a.pin, freeB = 1 - b.pin;
      if (freeA + freeB < 1e-5) continue;
      const factor = 0.85 * push / Math.max(0.32, freeA + freeB);
      a.pos.x -= factor * freeA;
      b.pos.x += factor * freeB;
    }
  }
  // Oppose the thumb in depth. A lateral push changes sides as the wrist
  // passes an anchored index finger and can make a free thumb snap across it.
  const thumb = tips[0];
  for (let i = 1; i <= 2; i++) {
    const other = tips[i];
    const dx = other.pos.x - thumb.pos.x;
    const tuck = ease((47 - dx) / 50) * ease((1 - thumb.pin) * 1.18);
    thumb.pos.z += tuck * limit(other.pos.z + 29 - thumb.pos.z, 0, 57);
  }
}
const bendHint = new Vector3(0, 1, -1.5);
const thumbHint = new Vector3(-0.89, 0.82, -0.31);
const armAxis = new Vector3(0, 0, 1);
const zero = new Vector3();
const boneOffset = new Vector3();
const traceDir = new Vector3();
const traceUp = new Vector3();
const reachDelta = new Vector3();
const finalRot = new Quaternion();
const finalStep = new Quaternion();
const finalPath = new Vector3();
const finalLocal = new Vector3();
const finalArmDir = new Vector3();
const rotEuler = new Euler(0, 0, 0, "YXZ");
function boneMatrix(out, source, target, q) {
  boneOffset.copy(source).applyQuaternion(q);
  out.makeRotationFromQuaternion(q).setPosition(target.x - boneOffset.x, target.y - boneOffset.y, target.z - boneOffset.z);
}
// The distal joint follows the middle joint. Solve the flexion from the
// wrist-to-pad constraint. All transformations keep the phalanx lengths.
function flex(length, distance, digit, pin) {
  const [a, b, c] = length;
  // Ease the distal joint open as the pad takes weight. Couple the outer
  // fingers more strongly when relaxed, without changing the endpoint.
  const thumb = digit === 0;
  const curl = smoother((1 - distance / (a + b + c)) / 0.38);
  const ratio = thumb ? 0.47 : 0.34 + 0.035 * (digit - 1) + 0.15 * curl - 0.09 * pin;
  let lo = 0, hi = thumb ? 1.42 : 1.94;
  const r = distance * distance - a * a - b * b - c * c;
  for (let step = 0; step < 16; step++) {
    const angle = (lo + hi) * 0.5;
    const result = 2 * (a * b * Math.cos(angle) + b * c * Math.cos(ratio * angle) + a * c * Math.cos((1 + ratio) * angle));
    if (result > r) lo = angle;
    else hi = angle;
  }
  const v = (lo + hi) * 0.5, w = (1 + ratio) * v;
  const start = Math.atan2(b * Math.sin(v) + c * Math.sin(w), a + b * Math.cos(v) + c * Math.cos(w));
  return [start, start - v, start - w];
}
// The distal bend changes the height of the pad center above the key.
function support(i, bone, note, t) {
  const a = KEY_TRAVEL * depression(note, t);
  const e = bone.elements;
  const points = pads[i];
  let clearance = 0;
  const slope = Math.tan(a);
  for (let j = 0; j < points.length; j += 3) {
    const x = points[j], y = points[j + 1], z = points[j + 2];
    const dz = e[2] * x + e[6] * y + e[10] * z;
    let h = -(e[1] * x + e[5] * y + e[9] * z) - slope * dz;
    if (note.dark) {
      const dx = e[0] * x + e[4] * y + e[8] * z;
      const edge = Math.max(0, Math.abs(dx) - 4.94);
      const nose = Math.max(0, note.touchZ + dz + 62.4 - 27.5 * Math.sin(a));
      h -= edge * edge * 6 + Math.min(2.12 * nose, 0.56 * nose * nose);
    } else if (note.touchZ + dz > 15 * Math.sin(a)) continue;
    clearance = Math.max(clearance, h);
  }
  return clearance;
}
// Account for both the time until contact and the time since release.
// Handles both far-reach pulling and near-cramp backing off smoothly inside the filtered
// wrist guide so live reach() only makes tiny micro-corrections at key contact.
function steer(part, t) {
  const wrist = part.phrase(t);
  const origin = wrist.position;
  const q = new Quaternion().setFromEuler(new Euler(wrist.pitch, wrist.yaw, wrist.roll, "YXZ"));
  const anchors = [];
  for (const n of wrist.recent) {
    const dt = Math.max(n.down - t, t - n.leave, 0);
    if (dt > 0.26) continue;
    const i = n.finger - 1;
    const root = digits[i].joints[0].clone().applyQuaternion(q);
    const point = new Vector3(
      n.x * part.side,
      surface(n.dark, n.touchZ, depression(n, t)) + digits[i].radius,
      n.touchZ
    ).sub(root);
    const far = digits[i].reach * (i === 0 ? 0.95 : 0.939) + travelAllowance(dt);
    const near = digits[i].reach * (i === 0 ? 0.684 : 0.49) - dt * 180;
    anchors.push({ point, far, near, weight: smoother(1 - dt / 0.26) });
  }
  const v = new Vector3();
  for (let round = 0; round < 6; round++) {
    for (let k = 0; k < anchors.length; k++) {
      const { point, far, near, weight } = anchors[round % 2 ? k : anchors.length - 1 - k];
      v.subVectors(point, origin);
      const n = v.length();
      if (n < 0.01) continue;
      if (n > far) {
        v.y *= 0.385;
        origin.addScaledVector(v, weight * (n - far) / n);
        origin.y = Math.max(36.5, origin.y);
      } else if (n < near) {
        // Relieve a cramped knuckle gently back in +Z (never deeper into the keys) and mildly in Y.
        v.y *= 0.28;
        if (v.z > 0) v.z = -v.z * 0.5;
        origin.addScaledVector(v, weight * 0.75 * (n - near) / n);
        origin.y = Math.max(36.5, origin.y);
      }
    }
  }
  return wrist;
}
/** The largest slope of the line from the knuckle to the pad: its height for each unit of length. */
const STEEP = 1.15;
/**
 * Move the pads on the white keys to a natural depth below the knuckles.
 *
 * The first plan puts each pad near the front edge. When the wrist is deep in the keys, the
 * knuckle is then above the pad or behind it, and the finger stands upright. This occurs with
 * a thumb or a long finger on a black key, and in a wide chord. A pianist plays such a white
 * key further in, between the black keys.
 */
function* settle(part) {
  const root = new Vector3();
  let count=0;
  for (const n of part.all) {
    if((++count&31)===0)yield;
    if (n.dark || n.finger === 1) continue;
    const i = n.finger - 1;
    const d = digits[i];
    // The pad does not slide on a held key. Use the wrist at the attack and at the release.
    const knuckle = new Vector3();
    for (const t of [n.time, n.release]) {
      const wrist = steer(part, t);
      root.copy(d.joints[0]).applyQuaternion(rotation(wrist)).add(wrist.position);
      knuckle.addScaledVector(root, 0.5);
    }
    // A finger that stretches to the side has less length for the depth.
    const height = knuckle.y - d.radius;
    const used = height * height + (n.x * part.side - knuckle.x) ** 2;
    const length = (share) => Math.sqrt(Math.max(0, (d.reach * share) ** 2 - used));
    const upright = Math.sqrt(Math.max(0, (height / STEEP) ** 2 - (used - height * height)));
    const depth = Math.min(upright, length(0.93));
    // A finger that points to the side cannot go between the black keys: its last joint
    // would cross the adjacent black key. Keep its pad in front of them.
    const sideways = Math.abs(n.x * part.side - knuckle.x);
    const deepest = mix(112, 48, ease((sideways - 14) / 18));
    part.place(n, limit(depth - knuckle.z, -n.touchZ, Math.max(-n.touchZ, deepest)));
  }
}

// Choose once in score space, never per frame. A slight bias towards the
// following note and correlated offsets keep repeated attacks in one area.
function* landings(part) {
  for(const c of part.clusters){
    if(c.notes.length<3)continue;
    const thumb=c.notes.find(n=>n.finger===1),index=c.notes.find(n=>n.finger===2);
    const little=c.notes.find(n=>n.finger===5);
    if(thumb&&little&&Math.abs(little.pitch-thumb.pitch)>=11){
      // On a wide grip use the inside of the two outer keys. Leave
      // room between the thumb and the index on neighbouring notes.
      little.inset=-part.side*2.9;
      thumb.inset=part.side*2;
      if(index&&Math.abs(index.pitch-thumb.pitch)<3)index.inset=part.side*1.7;
    }
  }
  let seed = 0x23209 + part.side;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648) - 1;
  for (const events of part.fingers) {
    let drift = 0;
    for (let i = 0; i < events.length; i++) {
      if((i&255)===255)yield;
      const n = events[i], next = events[i + 1];
      const heading = next ? Math.tanh((next.pitch - n.pitch) / 5) : 0;
      drift = 0.42 * drift + noise() * 0.58;
      const thumb = n.finger === 1;
      const [lo, hi] = n.dark ? [64, 106] : thumb ? [4.6, 11] : [17, 109];
      const depth = limit(-n.touchZ + (thumb ? 2.1 : 0) +
        (0.52 * drift + 0.48 * noise() + 0.3 * (n.velocity - 0.5)) * (thumb ? 3.2 : 6.4), lo, hi);
      if (!n.dark && !thumb) part.place(n, depth);
      else n.touchZ = -depth;
      const key = keys[n.pitch - 21];
      const narrow = n.dark || depth > 46;
      const [left, right] = narrow ? key.stem : key.limits;
      const margin = Math.min((right - left) * 0.41, narrow ? 4.45 : 7.8);
      n.x = limit(n.x + (noise() + heading * 0.32) * (narrow ? 1.05 : 2.3), left + margin, right - margin);
      if(n.inset)n.x=limit(mix(n.x,key.x+n.inset,.78),left+margin,right-margin);
      n.centerX=n.x;n.depth=-n.touchZ;
    }
  }
}
// A short symmetrical filter preserves the timing of a stroke. Cache at
// a fixed rate so seeking and recording use the same curve as playback.
class Path {
  knots = new Map();
  part;
  constructor(part) {
    this.part = part;
  }
  knot(frame) {
    let result = this.knots.get(frame);
    if (!result) {
      if (this.knots.size >= 96) this.knots.delete(this.knots.keys().next().value);
      result = steer(this.part, frame / 40);
      this.knots.set(frame, result);
    }
    return result;
  }
  at(t, velocity = 0) {
    const i = Math.floor(t * 40);
    const u = t * 40 - i, s = 1 - u;
    const spline = [s ** 3, 3 * u ** 3 - 6 * u * u + 4, 3 * s ** 3 - 6 * s * s + 4, u ** 3];
    const result = { position: new Vector3(), pitch: 0, yaw: 0, roll: 0, leap: 0, idle: 0 };
    for (let j = 0; j < 8; j++) {
      let weight = 0;
      for (let k = Math.max(0, j - 4); k <= Math.min(3, j); k++)
        weight += spline[k] * [1, 4, 6, 4, 1][j - k] / 96;
      // At the sharp end use the local cubic alone. All settings share
      // the same score samples, so dragging the slider needs no replan.
      const local = j >= 2 && j <= 5 ? spline[j - 2] / 6 : 0;
      weight = mix(weight, local, velocity < 0 ? .66 * (1 + velocity) : .66 + .34 * velocity);
      const p = this.knot(i + j - 3);
      result.position.addScaledVector(p.position, weight);
      result.pitch += p.pitch * weight;
      result.yaw += p.yaw * weight;
      result.roll += p.roll * weight;
      result.leap += p.leap * weight;
      result.idle += p.idle * weight;
    }
    return result;
  }
}
// Guide the free fingers around a held one. Tip separation alone misses a
// collision with the middle joint when the wrist shifts across the keys.
function trace(i, tip, points) {
  const d = digits[i];
  traceDir.subVectors(tip.pos, points[0]);
  const distance = traceDir.length();
  if (distance < 1e-3) traceDir.set(0, -1, 0);
  else traceDir.divideScalar(distance);
  traceUp.copy(i === 0 ? thumbHint : bendHint);
  if (i === 0) {
    const curl = ease((1 - tip.pin) * 3.22);
    traceUp.y -= curl * 0.39;
    traceUp.z += curl * 0.76;
  }
  traceUp.addScaledVector(traceDir, -traceUp.dot(traceDir)).normalize();
  const bend = flex(d.length, distance, i, tip.pin);
  for (let j = 0; j < 3; j++) {
    points[j + 1].copy(points[j]).addScaledVector(traceDir, Math.cos(bend[j]) * d.length[j]).addScaledVector(traceUp, Math.sin(bend[j]) * d.length[j]);
  }
}
function avoid(tips, joints) {
  const offsets = digits.map(() => new Vector3());
  const a = new Vector3(), b = new Vector3(), delta = new Vector3(), best = new Vector3();
  const freedom = tips.map((p) => ease((1 - p.pin) * 5.6));
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (let i = 0; i < 5; i++) {
      offsets[i].set(0, 0, 0);
      trace(i, tips[i], joints[i]);
    }
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 5; j++) {
        const total = freedom[i] + freedom[j];
        if (total < 1e-3) continue;
        let largest = 0;
        for (let s = 2; s <= 6; s++) {
          const u = s >> 1;
          a.copy(joints[i][u]);
          if (s % 2) a.lerp(joints[i][u + 1], 0.5);
          const ra = (i === 0 ? 10.1 : 8.7) - (s - 2) * 0.36;
          for (let r = 2; r <= 6; r++) {
            const v = r >> 1;
            b.copy(joints[j][v]);
            if (r % 2) b.lerp(joints[j][v + 1], 0.5);
            delta.subVectors(b, a);
            const radius = ra + (j === 4 ? 7.5 : 8.68) - (r - 2) * 0.35;
            const dsq = delta.lengthSq();
            if (dsq > radius * radius) continue;
            const len = Math.sqrt(dsq);
            if (radius - len <= largest) continue;
            largest = radius - len;
            if (len < 0.01) delta.set(1, 0, 0);
            best.copy(delta).normalize();
          }
        }
        if (largest < 0.01) continue;
        const strength = Math.min(5, largest * 0.79) / Math.max(1, total);
        offsets[i].addScaledVector(best, -strength * freedom[i]);
        offsets[j].addScaledVector(best, strength * freedom[j]);
        changed = true;
      }
    }
    if (!changed) return;
    for (let i = 0; i < 5; i++) {
      const p = tips[i].pos, o = offsets[i];
      if (o.lengthSq() < 1e-4) continue;
      const ground = mix(digits[i].radius + 1, 21.8, ease((-p.z - 41) / 17));
      if (o.y < 0) o.y = Math.max(o.y, Math.min(0, ground - p.y));
      if (o.z < 0 && p.y < ground + 2) o.z *= ease((p.z + 57) / 16);
      p.add(o);
    }
  }
}
function rotation(w, out = new Quaternion()) {
  return out.setFromEuler(rotEuler.set(w.pitch, w.yaw, w.roll, "YXZ"));
}
function reach(origin, roots, tips, t) {
  // A finger still in flight must not drag an anchored finger off its key.
  // Transfer across large leaps instead of trying to span both endpoints.
  const pins = tips.map(tip => tip.pin);
  for(let d=0;d<5;d++){
    const free=tips[d];
    if(free.touch||free.pin<=0)continue;
    for(let i=0;i<5;i++){
      const other=tips[i];
      if(i===d||pins[i]===0)continue;
      // A repeated key can change fingers. Fade the departing pad out of
      // the solve instead of trying to fit both fingertips on the same cap.
      if(free.event.pitch===other.event.pitch){
        const n=free.event;
        const gap=Math.max(n.down-t,t-n.leave,0);
        free.pin*=1-ease(gap/.024)*ease(pins[i]);
      }
      const span=Math.abs(free.pos.x-other.pos.x);
      const room=Math.min(i,d)===0 ? [0,85,121,148,173][Math.max(d,i)] : 32+26*Math.abs(i-d);
      const crossed=(free.pos.x-other.pos.x)*Math.sign(d-i);
      const conflict=Math.max(smoother((span-room)/42),smoother((8-crossed)/29));
      const airborne=Math.max(free.event.down-t,t-free.event.leave,0);
      // Two near-unit pins used to fight each other even when one pad
      // was already airborne. Keep the planted voice in charge until the
      // free finger's final approach, then hand off continuously.
      const priority=other.touch?ease(airborne/.016):smoother((pins[i]-pins[d])/.25);
      free.pin*=1-conflict*priority;
    }
  }
  // Project the active knuckles onto the reachable side of each contact.
  for (let round = 0; round < 8; round++) {
    for (let j = 0; j < 5; j++) {
      const i = round % 2 === 0 ? j : 4 - j;
      const tip = tips[i];
      if (tip.pin < 0.12) continue;
      reachDelta.subVectors(tip.pos, roots[i]).sub(origin);
      const n = reachDelta.length();
      const d = digits[i].reach;
      if (n < 0.01) continue;
      const near = i === 0 ? 0.684 : 0.49;
      const over = n - limit(n, d * near, d * 0.993);
      if (Math.abs(over) > 0) {
        if (over < 0) {
          reachDelta.y *= 0.35;
          // Never push a cramped wrist deeper into the keyboard (-Z); back it out (+Z) instead.
          if (reachDelta.z > 0) reachDelta.z = -reachDelta.z * 0.5;
        }
        origin.addScaledVector(reachDelta, tip.pin ** (round > 3 ? 12 : 4) * over / n);
        origin.y = Math.max(origin.y, 33.2);
      }
    }
  }
}
function avoidHands(leftOrigin, leftTips, leftJoints, rightOrigin, rightTips, rightJoints) {
  // Skip when hands are far apart horizontally or in depth.
  const wristGap = rightOrigin.x + leftOrigin.x;
  if (wristGap > 240) return;
  if (Math.abs(leftOrigin.z - rightOrigin.z) > 190) return;
  if (Math.abs(leftOrigin.y - rightOrigin.y) > 120) return;
  const freeL = leftTips.map((p) => p.touch ? 0 : ease((1 - p.pin) * 4.5));
  const freeR = rightTips.map((p) => p.touch ? 0 : ease((1 - p.pin) * 4.5));
  const anyFree = freeL.some((v) => v > 1e-3) || freeR.some((v) => v > 1e-3);
  if (!anyFree) return;
  const offL = digits.map(() => new Vector3());
  const offR = digits.map(() => new Vector3());
  const a = new Vector3();
  const b = new Vector3();
  const delta = new Vector3();
  const dir = new Vector3();
  const palmL = [new Vector3(), new Vector3()];
  const palmR = [new Vector3(), new Vector3()];
  const normalOrder = wristGap > 20;
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (let i = 0; i < 5; i++) {
      offL[i].set(0, 0, 0);
      offR[i].set(0, 0, 0);
      trace(i, leftTips[i], leftJoints[i]);
      trace(i, rightTips[i], rightJoints[i]);
    }
    // Palm / thenar anchor spheres in world coordinates (left X mirrored).
    palmL[0].copy(leftOrigin).lerp(leftJoints[0][0], 0.55);
    palmL[0].x = -palmL[0].x;
    palmL[1].copy(leftOrigin).lerp(leftJoints[1][0], 0.55);
    palmL[1].x = -palmL[1].x;
    palmR[0].copy(rightOrigin).lerp(rightJoints[0][0], 0.55);
    palmR[1].copy(rightOrigin).lerp(rightJoints[1][0], 0.55);
    // 1. Finger-to-finger spheres across the two hands.
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        const total = freeL[i] + freeR[j];
        if (total < 1e-3) continue;
        let largest = 0;
        for (let s = 1; s <= 6; s++) {
          const u = s >> 1;
          a.copy(leftJoints[i][u]);
          if (s % 2) a.lerp(leftJoints[i][u + 1], 0.5);
          a.x = -a.x;
          const ra = (i === 0 ? 12.2 : 9.4) - (s - 1) * 0.35;
          for (let r = 1; r <= 6; r++) {
            const v = r >> 1;
            b.copy(rightJoints[j][v]);
            if (r % 2) b.lerp(rightJoints[j][v + 1], 0.5);
            const rb = (j === 0 ? 12.2 : 9.4) - (r - 1) * 0.35;
            delta.subVectors(b, a);
            const radius = ra + rb + 2.5;
            const dsq = delta.lengthSq();
            if (dsq > radius * radius) continue;
            const len = Math.sqrt(dsq);
            if (radius - len <= largest) continue;
            largest = radius - len;
            if (normalOrder) {
              // Always separate outward away from the midline (left -> -X world, right -> +X world)
              // even if free thumbs slightly crossed before avoidance ran.
              dir.set(
                Math.max(0.75, delta.x / Math.max(len, 1)),
                delta.y / Math.max(len, 1) * 0.45,
                delta.z / Math.max(len, 1) * 0.25
              ).normalize();
            } else {
              // Crossed wrists: separate vertically with gentle lateral relief.
              const signY = leftOrigin.y >= rightOrigin.y ? -1 : 1;
              dir.set(
                delta.x / Math.max(len, 1) * 0.25,
                signY * 0.92,
                delta.z / Math.max(len, 1) * 0.25
              ).normalize();
            }
          }
        }
        if (largest < 0.05) continue;
        const strength = Math.min(10, largest * 0.85) / Math.max(0.6, total);
        // Convert world push (-dir for left, +dir for right) into each hand's local frame.
        if (freeL[i] > 1e-3) {
          const w = strength * freeL[i];
          offL[i].x += dir.x * w;
          offL[i].y += Math.max(-dir.y * w, normalOrder ? 0.18 * w : -dir.y * w);
          offL[i].z += i === 0 ? Math.max(-dir.z * w, 0.22 * w) : -dir.z * w;
        }
        if (freeR[j] > 1e-3) {
          const w = strength * freeR[j];
          offR[j].x += dir.x * w;
          offR[j].y += Math.max(dir.y * w, normalOrder ? 0.18 * w : dir.y * w);
          offR[j].z += j === 0 ? Math.max(dir.z * w, 0.22 * w) : dir.z * w;
        }
        changed = true;
      }
    }
    // 2. Free fingers against the other hand's medial palm / thenar eminence.
    for (let i = 0; i < 5; i++) {
      if (freeL[i] > 1e-3) {
        for (let s = 2; s <= 6; s++) {
          const u = s >> 1;
          a.copy(leftJoints[i][u]);
          if (s % 2) a.lerp(leftJoints[i][u + 1], 0.5);
          a.x = -a.x;
          for (const palm of palmR) {
            delta.subVectors(a, palm);
            const radius = (i === 0 ? 11.5 : 9) + 21;
            const dsq = delta.lengthSq();
            if (dsq >= radius * radius) continue;
            const len = Math.sqrt(dsq);
            const pen = Math.min(10, (radius - len) * 0.8) * freeL[i];
            dir.set(
              normalOrder ? -0.75 : delta.x / Math.max(len, 1) * 0.3,
              Math.max(0.55, delta.y / Math.max(len, 1)),
              Math.max(0.15, delta.z / Math.max(len, 1))
            ).normalize();
            offL[i].x += -dir.x * pen;
            offL[i].y += dir.y * pen;
            offL[i].z += dir.z * pen;
            changed = true;
          }
        }
      }
      if (freeR[i] > 1e-3) {
        for (let s = 2; s <= 6; s++) {
          const u = s >> 1;
          b.copy(rightJoints[i][u]);
          if (s % 2) b.lerp(rightJoints[i][u + 1], 0.5);
          for (const palm of palmL) {
            delta.subVectors(b, palm);
            const radius = (i === 0 ? 11.5 : 9) + 21;
            const dsq = delta.lengthSq();
            if (dsq >= radius * radius) continue;
            const len = Math.sqrt(dsq);
            const pen = Math.min(10, (radius - len) * 0.8) * freeR[i];
            dir.set(
              normalOrder ? 0.75 : delta.x / Math.max(len, 1) * 0.3,
              Math.max(0.55, delta.y / Math.max(len, 1)),
              Math.max(0.15, delta.z / Math.max(len, 1))
            ).normalize();
            offR[i].x += dir.x * pen;
            offR[i].y += dir.y * pen;
            offR[i].z += dir.z * pen;
            changed = true;
          }
        }
      }
    }
    if (!changed) return;
    for (let i = 0; i < 5; i++) {
      for (const [tip, o] of [
        [leftTips[i], offL[i]],
        [rightTips[i], offR[i]]
      ]) {
        if (o.lengthSq() < 1e-4) continue;
        const p = tip.pos;
        const ground = mix(digits[i].radius + 1, 21.8, ease((-p.z - 41) / 17));
        if (o.y < 0) o.y = Math.max(o.y, Math.min(0, ground - p.y));
        if (o.z < 0 && p.y < ground + 2) o.z *= ease((p.z + 57) / 16);
        p.add(o);
      }
    }
  }
}
function intentPair(t, leftPart, leftWrist, rightPart, rightWrist) {
  const build = (part, wrist) => {
    const q = rotation(wrist);
    const side = part.side;
    const origin = wrist.position.clone();
    const tips = digits.map((_, i) => goal(t, part, i, wrist, q));
    const roots = digits.map((d) => d.joints[0].clone().applyQuaternion(q));
    const joints = digits.map((d) => d.joints.map(() => new Vector3()));
    reach(origin, roots, tips, t);
    const shift = origin.clone().sub(wrist.position);
    for (let i = 0; i < 5; ++i) {
      const tip = tips[i];
      if (tip.touch) continue;
      tip.pos.addScaledVector(shift, 1 - tip.pin);
      const start = roots[i].clone().add(origin);
      const lateral = [-34, -6, 0.7, 4, 10][i];
      const freeX = start.x + lateral + wrist.yaw * fingerZ[i] * 0.35;
      tip.pos.x = mix(tip.pos.x, freeX, (1 - tip.pin) ** 1.1);
    }
    openHand(tips);
    for (let i = 0; i < 5; ++i) {
      const tip = tips[i];
      if (tip.touch) continue;
      const start = roots[i].clone().add(origin);
      const high = ease((-tip.pos.z - 43) / 17);
      const ceiling = Math.max(23, start.y - (i === 0 ? 6 : 16));
      tip.pos.y = Math.min(tip.pos.y, ceiling);
      const floor = mix(digits[i].radius + 2, 22, high);
      tip.pos.y = Math.max(tip.pos.y, mix(tip.pos.y, floor, ease((1 - tip.pin) * 5)));
      const l2 = digits[i].reach * (i === 0 ? 0.925 : [0, 0.942, 0.957, 0.945, 0.933][i]);
      const x = tip.pos.x - start.x, y = tip.pos.y - start.y;
      const forward = Math.sqrt(Math.max(l2 * l2 - x * x - y * y, 0.07 * l2 * l2));
      const relax = 1 - tip.pin;
      tip.pos.z = mix(tip.pos.z, start.z - forward, ease(relax));
      const clearance = 23.85 + 2.25 * Math.sin(t * 2.2 + side + i * 0.93) + 0.52 * wrist.leap;
      if (tip.pos.z < -48)
        tip.pos.y = Math.max(
          tip.pos.y,
          mix(tip.pos.y, clearance, ease((-tip.pos.z - 48) / 10) * ease((1 - tip.pin) * 5))
        );
    }
    openHand(tips);
    for (let i = 0; i < 5; i++) joints[i][0].copy(origin).add(roots[i]);
    avoid(tips, joints);
    return { origin, tips, joints };
  };
  const l = build(leftPart, leftWrist);
  const r = build(rightPart, rightWrist);
  avoidHands(l.origin, l.tips, l.joints, r.origin, r.tips, r.joints);
  return [
    { origin: l.origin, pads: l.tips.map((p) => p.pos) },
    { origin: r.origin, pads: r.tips.map((p) => p.pos) }
  ];
}
// A fixed sampling grid makes a seek, a slow replay and an export agree.
// Filter the proposed positions before solving the joints. Never average
// a bone matrix or a key contact with a neighbouring frame.
class Gesture {
  cache = new Map();
  evaluate;
  constructor(evaluate) {
    this.evaluate = evaluate;
  }
  sample(i) {
    let pose = this.cache.get(i);
    if (!pose) {
      pose = this.evaluate(i / 50);
      if (this.cache.size >= 96) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(i, pose);
    }
    return pose;
  }
  at(t, velocity) {
    const center = t * 50;
    const width = velocity < 0 ? 1.44 - 1.21 * velocity : 1.44 - .56 * velocity;
    const first = Math.floor(center) - 5;
    const result = [0, 1].map(() => ({
      origin: new Vector3(),
      pads: digits.map(() => new Vector3())
    }));
    let total = 0;
    for (let i = first; i < first + 12; i++) {
      const pose = this.sample(i);
      const weight = Math.exp(-(((i - center) / width) ** 2));
      total += weight;
      for (let k = 0; k < 2; k++) {
        const sample = pose[k];
        const out = result[k];
        out.origin.addScaledVector(sample.origin, weight);
        for (let f = 0; f < 5; f++) out.pads[f].addScaledVector(sample.pads[f], weight);
      }
    }
    for (const out of result) {
      out.origin.divideScalar(total);
      for (const p of out.pads) p.divideScalar(total);
    }
    return result;
  }
}
// A short accented stroke comes after the long phrase filters, which
// would otherwise blunt the attack. Share one impulse across a chord.
function keystroke(part,t){
  let lift=0,drive=0,rebound=0;
  const notes=part.all;
  for(let i=after(notes,t-.28);i<notes.length&&notes[i].time<t+.26;i++){
    const n=notes[i],a=n.attack;
    if(!a)continue;
    const dt=t-n.onset;
    lift+=(1-lift)*a*pulse(dt,-.102,dt<-.102?.062:.046);
    drive+=(1-drive)*a*pulse(dt,.011,dt<.011?.040:.069);
    rebound+=(1-rebound)*a*pulse(dt,.123,.064);
  }
  return 28*lift*(1-drive)-19*drive+11*rebound*(1-drive);
}
export class HandPose {
  bones = Array.from({ length: 17 }, () => new Matrix4());
  pads = Array.from({ length: 5 }, () => new Vector3());
  handJoints = digits.map((d) => d.joints.map(() => new Vector3()));
  origin = new Vector3();
  elbow = new Vector3();
  tips = [];
  rot = new Quaternion();
  armRotation = new Quaternion();
  prepare(t, part, wrist, path, gesture) {
    this.posture=path.posture;
    const q = rotation(wrist, this.rot);
    const origin = this.origin.copy(path.origin);
    const stroke=keystroke(part,t);
    // Leave room for the heel of the palm even in a rapid octave run.
    origin.y+=Math.max(stroke,Math.min(0,31-origin.y));
    const flight={start:-Infinity,end:Infinity};
    const tips = this.tips = digits.map((_, i) => goal(t, part, i, wrist, q, flight));
    const roots = digits.map((d) => d.joints[0].clone().applyQuaternion(q));
    for (let i = 0; i < 5; i++) {
      const tip = tips[i];
      const n=tip.event;
      // A striking finger comes down onto the cap before it follows key
      // rotation. Fingers holding a different voice stay planted throughout.
      if(n?.attack&&!tip.touch&&t<n.down){
        const lead=n.down-t;
        tip.pos.y+=19*n.attack*tip.pin*pulse(lead,.067,.053)*smoother(lead/.056);
      }
      if (tip.pin === 1) continue;
      const free = smoother((1 - tip.pin) * 3.75);
      const p = tip.pos.lerp(path.pads[i], free);
      p.y+=free*stroke*.72;
      if (tip.event && !tip.event.dark && i > 0) {
        // Lift clear of the raised keys before moving deeper into the action.
        const edge = Math.min(0, p.z - tip.event.touchZ);
        p.z -= edge * 0.48 * (1 - ease((p.y - 8) / 19)) * ease(tip.pin * 2.2);
      }
      const black = ease((-p.z - 42) / 14);
      const floor = mix(digits[i].radius + 1, 21.9, black);
      p.y = Math.max(p.y, mix(p.y, floor, free));
    }
    openHand(tips);
    reach(origin, roots, tips, t);
    // Bridge the two loaded grips only when every voice has released.
    // Use actual contact times (including groove), and carry free pads
    // together so opposing reach constraints cannot stall the wrist.
    const {start,end}=flight;
    if(gesture&&start<t&&t<end&&end-start<.32){
      const side=part.side===1?1:0;
      const a=gesture.sample(Math.floor(start*50))[side],b=gesture.sample(Math.ceil(end*50))[side];
      const dt=end-start,u=(t-start)/dt;
      const weight=ease((Math.abs(b.origin.x-a.origin.x)-55)/80)*ease((.32-dt)/.09);
      const edge=Math.min(.024,dt*.3);
      const blend=weight*ease((t-start)/edge)*ease((end-t)/edge);
      const travel=ease(u);
      origin.x=mix(origin.x,mix(a.origin.x,b.origin.x,travel),blend);
      origin.z=mix(origin.z,mix(a.origin.z,b.origin.z,travel),blend);
      for(let i=0;i<5;i++){
        const tip=tips[i];
        tip.pos.x=mix(tip.pos.x,mix(a.pads[i].x,b.pads[i].x,travel),blend);
        tip.pin*=1-.5*weight*Math.sin(u*Math.PI)**2;
      }
    }
    for (let i = 0; i < 5; i++) this.handJoints[i][0].copy(origin).add(roots[i]);
    avoid(tips, this.handJoints);
  }
  finalize(t, part, lean, rest) {
    const q = this.rot;
    const side = part.side;
    const origin = this.origin;
    const tips = this.tips;
    boneMatrix(this.bones[0], zero, origin, q);
    for (let i = 0; i < digits.length; i++) {
      const d = digits[i];
      const points = this.handJoints[i];
      const tip = tips[i];
      const weight = tip.event ? ease((tip.pin - 0.73) / 0.27) : 0;
      const goalY = tip.pos.y;
      if(weight>0){
        const event=tip.event;
        const travel=depression(event,t);
        const pressure=event.attack*(.28+1.05*pulse(t,event.onset+.012,.069));
        // Retarget from the actual moving key plane. The WebGL and Kaldron
        // hands each have their own pad geometry above this contact.
        tip.seat=[goalY-d.radius-travel*(.18+pressure),Math.tan(KEY_TRAVEL*travel),weight];
      }
      const count = weight > 0 ? 3 : 1;
      for (let pass = 0; pass < count; pass++) {
        trace(i, tip, points);
        finalRot.copy(q);
        for (let j = 0; j < 3; j++) {
          finalPath.subVectors(points[j + 1], points[j]).normalize();
          finalLocal.copy(d.dirs[j]).applyQuaternion(finalRot);
          finalRot.premultiply(finalStep.setFromUnitVectors(finalLocal, finalPath)).normalize();
          boneMatrix(this.bones[1 + i * 3 + j], d.joints[j], points[j], finalRot);
        }
        if (pass < count - 1) {
          const height = support(i, this.bones[i * 3 + 3], tip.event, t);
          tip.pos.y = goalY + (height - d.radius - 0.074) * weight;
        }
      }
      this.pads[i].copy(points[3]);
    }
    // Overlap vertical lap descent smoothly with horizontal pull-back once clear of key fronts.
    if (rest > 0.38) {
      const amount = (origin.y + 86) * smoother((rest - 0.38) / 0.62);
      origin.y -= amount;
      for (const points of this.handJoints) for (const p of points) p.y -= amount;
      for (const p of this.pads) p.y -= amount;
      for (const tip of tips) tip.pos.y -= amount;
      for (let i = 0; i < 16; i++) this.bones[i].elements[13] -= amount;
    }
    const shoulderX = lean * side + 177;
    const elbowX = shoulderX + limit((origin.x - shoulderX) * 0.56 + 36, -112, 258);
    const elbowY = 33 + (origin.y - 53) * 0.37 + 4.1 * Math.sin(t * 1.52 + side);
    this.elbow.set(
      elbowX,
      elbowY,
      origin.z + Math.sqrt(Math.max(8600, 266 ** 2 - (origin.x - elbowX) ** 2 - (origin.y - elbowY) ** 2))
    );
    finalArmDir.subVectors(this.elbow, origin).normalize();
    this.armRotation.setFromUnitVectors(armAxis, finalArmDir);
    boneMatrix(this.bones[16], zero, origin, this.armRotation);
  }
  solve(t, part, wrist, path, lean, rest) {
    this.prepare(t, part, wrist, path);
    this.finalize(t, part, lean, rest);
  }
}
function withdraw(hand, rest) {
  if (rest <= 0) return;
  const p = hand.position;
  const s = smoother(rest);
  p.x = mix(p.x, 133, s);
  p.z = mix(p.z, 355, smoother(limit(rest * 1.22)));
  p.y = mix(p.y, 58, s) + 14 * Math.sin(rest * Math.PI);
  hand.pitch = mix(hand.pitch, -0.086, s);
  hand.yaw = mix(hand.yaw, 0.153, s);
  hand.roll = mix(hand.roll, -0.132, s);
  hand.leap *= 1 - s;
}
export class Performer {
  velocity = 0;
  position = .5;
  seed = 0;
  left = new HandPose();
  right = new HandPose();
  parts;
  paths;
  gesture;
  sway = new Map();
  previews = new Map();
  lean = 0;
  /** `onKeys` starts the hands at the first notes, for a new score while the hands play. */
  constructor(notes, onKeys = false) {
    if(notes)finish(this.plan(notes,onKeys));
  }
  *plan(notes,onKeys){
    this.notes=notes;
    this.parts = [new Part(),new Part()];
    yield* this.parts[0].plan(notes,"left",onKeys);
    yield* this.parts[1].plan(notes,"right",onKeys);
    for (const part of this.parts) {
      yield* settle(part);
      yield* landings(part);
      yield* part.calibrate((t) => steer(part, t).position);
    }
    this.paths = this.parts.map((p) => new Path(p));
    this.gesture = new Gesture((t) => {
      const { l, r } = this.guides(t);
      return intentPair(t, this.parts[0], l, this.parts[1], r);
    });
  }
  articulate(t,velocities,offsets,groove=0,position=.5,seed=0){
    if(!velocities)return;
    if(this.velocities!==velocities||this.offsets!==offsets||this.groove!==groove||this.seed!==seed||this.position!==position){
      this.seed=seed;this.position=position;
      this.velocities=velocities;this.offsets=offsets;this.groove=groove;
      this.previews.clear();
      this.gesture.cache.clear();
      for(const path of this.paths)path.knots.clear();
    }
    // Include support for both the current gesture and its preview.
    const notes=this.notes;
    for(let i=after(notes,t-.78);i<notes.length&&notes[i].time<t+.86;i++){
      const n=notes[i];
      strikeTime(n,velocities[n.id]??n.velocity,groove?groove*offsets[n.id]:0);
      placeStroke(n,seed,position,t);
    }
  }
  guides(t, velocity = 0) {
    const [a, b] = this.parts;
    const l = this.paths[0].at(t,velocity), r = this.paths[1].at(t,velocity);
    const toLap = [a.rest(t), b.rest(t)];
    withdraw(l, toLap[0]);
    withdraw(r, toLap[1]);
    // Keep both hands clear whenever both are above the lap (including during approach/withdrawal).
    const onKeys = (1 - ease((toLap[0] - 0.45) / 0.35)) * (1 - ease((toLap[1] - 0.45) / 0.35));
    const zNear = 1 - ease((Math.abs(l.position.z - r.position.z) - 85) / 95);
    const distance = l.position.x + r.position.x;
    if (onKeys > 1e-3 && zNear > 1e-3 && distance < 138) {
      const lEng = (1 - l.idle) * (1 - toLap[0]);
      const rEng = (1 - r.idle) * (1 - toLap[1]);
      // Weight lateral yielding toward whichever hand is less engaged on the keys.
      const lShare = 0.5 + 0.32 * Math.tanh((rEng - lEng) * 2.5);
      const rShare = 1 - lShare;
      const push = limit((138 - distance) * onKeys * zNear, 0, 72);
      l.position.x += push * lShare;
      r.position.x += push * rShare;
      l.yaw -= push * lShare * 24e-4;
      r.yaw -= push * rShare * 24e-4;
      // When hands still overlap or cross closely, arch the less-engaged hand smoothly over
      // the active hand's actual height (with a slight pull-back if unengaged) so thumbs and palms never clip.
      const crossDepth = ease((118 - distance) / 68) * onKeys * zNear;
      if (crossDepth > 1e-3) {
        const bias = rEng - lEng + 0.18 + limit((l.position.y - r.position.y) * 0.012, -0.12, 0.12);
        const lOver = 0.5 + 0.5 * Math.tanh(bias * 4.5);
        const rOver = 1 - lOver;
        const needL = Math.max(0, r.position.y + 44 - l.position.y) * crossDepth;
        const needR = Math.max(0, l.position.y + 44 - r.position.y) * crossDepth;
        l.position.y += needL * lOver;
        r.position.y += needR * rOver;
        l.position.z += crossDepth * 26 * lOver * (1 - lEng);
        r.position.z += crossDepth * 26 * rOver * (1 - rEng);
      }
    }
    return { l, r, toLap };
  }
  pathsAt(t,velocity,l,r){
    const path = this.gesture.at(t,velocity);
    // Follow a register change with the whole free hand. Keep the cached
    // collision solve and let prepare() pin the loaded pads independently.
    for (const [i,wrist] of [l,r].entries()) {
      const hand = path[i];
      const travel = wrist.position.x - hand.origin.x;
      const catchUp = ease((Math.abs(travel)-3)/27);
      const dx = travel * Math.min(1,(.34 + .33 * catchUp) * (1 + velocity));
      const pose=hand.posture=posture(this.parts[i],t,this.seed,this.position);
      wrist.yaw+=pose.yaw;wrist.roll+=pose.roll;wrist.pitch+=pose.pitch;
      hand.origin.x+=dx+pose.lateral;
      hand.origin.z+=pose.depth;
      hand.origin.y=Math.max(23,hand.origin.y+pose.rise);
      for(let d=0;d<5;d++){
        const pad=hand.pads[d],variation=pose.fingers[d];
        pad.x+=dx+pose.lateral*.5+variation*(d-2)*2.3;
        pad.z+=pose.depth*.53+variation*9;
        pad.y+=variation*11;
      }
    }
    return path;
  }
  // Solve the shape of the whole hand on the next attack before beginning
  // the transfer. Previewing never changes the pose being displayed.
  preview(i,index,time){
    const part=this.parts[i],cs=part.clusters,c=cs[index];
    const cached=this.previews.get(c);
    if(cached&&cached.velocity===this.velocity&&cached.time===time)return cached;
    const {l,r}=this.guides(time,this.velocity);
    const path=this.pathsAt(time,this.velocity,l,r);
    const h=new HandPose();
    h.prepare(time,part,i?r:l,path[i],this.gesture);
    h.finalize(time,part,0,0);
    // Bias the knuckles into the next register while the fingertips are
    // still playing. The native fit keeps every loaded pad on its cap.
    const toward=other=>{
      if(!other)return 0;
      const x=group=>group.notes.reduce((sum,n)=>sum+n.x,0)/group.notes.length;
      const distance=(x(other)-x(c))*part.side;
      return limit(distance*.36,-38,38)*ease((Math.abs(distance)-65)/65)*
        ease((.115-Math.abs(other.time-c.time))/.062);
    };
    const lead=(toward(cs[index+1])+.64*toward(cs[index-1]))*(c.notes.length>=3?.25:1);
    const result={time,lead,origin:h.origin.toArray(),velocity:this.velocity,
      roots:[1,2,4].map(j=>h.handJoints[j][0].toArray()),
      pads:h.pads.map(p=>p.toArray()),pins:h.tips.map(p=>p.touch?1:0),
      seats:h.tips.map(p=>p.touch?p.seat:null)};
    if(this.previews.size>=24)this.previews.delete(this.previews.keys().next().value);
    this.previews.set(c,result);
    return result;
  }
  transfer(i,t){
    const cs=this.parts[i].clusters;
    const bounds=c=>{
      let first=Infinity,last=-Infinity,start=Infinity,end=-Infinity;
      for(const n of c.notes){
        first=Math.min(first,n.onset);last=Math.max(last,n.onset);
        start=Math.min(start,n.down);end=Math.max(end,n.leave);
      }
      return {first,last,start,end};
    };
    let k=after(cs,t);
    while(k&&bounds(cs[k-1]).first>t)k--;
    while(k<cs.length&&bounds(cs[k]).first<=t)k++;
    const a=cs[k-1],b=cs[k];
    if(!a&&!b)return null;
    const left=a&&bounds(a),right=b&&bounds(b);
    // Give each grip the same influence on approach and departure. A
    // wide chord takes longer to prepare than an individual finger.
    const link=a&&b?ease((.365-(b.time-a.time))/.105):0;
    const influence=(c,j,distance)=>{
      if(!c||distance>.4)return 0;
      const gap=Math.min((cs[j+1]?.time??Infinity)-c.time,c.time-(cs[j-1]?.time??-Infinity));
      const wide=c.notes.length>1&&c.notes.at(-1).pitch-c.notes[0].pitch>=7;
      const active=wide?1:ease((.118-gap)/.045);
      return active*mix(ease((.15-distance)/.13),1,link);
    };
    const wa=influence(a,k-1,left&&t-left.last),wb=influence(b,k,right&&right.first-t);
    if(!wa&&!wb)return null;
    const from=wa?this.preview(i,k-1,left.last):null,to=wb?this.preview(i,k,right.last):null;
    let u=left?0:1,duration=0;
    if(left&&right){
      const span=right.first-left.last;
      const fast=ease((.053-span)/.022);
      // The wrist leads the tips. Start easing it across the last few
      // milliseconds of contact and roll into the next key's descent.
      const start=mix(left.end,left.last,fast*.87),end=mix(right.start,right.first,fast*.73);
      duration=end-start;
      // On a short flight keep most of the travel at uniform speed.
      // Parabolic entry and exit meet the central segment tangentially.
      const phase=limit((t-start)/Math.max(.001,duration));
      const edge=mix(.18,.29,ease((duration-.025)/.08));
      const ramp=x=>x<edge?.5*x*x/edge:x-.5*edge;
      const flight=phase<.5?ramp(phase)/(1-edge):1-ramp(1-phase)/(1-edge);
      const swing=ease((t-left.last)/Math.max(.001,span));
      // A short gap between two long contacts must not squeeze a whole
      // change of fingering into the last few milliseconds. Carry the
      // wrist through the playing fingers over the full inter-onset span.
      const room=ease((duration/Math.max(.001,span)-.28)/.4);
      u=mix(swing,flight,room*ease((duration-.009)/.014));
    }
    const weight=mix(wa,wb,u);
    if(weight<.0001)return null;
    return {from,to,u:wb*u/weight,weight,duration,span:left&&right?right.first-left.last:0};
  }
  at(t, velocity = 0) {
    this.time=t;
    this.velocity = velocity = limit(velocity, -1, 1);
    const [a, b] = this.parts;
    const { l, r, toLap } = this.guides(t,velocity);
    const path=this.pathsAt(t,velocity,l,r);
    // Average the phrase so that short wrist movements leave the shoulders stable.
    let body = 0, weight = 0;
    const phase = t * 6 + 0.56;
    for (let k = Math.floor(phase) - 5; k <= Math.floor(phase) + 6; k++) {
      let position = this.sway.get(k);
      if (position === void 0) {
        if (this.sway.size >= 50) this.sway.delete(this.sway.keys().next().value);
        const x = (part) => mix(part.phrase(k / 6).position.x, 133, part.rest(k / 6));
        const left=-x(a),right=x(b);
        // A hand reaching across the centre of the keyboard pulls its
        // shoulder further forward than an ordinary register change.
        const reach=v=>Math.max(0,v+34)*ease((v+34)/120);
        const cross=reach(left)-reach(-right);
        position=limit((left+right)*.29+cross*.32,-171,171);
        this.sway.set(k, position);
      }
      const w = Math.exp(-(((k - phase) / 2.07) ** 2));
      body += position * w;
      weight += w;
    }
    this.lean = body / weight + 5 * Math.sin(t * 1.43);
    this.left.prepare(t, a, l, path[0],this.gesture);
    this.right.prepare(t, b, r, path[1],this.gesture);
    avoidHands(
      this.left.origin,
      this.left.tips,
      this.left.handJoints,
      this.right.origin,
      this.right.tips,
      this.right.handJoints
    );
    this.left.finalize(t, a, this.lean, toLap[0]);
    this.right.finalize(t, b, this.lean, toLap[1]);
  }
}
