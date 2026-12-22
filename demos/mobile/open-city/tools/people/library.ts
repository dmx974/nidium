/*
 * From takes to the file of the clips (src/animation/library.ts says what is in it).
 */
import { FEATURES, FEATURE_RANGE, FEATURE_WORDS, FRAME_WORDS, packLibrary } from "../../src/animation/library.ts";
import type { Clip, Manner, More } from "../../src/animation/library.ts";
import { JOINTS, Joint } from "../../src/animation/skeleton.ts";
import { heading, headingOf, inverse, multiply, normalize, rotate, sub } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";
import { FPS, place } from "./take.ts";
import type { Placed, Take } from "./take.ts";

/* Frames ahead the path is looked at */
const AHEAD = [10, 20, 30] as const;
/* What counts in a choice: the feet, their speed, the hips, the path, where it looks */
const WEIGHTS = [...Array(6).fill(0.75), ...Array(6).fill(1), ...Array(3).fill(1), ...Array(6).fill(1.1), ...Array(6).fill(1.4), 0] as const;
/* A foot that is lower and slower than this stands on the ground */
const LOW = 0.045, SLOW = 0.55;

interface Rooted { x: number[]; z: number[]; yaw: number[]; placed: Placed[] }

const between = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/* The root: under the hips and turned as them, without what each step does to both */
function rootOf(take: Take, window: number): Rooted {
    const placed = take.poses.map(place), n = placed.length, x: number[] = [], z: number[] = [], yaw: number[] = [];
    const raw: number[] = [];
    placed.forEach((p, i) => { const y = headingOf(p.rotations[Joint.Hips]) * 0.6 + 0.4 * headingOf(p.rotations[Joint.Chest]); raw.push(i ? raw[i - 1] + between(raw[i - 1], Math.abs(between(headingOf(p.rotations[Joint.Hips]), headingOf(p.rotations[Joint.Chest]))) > 2 ? headingOf(p.rotations[Joint.Hips]) : y) : y); });
    for (let i = 0; i < n; i++) {
        let sx = 0, sz = 0, sy = 0, sum = 0;
        for (let k = -window; k <= window; k++) {
            const j = Math.min(n - 1, Math.max(0, i + k)), w = Math.exp(-4 * (k / (window + 1)) ** 2);
            sx += placed[j].positions[0][0] * w; sz += placed[j].positions[0][2] * w; sy += raw[j] * w; sum += w;
        }
        x.push(sx / sum); z.push(sz / sum); yaw.push(sy / sum);
    }
    return { x, z, yaw, placed };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const s16 = (v: number, range: number): number => Math.round(clamp(v / range, -1, 1) * 32767) & 0xffff;

function packQuat(q: Quat): [number, number, number] {
    let k = 0;
    for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[k])) k = i;
    const s = q[k] < 0 ? -1 : 1, rest = [0, 1, 2, 3].filter((i) => i != k).map((i) => Math.round((clamp(q[i] * s * Math.SQRT2, -1, 1) * 0.5 + 0.5) * 32767));
    return [rest[0] | (k & 1) << 15, rest[1] | (k >> 1) << 15, rest[2]];
}

/* |seat|: the root is under the hips at the start of the clip, and not where the take has it */
export interface ClipSpec { take: Take; flags?: number; name?: string; seat?: boolean }

export class LibraryMaker {
    private readonly poses: number[] = [];
    private readonly rows: number[][] = [];
    private readonly clips: Clip[] = [];
    private readonly manners: Manner[] = [];
    private readonly acts: number[] = Array(64).fill(-1);
    private readonly stances: number[] = Array(16).fill(-1);
    private frames = 0;

    /* The takes the steps of a manner are looked for in. Before any clip */
    manner(name: string, takes: readonly Take[]): void {
        if (this.clips.length) throw new Error("The manners come first");
        const first = this.frames;
        for (const take of takes) {
            const rooted = rootOf(take, 7);
            this.write(take, rooted, false);
            this.describe(rooted);
        }
        this.manners.push({ name, first, count: this.frames - first });
    }

    /* A manner whose steps are the ones of another */
    sameManner(name: string, other: string): void {
        const { first, count } = this.manners.find((m) => m.name == other)!;
        this.manners.push({ name, first, count });
    }

    clip(spec: ClipSpec): number {
        const { take, flags = 0 } = spec, first = this.frames, start = place(take.poses[0]), seat = spec.seat, yaw = seat ? headingOf(start.rotations[Joint.Hips]) : 0;
        /* The root of an act stays where the game puts it: the clip moves around where it started */
        const n = take.poses.length, x = Array(n).fill(seat ? start.positions[0][0] : 0), z = Array(n).fill(seat ? start.positions[0][2] : 0);
        this.write(take, { x, z, yaw: Array(n).fill(yaw), placed: take.poses.map(place) }, true);
        return this.clips.push({ name: spec.name || take.name, first, count: this.frames - first, flags }) - 1;
    }

    act(act: number, spec: ClipSpec): void { this.acts[act] = this.clip(spec); }
    stance(stance: number, spec: ClipSpec): void { this.stances[stance] = this.clip(spec); }
    more(slot: More, spec: ClipSpec): void { this.acts[slot] = this.clip(spec); }
    /* The same clip for another act */
    alias(act: number, other: number): void { this.acts[act] = this.acts[other]; }

    get size(): string { return `${this.frames} frames, ${(this.frames / FPS).toFixed(0)} s`; }

    private write(take: Take, root: Rooted, placedByGame: boolean): void {
        const n = take.poses.length;
        for (let i = 0; i < n; i++) {
            const pose = take.poses[i], turn = heading(root.yaw[i]), back = inverse(turn), at = this.poses.length, half: number[] = [];
            for (let j = 0; j < JOINTS; j++) half.push(...packQuat(normalize(j ? pose.joints[j] : multiply(back, pose.joints[0]))));
            for (let k = 0; k < half.length; k += 2) this.poses.push((half[k] | half[k + 1] << 16) >>> 0);
            const h = rotate(back, [pose.hips[0] - root.x[i], 0, pose.hips[2] - root.z[i]]), a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dt = (b - a) / FPS || 1;
            const v = placedByGame ? [0, 0, 0] as V3 : rotate(back, [(root.x[b] - root.x[a]) / dt, 0, (root.z[b] - root.z[a]) / dt]);
            const feet = [Joint.FootL, Joint.FootR].map((foot) => this.stands(root.placed, foot, a, i, b, dt));
            this.poses.push((s16(h[0], 2) | s16(h[2], 2) << 16) >>> 0);
            this.poses.push((Math.round(clamp(pose.hips[1] / 2, 0, 1) * 65535) | Math.min(255, n - 1 - i) << 16 | +feet[0] << 24 | +feet[1] << 25) >>> 0);
            this.poses.push((s16(v[0], 16) | s16(v[2], 16) << 16) >>> 0);
            this.poses.push(placedByGame ? 0 : s16(between(root.yaw[a], root.yaw[b]) / dt, 16));
            if (this.poses.length - at != FRAME_WORDS) throw new Error("A frame hasn't its size");
        }
        this.frames += n;
    }

    private stands(placed: readonly Placed[], foot: number, a: number, i: number, b: number, dt: number): boolean {
        const p = placed[i].positions[foot + 1], v = sub(placed[b].positions[foot + 1], placed[a].positions[foot + 1]);
        return p[1] < LOW + 0.03 && Math.hypot(...v) / dt < SLOW;
    }

    private describe({ x, z, yaw, placed }: Rooted): void {
        const n = placed.length;
        for (let i = 0; i < n; i++) {
            const back = inverse(heading(yaw[i])), row: number[] = [], a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dt = (b - a) / FPS || 1;
            const here = (p: V3): V3 => rotate(back, [p[0] - x[i], p[1], p[2] - z[i]]), speed = (j: number): V3 => {
                const v = sub(placed[b].positions[j], placed[a].positions[j]);
                return rotate(back, [v[0] / dt, v[1] / dt, v[2] / dt]);
            };
            row.push(...here(placed[i].positions[Joint.FootL]), ...here(placed[i].positions[Joint.FootR]), ...speed(Joint.FootL), ...speed(Joint.FootR), ...speed(Joint.Hips));
            const path = AHEAD.map((f) => {
                /* Past its end a take goes on as it went */
                const k = Math.min(n - 1, i + f), more = (i + f - k) / FPS, vx = (x[k] - x[Math.max(0, k - 3)]) * FPS / 3, vz = (z[k] - z[Math.max(0, k - 3)]) * FPS / 3;
                return { p: here([x[k] + vx * more, 0, z[k] + vz * more]), d: rotate(back, [Math.sin(yaw[k]), 0, Math.cos(yaw[k])]) };
            });
            for (const { p } of path) row.push(p[0], p[2]);
            for (const { d } of path) row.push(d[0], d[2]);
            row.push(0);
            this.rows.push(row);
        }
    }

    pack(): ArrayBuffer {
        const { rows } = this, mean: number[] = [], scale: number[] = [], groups = [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 17], [17, 19], [19, 21], [21, 23], [23, 25], [25, 27], [27, 28]];
        for (let k = 0; k < FEATURES; k++) mean.push(rows.reduce((s, r) => s + r[k], 0) / (rows.length || 1));
        /* One deviation for the numbers of a same place: x and z of a foot keep their proportions */
        for (const [a, b] of groups) {
            let sum = 0;
            for (let k = a; k < b; k++) sum += Math.sqrt(rows.reduce((s, r) => s + (r[k] - mean[k]) ** 2, 0) / (rows.length || 1));
            for (let k = a; k < b; k++) scale.push(k < 27 ? (sum / (b - a) || 1) / WEIGHTS[k] : 1);
        }
        const features = new Uint32Array(rows.length * FEATURE_WORDS);
        rows.forEach((row, i) => {
            for (let k = 0; k < FEATURES; k += 2) {
                const v = [k, k + 1].map((c) => s16((row[c] - mean[c]) / scale[c], FEATURE_RANGE));
                features[i * FEATURE_WORDS + k / 2] = (v[0] | v[1] << 16) >>> 0;
            }
        });
        const { clips, manners, acts, stances } = this;
        return packLibrary({ version: 1, frames: this.frames, clips, manners, acts, stances, mean, scale, searched: rows.length }, new Uint32Array(this.poses), features);
    }
}
