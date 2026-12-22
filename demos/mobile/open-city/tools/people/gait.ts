/*
 * Walks and runs made up from numbers: the feet are planted first, where the body passes over them, and the legs reach
 * them, so nothing slides. What the demo has without a capture, and what the tools are tried with.
 */
import { Joint, JOINTS } from "../../src/animation/skeleton.ts";
import { add, chain, heading, lerp, multiply, rotate, rx, ry, rz } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { reach } from "./ik.ts";
import { FPS } from "./take.ts";
import type { Pose, Take } from "./take.ts";

/* What the body is asked at a time: meters and radians per second; aside: to its left */
export interface Going { speed: number; turn?: number; aside?: number }

export interface Manner {
    /* 1: the arms swing as they do; 0: they hang */
    arms?: number;
    /* Meters between the feet, how much the hips sway, how upright (degrees forward) */
    width?: number; sway?: number; stoop?: number;
    crouch?: number;
}

const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/* 0 a walk, 1 a run */
const running = (v: number): number => smooth(2.0, 2.6, v);
const sprinting = (v: number): number => smooth(4.4, 6.4, v);
/* Strides (two steps) a second; the part of a stride a foot is on the ground */
const cadence = (v: number): number => v < 0.05 ? 0 : mix(0.52 + 0.33 * v, 1.16 + 0.10 * v, running(v));
const duty = (v: number): number => mix(0.68 - 0.045 * v, 0.44 - 0.032 * v, running(v));

interface Plant { start: number; end: number; at: V3; turn: number; speed: number }
const FINE = 4;                      /* steps of the path in a frame */
const ANKLE = 0.082, HEEL: V3 = [0, -ANKLE, -0.045], BALL: V3 = [0, -ANKLE + 0.012, 0.13];

export function gait(name: string, seconds: number, going: (t: number) => Going, manner: Manner = {}): Take {
    const n = Math.ceil(seconds * FPS), total = (n + FPS * 2) * FINE, dt = 1 / FPS / FINE;
    const X = new Float64Array(total), Z = new Float64Array(total), Y = new Float64Array(total), V = new Float64Array(total), P = new Float64Array(total);
    for (let i = 1; i < total; i++) {
        const { speed, turn = 0, aside = 0 } = going(i * dt), y = Y[i - 1], v = Math.hypot(speed, aside);
        Y[i] = y + turn * dt; V[i] = v;
        X[i] = X[i - 1] + (Math.sin(y) * speed + Math.cos(y) * aside) * dt; Z[i] = Z[i - 1] + (Math.cos(y) * speed - Math.sin(y) * aside) * dt;
        P[i] = P[i - 1] + cadence(v) * dt;
    }
    V[0] = V[1];
    const root = (i: number): number => Math.min(total - 1, Math.max(0, Math.round(i)));
    /* The step where the phase passes a number */
    const when = (phase: number): number => { let i = 0; while (i < total - 1 && P[i] < phase) i++; return i; };
    const plants = [0, 1].map((foot): Plant[] => {
        const list: Plant[] = [], side = foot ? -1 : 1;
        const plant = (start: number, end: number): Plant => {
            const m = root((start + end) / 2), w = (manner.width ?? mix(0.085, 0.045, running(V[m]))) * side, y = Y[m];
            return { start, end, at: [X[m] + Math.cos(y) * w, 0, Z[m] - Math.sin(y) * w], turn: y + side * mix(0.12, 0.05, running(V[m])), speed: V[m] };
        };
        for (let k = -1; ; k++) {
            const phase = k + foot * 0.5, s = when(phase);
            if (phase > P[total - 1]) break;
            const d = duty(V[s]), e = when(phase + d);
            list.push(plant(k < 0 ? 0 : s, e));
        }
        if (!list.length) list.push(plant(0, total - 1));
        /* The last one lasts: who stops stays on both feet */
        const last = list[list.length - 1], m = total - 1;
        if (cadence(V[m]) == 0) {
            const w = (manner.width ?? 0.085) * side, y = Y[m], ahead = foot ? 0.045 : -0.045, home: V3 = [X[m] + Math.cos(y) * w + Math.sin(y) * ahead, 0, Z[m] - Math.sin(y) * w + Math.cos(y) * ahead];
            /* The one that is far from under the body takes a last step */
            if (Math.hypot(home[0] - last.at[0], home[2] - last.at[2]) > 0.16) {
                last.end = Math.min(last.end, total - FPS * FINE);
                list.push({ start: last.end + Math.round(0.42 * FPS * FINE), end: total, at: home, turn: y + side * 0.14, speed: 0.45 });
            } else last.end = total;
        }
        return list;
    });

    const poses: Pose[] = [];
    for (let f = 0; f < n; f++) {
        const i = f * FINE, v = V[i], r = running(v), sp = sprinting(v), y = Y[i], go = smooth(0.05, 0.9, v), phase = P[i] * Math.PI * 2, t = f / FPS;
        const facing = heading(y), left = [rotate(facing, [1, 0, 0])][0], ahead = rotate(facing, [0, 0, 1]);
        const wave = Math.cos(phase - 0.5), twice = Math.cos(phase * 2);
        /* The hips: over the foot that carries, lowest between two steps in a walk and in the middle of one in a run */
        const sway = (manner.sway ?? 1) * mix(0.02, 0.008, r) * go * Math.sin(phase + 0.6), bob = go * mix(-0.017 * Math.cos(phase * 2 - 0.3), 0.034 * Math.cos(phase * 2 - 1.5), r);
        const slow = (1 - go) * Math.sin(t * 0.9) * 0.012, breath = Math.sin(t * 1.55);
        const height = 0.915 - 0.012 * go - 0.045 * r - 0.03 * sp + bob - (manner.crouch ?? 0);
        const hips = add(add([X[i], height, Z[i]], [left[0] * (sway + slow), 0, left[2] * (sway + slow)]), [ahead[0] * -0.01, 0, ahead[2] * -0.01]);
        const lean = (manner.stoop ?? 0) + mix(2.5, 9, r) * go + 7 * sp, yaw = go * mix(5, 9, r) * wave, tilt = go * mix(3.2, 4, r) * Math.sin(phase + 0.35);
        const joints: Quat[] = Array.from({ length: JOINTS }, (): Quat => [0, 0, 0, 1]);
        joints[Joint.Hips] = chain(facing, ry(-yaw), rz(-tilt), rx(lean * 0.45 + 2));
        const counter = go * mix(9, 17, r) * wave;
        joints[Joint.Spine] = chain(ry(counter * 0.3), rz(tilt * 0.55), rx(lean * 0.2 - 3));
        joints[Joint.Spine1] = chain(ry(counter * 0.35), rz(tilt * 0.4), rx(lean * 0.2 + 0.6 * breath));
        joints[Joint.Chest] = chain(ry(counter * 0.35), rz(tilt * 0.25), rx(lean * 0.15 + 2 - 0.9 * breath));
        joints[Joint.Neck] = chain(ry(-counter * 0.2), rx(3 - lean * 0.35));
        joints[Joint.Head] = chain(ry(-counter * 0.2), rx(-3 - lean * 0.45 + go * twice * 1.2));
        /* The arms: against the legs, the elbows close in a run */
        for (const side of [1, -1]) {
            const [c, a, e, h] = side > 0 ? [Joint.ClavicleL, Joint.ArmL, Joint.ForearmL, Joint.HandL] : [Joint.ClavicleR, Joint.ArmR, Joint.ForearmR, Joint.HandR];
            const swing = Math.cos(phase - 0.35) * side, amount = (manner.arms ?? 1) * go * (mix(19, 34, r) + 16 * sp);
            const forward = swing * amount + mix(1, -14, r) * go - (1 - go) * 2, bend = 14 + go * mix(12 - 9 * swing, 74 - 14 * swing, r);
            joints[c] = chain(rz(side * (-3 + 0.6 * breath)), ry(side * (3 - 2 * swing * go)));
            joints[a] = chain(rx(forward), rz(-side * (79 - 5 * r - (manner.crouch ? 6 : 0))), rx(4 + 14 * r));
            joints[e] = chain(ry(-side * bend), rx(16 + 14 * r));
            joints[h] = chain(rx(8), rz(-side * 6));
        }
        const pose: Pose = { hips, joints };
        [0, 1].forEach((foot) => {
            const { ankle, turned } = footAt(plants[foot], i, r, sp), [a, b, c, toe] = foot ? [Joint.ThighR, Joint.CalfR, Joint.FootR, Joint.ToeR] : [Joint.ThighL, Joint.CalfL, Joint.FootL, Joint.ToeL];
            reach(pose, a, b, c, ankle, add(ahead, [left[0] * (foot ? -0.09 : 0.09), 0, left[2] * (foot ? -0.09 : 0.09)]), turned.foot);
            pose.joints[toe] = turned.toe;
        });
        poses.push(pose);
    }
    return { name, poses };
}

/* Where the ankle is, and how the foot is turned: on its heel, flat, on its ball, then in the air to the next place */
function footAt(plants: readonly Plant[], i: number, run: number, sprint: number): { ankle: V3; turned: { foot: Quat; toe: Quat } } {
    let k = 0;
    while (k + 1 < plants.length && plants[k + 1].start <= i) k++;
    const p = plants[k], next = plants[k + 1], going = smooth(0.1, 0.9, p.speed);
    const strike = -mix(17, 2, run) * going, push = mix(50, 58, run) * going;
    const onGround = (plant: Plant, u: number): { ankle: V3; pitch: number; toe: number } => {
        const heelUp = push * smooth(mix(0.52, 0.42, run), 1.04, u) ** 1.25, pitch = strike * (1 - smooth(0, 0.16, u)) + heelUp, q = multiply(heading(plant.turn), rx(pitch));
        const pivot = pitch < 0 ? HEEL : BALL, still = add(plant.at, rotate(heading(plant.turn), pivot));
        const ankle = add(add([still[0], still[1] + ANKLE, still[2]], rotate(q, [-pivot[0], -pivot[1], -pivot[2]])), [0, 0, 0]);
        return { ankle, pitch, toe: -heelUp * 0.62 };
    };
    if (i <= p.end || !next) {
        const { ankle, pitch, toe } = onGround(p, Math.min(1, (i - p.start) / Math.max(1, p.end - p.start)));
        return { ankle, turned: { foot: multiply(heading(p.turn), rx(pitch)), toe: rx(toe) } };
    }
    const s = (i - p.end) / Math.max(1, next.start - p.end), from = onGround(p, 1), to = onGround(next, 0), e = mix(s, smooth(0, 1, s), 0.62);
    const high = (mix(0.045, 0.20, run) + 0.16 * sprint) * Math.max(0.35, going), arch = Math.sin(Math.PI * Math.pow(s, mix(0.8, 0.72, run))) ** 1.3;
    const ankle = lerp(from.ankle, to.ankle, e);
    ankle[1] += high * arch;
    const pitch = mix(from.pitch, to.pitch, smooth(0, mix(0.72, 0.9, run), s)) + run * 24 * Math.sin(Math.PI * Math.min(1, s * 1.5)) * (s < 0.67 ? 1 : 0);
    const turn = p.turn + (next.turn - p.turn) * e;
    return { ankle, turned: { foot: multiply(heading(turn), rx(pitch)), toe: rx(from.toe * (1 - smooth(0, 0.3, s)) - 6 * going) } };
}
