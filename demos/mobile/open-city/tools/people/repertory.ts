/*
 * The acts and the stances, told by hand: what no capture gives exactly as the game wants it (a door here, a wheel
 * there, a muzzle in front of the eye). Seats: the root is the middle of the cushion.
 */
import { ClipFlag } from "../../src/animation/library.ts";
import { ACT_SECONDS } from "../../src/animation/acts.ts";
import { Act, Stance } from "../../src/gpu/person-record.ts";
import { keyed } from "./keys.ts";
import type { Key, KeyOptions } from "./keys.ts";
import type { ClipSpec, LibraryMaker } from "./library.ts";
import type { V3 } from "./quat.ts";
import { FPS, blend } from "./take.ts";
import type { Pose, Take } from "./take.ts";

const { Loop, Upper, Arm, Free, Timed } = ClipFlag, TAU = Math.PI * 2;
const sin = (t: number, n = 1, p = 0): number => Math.sin(t * TAU * n + p);
/* Both sides of a pose that is the same on the left and on the right */
const both = (hand: V3, foot?: V3): Partial<Key> => ({ left: hand, right: [-hand[0], hand[1], hand[2]], ...(foot ? { footL: foot, footR: [-foot[0], foot[1], foot[2]] as V3 } : {}) });

const smooth = (a: number, b: number, t: number): number => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };

function once(act: Act, keys: Key[], flags = 0, options: Partial<KeyOptions> = {}): ClipSpec {
    return { take: keyed(Act[act], keys, { seconds: ACT_SECONDS[act], ...options }), flags: flags | Timed };
}
function loop(name: string, seconds: number, keys: Key[], flags: number, alive?: KeyOptions["alive"], loose = false): ClipSpec {
    return { take: keyed(name, [...keys, { t: 1 }], { seconds, loop: true, loose, alive }), flags: flags | Loop };
}

/* At the wheel: its middle is 0.42 ahead and 0.30 over the cushion */
const SEATED: Partial<Key> = {
    hips: [0, 0.075, 0.02], turn: [0, -28, 0], back: [32, 0, 0], head: [0, -2, 0], left: [0.19, 0.31, 0.40], right: [-0.19, 0.31, 0.40], palmL: [70, 10], palmR: [70, 10],
    elbowL: [0.6, -1, -0.2], elbowR: [-0.6, -1, -0.2], footL: [0.13, -0.17, 0.66], footR: [-0.08, -0.17, 0.70], soleL: [-32, 6], soleR: [-38, -6], kneeL: [0.25, 1, 0.3], kneeR: [-0.2, 1, 0.3]
};
const RIDING: Partial<Key> = {
    hips: [0, 0.10, -0.06], turn: [0, 18, 0], back: [24, 0, 0], head: [0, -30, 0], left: [0.33, 0.25, 0.50], right: [-0.33, 0.25, 0.50], palmL: [10, 15], palmR: [10, 15],
    elbowL: [1, -0.5, -0.4], elbowR: [-1, -0.5, -0.4], footL: [0.17, -0.34, 0.02], footR: [-0.17, -0.34, 0.02], soleL: [8, 8], soleR: [8, -8], kneeL: [0.3, 0.3, 1], kneeR: [-0.3, 0.3, 1]
};
const LYING: Partial<Key> = {
    hips: [0, 0.13, -0.75], turn: [0, -88, 0], back: [4, 0, 0], head: [22, 4, 0], left: [0.42, -0.18, -0.08], right: [-0.36, -0.30, -0.06], palmL: [60, 0], palmR: [40, 0], elbowL: [1, 0, 0.2], elbowR: [-1, 0, 0.2],
    footL: [0.17, 0.09, 0.08], footR: [-0.12, 0.10, 0.05], soleL: [-62, 28], soleR: [-58, -34], kneeL: [0.4, 1, 0], kneeR: [-0.5, 1, 0]
};
const CROUCHED: Partial<Key> = {
    hips: [0, 0.56, -0.12], turn: [8, 26, 0], back: [22, -4, 0], head: [0, -30, 0], left: [0.20, -0.22, 0.26], right: [-0.20, -0.22, 0.24], footL: [0.14, 0.082, 0.18], footR: [-0.14, 0.12, -0.26], soleL: [0, 12], soleR: [32, -14]
};
/* Both hands on what it holds, ahead of the right eye */
const AIMING: Partial<Key> = { back: [6, -8, 0], head: [-4, 4, 3], right: [-0.09, 0.20, 0.55], left: [-0.045, 0.165, 0.52], palmR: [80, 0], palmL: [60, -12], elbowR: [-0.6, -1, 0], elbowL: [0.6, -1, 0], turn: [6, 4, 0] };
const GUARD: Partial<Key> = {
    hips: [0, 0.865, 0], turn: [-24, 6, 0], back: [14, -6, 0], head: [22, 0, 0], left: [0.13, 0.12, 0.36], right: [-0.14, 0.10, 0.24], palmL: [40, 0], palmR: [40, 0], elbowL: [0.5, -1, 0], elbowR: [-0.5, -1, 0],
    footL: [0.12, 0.082, 0.20], footR: [-0.15, 0.10, -0.24], soleL: [0, 0], soleR: [16, -42]
};

/* sitting, rising: somebody who sits down and who gets up, captured */
export function addActs(library: LibraryMaker, sitting?: Take, rising?: Take): void {
    const act = (id: Act, spec: ClipSpec): void => library.act(id, spec);

    act(Act.Fall, once(Act.Fall, [
        { t: 0 }, { t: 0.18, hips: [0.02, 0.86, -0.12], turn: [0, -14, 4], back: [16, 6, 0], head: [0, 18, 0], left: [0.42, 0.02, 0.30], right: [-0.40, 0.08, 0.34] },
        { t: 0.42, hips: [0.03, 0.52, -0.42], turn: [0, -42, 6], back: [30, 8, 0], head: [0, 26, 0], left: [0.50, -0.05, -0.12], right: [-0.45, 0.05, 0.25], footL: [0.14, 0.09, 0.02], soleL: [-20, 14], soleR: [-24, -16] },
        { t: 0.62, hips: [0, 0.15, -0.70], turn: [0, -74, 2], back: [18, 4, 0], head: [6, 20, 0], left: [0.52, -0.10, -0.12], right: [-0.46, -0.02, 0], footL: [0.18, 0.20, 0.02], footR: [-0.13, 0.26, 0.02], soleL: [-50, 20], soleR: [-52, -24], kneeL: [0.4, 1, 0.3], kneeR: [-0.4, 1, 0.3] },
        { t: 0.78, ...LYING, back: [0, 0, 0], head: [10, -6, 0] }, { t: 1, ...LYING }
    ], Free));
    act(Act.GetUp, once(Act.GetUp, [
        { t: 0, ...LYING }, { t: 0.26, hips: [0, 0.14, -0.66], turn: [-10, -48, -8], back: [34, -10, -6], head: [8, 16, 0], left: [0.24, -0.16, 0.24], right: [-0.36, -0.36, -0.16], footL: [0.15, 0.09, -0.16], soleL: [0, 12], footR: [-0.14, 0.09, 0], soleR: [-20, -20] },
        { t: 0.50, hips: [-0.05, 0.30, -0.50], turn: [-30, 22, -10], back: [30, -8, -6], head: [20, -10, 0], left: [0.16, -0.24, 0.30], right: [-0.26, -0.42, 0.10], footL: [0.14, 0.082, -0.14], soleL: [0, 6], footR: [-0.14, 0.14, -0.62], soleR: [50, -20], kneeL: [0.1, 0.4, 1], kneeR: [-0.2, 0, 1] },
        { t: 0.74, hips: [0, 0.62, -0.20], turn: [-10, 34, 0], back: [28, 0, 0], head: [6, -24, 0], left: [0.20, -0.30, 0.22], right: [-0.22, -0.34, 0.14], footR: [-0.12, 0.12, -0.34], soleR: [34, -10], footL: [0.12, 0.082, -0.05] },
        { t: 0.90, hips: [0, 0.89, -0.03], turn: [0, 8, 0], back: [8, 0, 0], head: [0, -4, 0], left: [0.24, -0.34, 0.08], right: [-0.24, -0.34, 0.08], footL: [0.10, 0.082, -0.03], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] },
        { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], head: [0, 0, 0] }
    ], Free));
    act(Act.SitDown, once(Act.SitDown, [
        { t: 0 }, { t: 0.45, hips: [0, 0.66, -0.16], turn: [0, 32, 0], back: [16, 0, 0], head: [0, -14, 0], left: [0.24, -0.28, 0.26], right: [-0.24, -0.28, 0.26] },
        { t: 0.8, hips: [0, 0.46, -0.32], turn: [0, 4, 0], back: [8, 0, 0], head: [0, 0, 0], left: [0.17, -0.36, 0.30], right: [-0.17, -0.36, 0.30], footL: [0.13, 0.082, 0.10], footR: [-0.13, 0.082, 0.06] },
        { t: 1, hips: [0, 0.45, -0.34], turn: [0, -4, 0], back: [6, 0, 0] }
    ]));
    act(Act.HandsUp, once(Act.HandsUp, [{ t: 0 }, { t: 0.5, left: [0.34, 0.05, 0.28], right: [-0.34, 0.05, 0.28], shrug: 6 }, { t: 1, left: [0.30, 0.46, 0.10], right: [-0.30, 0.46, 0.10], palmL: [0, 20], palmR: [0, 20], elbowL: [1, -0.4, 0], elbowR: [-1, -0.4, 0], shrug: 14, head: [0, 4, 0] }], Upper));
    act(Act.Jump, once(Act.Jump, [
        { t: 0, hips: [0, 0.84, 0], turn: [0, 14, 0], back: [10, 0, 0], left: [0.28, -0.28, -0.20], right: [-0.28, -0.28, -0.20] },
        { t: 0.30, hips: [0, 0.95, 0.02], turn: [0, 4, 0], back: [0, 0, 0], left: [0.30, -0.02, 0.32], right: [-0.32, -0.12, 0.24], footL: [0.10, 0.20, 0.10], footR: [-0.10, 0.06, -0.22], soleL: [18, 4], soleR: [46, -4] },
        { t: 0.65, hips: [0, 0.94, 0.02], turn: [0, 8, 0], back: [8, 0, 0], left: [0.40, -0.05, 0.18], right: [-0.40, -0.10, 0.12], footL: [0.11, 0.24, 0.20], footR: [-0.11, 0.22, -0.12], soleL: [4, 6], soleR: [32, -6] },
        { t: 1, hips: [0, 0.92, 0], turn: [0, 8, 0], back: [6, 0, 0], left: [0.38, -0.16, 0.10], right: [-0.38, -0.18, 0.08], footL: [0.11, 0.10, 0.08], footR: [-0.11, 0.10, -0.04], soleL: [14, 6], soleR: [18, -6] }
    ], Free));
    act(Act.Land, once(Act.Land, [
        { t: 0, hips: [0, 0.90, 0], left: [0.38, -0.16, 0.10], right: [-0.38, -0.18, 0.08], footL: [0.12, 0.082, 0.08], footR: [-0.12, 0.082, -0.04] },
        { t: 0.38, hips: [0, 0.70, -0.06], turn: [0, 26, 0], back: [18, 0, 0], head: [0, -20, 0], left: [0.34, -0.26, 0.14], right: [-0.34, -0.28, 0.12] }, { t: 1, hips: [0, 0.90, 0], turn: [0, 4, 0], back: [2, 0, 0], head: [0, 0, 0], left: [0.25, -0.35, 0.06], right: [-0.25, -0.35, 0.06] }
    ]));
    /* The top is 1 m high and half a meter ahead; the game moves the root over it */
    act(Act.Climb, once(Act.Climb, [
        { t: 0, left: [0.22, -0.10, 0.34], right: [-0.22, -0.10, 0.34] }, { t: 0.18, hips: [0, 0.80, 0], turn: [0, 18, 0], back: [16, 0, 0], left: [0.24, -0.16, 0.42], right: [-0.24, -0.16, 0.42], palmL: [20, 60], palmR: [20, 60] },
        { t: 0.45, hips: [0, 0.98, 0.06], turn: [0, 48, -8], back: [22, 0, 0], head: [0, -30, 0], left: [0.20, -0.42, 0.20], right: [-0.24, -0.40, 0.16], footL: [0.18, 0.72, 0.16], footR: [-0.12, 0.30, -0.40], soleL: [10, 20], soleR: [50, -8], kneeL: [0.6, 0.6, 1] },
        { t: 0.66, hips: [0, 0.92, 0.04], turn: [0, 24, 4], back: [16, 0, 0], left: [0.26, -0.30, 0.10], right: [-0.26, -0.38, 0], footL: [0.14, 0.20, 0.20], footR: [-0.16, 0.56, 0.02], soleL: [16, 8], soleR: [36, -14], kneeR: [-0.4, 0.3, 1], kneeL: [0.12, 0, 1] },
        { t: 0.84, hips: [0, 0.76, -0.02], turn: [0, 26, 0], back: [14, 0, 0], head: [0, -14, 0], left: [0.32, -0.24, 0.14], right: [-0.32, -0.24, 0.14], footL: [0.12, 0.082, 0.10], footR: [-0.12, 0.10, -0.10], soleL: [0, 8], soleR: [18, -8] },
        { t: 1, hips: [0, 0.91, 0], turn: [0, 3, 0], back: [0, 0, 0], head: [0, 0, 0], left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], palmL: [0, 0], palmR: [0, 0], footL: [0.10, 0.082, -0.03], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] }
    ], Free));
    enterCar(act, sitting, rising);
    fight(act);
    hold(act);
    idle(act);
}

/* The body of a capture between two times of an act, whose root the game puts on a cushion as |down| says (0 to 1) */
function seatedBy(take: Take | undefined, act: Act, from: number, to: number, down: (t: number) => number): Partial<KeyOptions> {
    if (!take) return {};
    const n = Math.round(ACT_SECONDS[act] * FPS), last = take.poses.length - 1, low = Math.min(...take.poses.map((pose) => pose.hips[1])), at = (t: number): Pose => {
        const f = Math.min(last - 0.001, Math.max(0, (t - from) / (to - from) * last)), i = Math.floor(f);
        return blend(take.poses[i], take.poses[i + 1], f - i);
    };
    const poses = Array.from({ length: n }, (_, i) => at(i / (n - 1))), much = (t: number): number => smooth(from - 0.1, from + 0.1, t) * (1 - smooth(to - 0.06, to + 0.1, t));
    return { body: { take: { name: take.name, poses }, much }, height: (t) => at(t).hips[1] - down(t) * (low - (SEATED.hips as V3)[1]) };
}

/*
 * The root goes from the ground next to the car to the cushion and back (src/game/player/boarding.ts does it). The weight
 * of the body, the back and the head are the ones of somebody who sits down and gets up, captured; the hands have a door
 * and a wheel to hold and the feet a sill to go over, which no capture has.
 */
function enterCar(act: (id: Act, spec: ClipSpec) => void, sitting?: Take, rising?: Take): void {
    const door: Key[] = [
        { t: 0 }, { t: 0.14, back: [8, 14, 0], left: [0.24, -0.20, 0.42], palmL: [60, 0], head: [10, 10, 0] }, { t: 0.32, back: [6, 26, 0], left: [0.48, -0.18, 0.20], hips: [-0.02, 0.90, -0.05] },
        { t: 0.50, hips: [0, 0.52, -0.08], turn: [0, 22, 14], back: [30, 0, 6], head: [0, 10, 0], left: [0.38, -0.10, 0.18], right: [-0.18, -0.08, 0.34], footL: [0.12, 0.082, 0.02], footR: [-0.12, 0.26, 0.40], kneeR: [-0.1, 1, 0.5] },
        { t: 0.72, hips: [0, 0.14, -0.08], turn: [0, -10, 8], back: [24, 8, 4], left: [0.42, -0.02, 0.24], right: [-0.18, 0.02, 0.40], footL: [0.26, 0.06, 0.44], footR: [-0.08, -0.12, 0.66], soleR: [-30, -6], kneeL: [0.4, 1, 0.4] }
    ];
    /* The wheel from the chest of who sits */
    const wheel: Partial<Key> = { ...SEATED, left: [0.19, -0.12, 0.44], right: [-0.19, -0.12, 0.44] };
    act(Act.GetIn, once(Act.GetIn, [...door, { t: 1, ...wheel }], Free, seatedBy(sitting, Act.GetIn, 0.36, 0.86, (t) => smooth(0.3, 0.85, t))));
    act(Act.GetOut, once(Act.GetOut, [
        { t: 0, ...wheel }, { t: 0.18, back: [18, 14, 0], left: [0.42, -0.06, 0.22], head: [30, 4, 0] }, { t: 0.42, hips: [0.04, 0.20, 0], turn: [30, 14, 8], back: [28, 6, 0], footL: [0.40, -0.30, 0.24], soleL: [0, 30], right: [-0.24, -0.20, 0.30], kneeL: [0.6, 1, 0.4] },
        { t: 0.68, hips: [0, 0.66, 0], turn: [10, 26, 0], back: [16, 0, 0], left: [0.44, -0.10, 0.16], right: [-0.26, -0.28, 0.16], footL: [0.14, 0.082, 0.04], footR: [-0.12, 0.16, -0.04], soleR: [10, -8], soleL: [0, 10], kneeL: [0.12, 0, 1], kneeR: [-0.12, 0, 1] },
        { t: 0.86, hips: [0, 0.90, 0], turn: [0, 4, 0], back: [4, -10, 0], left: [0.40, -0.20, 0.24], right: [-0.25, -0.35, 0.06], footR: [-0.10, 0.082, -0.03], head: [-10, 0, 0] }, { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], head: [0, 0, 0], left: [0.245, -0.355, 0.06], palmL: [0, 0], palmR: [0, 0], footL: [0.10, 0.082, -0.03], soleR: [0, -8] }
    ], Free, seatedBy(rising, Act.GetOut, 0.14, 0.82, (t) => 1 - smooth(0.15, 0.75, t))));
    const bars: Partial<Key> = { ...RIDING, left: [0.33, -0.10, 0.38], right: [-0.33, -0.10, 0.38] };
    act(Act.Mount, once(Act.Mount, [
        { t: 0 }, { t: 0.30, back: [18, 0, -4], left: [0.30, -0.14, 0.42], right: [-0.30, -0.14, 0.42], footR: [-0.30, 0.50, -0.40], soleR: [30, -20], kneeR: [-1, 0.3, 0.6], hips: [0.04, 0.92, 0] },
        { t: 0.62, hips: [0, 0.60, -0.04], turn: [0, 20, 0], back: [22, 0, 0], footR: [-0.30, 0.10, 0], soleR: [0, -10], footL: [0.22, 0.02, 0] }, { t: 1, ...bars }
    ], Free));
    act(Act.Dismount, once(Act.Dismount, [
        { t: 0, ...bars }, { t: 0.4, hips: [0.02, 0.60, -0.04], turn: [0, 20, 0], back: [22, 0, 0], footL: [0.22, 0.05, 0], soleL: [0, 10], footR: [-0.32, 0.40, -0.40], soleR: [30, -20], kneeR: [-1, 0.3, 0.6] },
        { t: 0.75, hips: [0, 0.90, 0], turn: [0, 6, 0], back: [8, 0, 0], head: [0, 0, 0], left: [0.28, -0.24, 0.30], right: [-0.28, -0.30, 0.12], footR: [-0.12, 0.12, -0.08], footL: [0.10, 0.082, -0.03], soleR: [10, -8], kneeR: [-0.12, 0, 1], kneeL: [0.12, 0, 1] },
        { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], palmL: [0, 0], palmR: [0, 0], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] }
    ], Free));
    act(Act.PullOut, once(Act.PullOut, [
        { t: 0 }, { t: 0.18, back: [10, 14, 0], left: [0.28, -0.16, 0.42], palmL: [60, 0] }, { t: 0.34, back: [28, 8, 0], hips: [0, 0.84, 0], left: [0.16, -0.12, 0.50], right: [-0.14, -0.14, 0.50], footL: [0.14, 0.082, 0.16], footR: [-0.14, 0.10, -0.24], soleR: [16, -30] },
        { t: 0.66, hips: [0, 0.82, -0.20], turn: [0, -8, 0], back: [4, -20, 0], left: [0.10, -0.12, 0.32], right: [-0.18, -0.18, 0.26] }, { t: 0.82, hips: [0, 0.88, -0.06], back: [8, -36, 0], left: [-0.10, -0.16, 0.38], right: [-0.40, -0.20, 0.20] },
        { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], palmL: [0, 0], footL: [0.10, 0.082, -0.03], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] }
    ]));
    act(Act.PulledOut, once(Act.PulledOut, [
        { t: 0, ...SEATED, left: [0.19, -0.12, 0.44], right: [-0.19, -0.12, 0.44] }, { t: 0.35, hips: [0.10, 0.36, 0.05], turn: [40, 20, 20], back: [20, 10, 10], left: [0.40, -0.05, 0.30], right: [-0.30, 0.05, 0.36], footL: [0.36, 0.09, 0.20], footR: [-0.02, 0.10, 0.44] },
        { t: 0.62, hips: [0, 0.42, 0], turn: [20, 60, 0], back: [16, 0, 0], head: [0, -20, 0], left: [0.26, 0.10, 0.42], right: [-0.26, 0.06, 0.42], footL: [0.14, 0.14, -0.40], footR: [-0.14, 0.14, -0.46], soleL: [40, 10], soleR: [44, -10], kneeL: [0.2, -0.6, 1], kneeR: [-0.2, -0.6, 1] },
        { t: 1, hips: [0, 0.36, -0.06], turn: [0, 66, 0], back: [14, 0, 0], head: [0, -30, 0], left: [0.22, 0.02, 0.46], right: [-0.22, 0.02, 0.46], footL: [0.14, 0.12, -0.56], footR: [-0.14, 0.12, -0.56], soleL: [60, 10], soleR: [60, -10] }
    ], Free));
}

function fight(act: (id: Act, spec: ClipSpec) => void): void {
    /* The hips go first, then the shoulder, then the fist; back faster than one thinks */
    act(Act.PunchLeft, once(Act.PunchLeft, [
        { t: 0, ...GUARD }, { t: 0.16, turn: [-14, 6, 0], back: [14, -2, 0], left: [0.14, 0.08, 0.28] }, { t: 0.40, hips: [0, 0.855, 0.10], turn: [-34, 8, 0], back: [14, -26, 0], head: [50, 2, 0], left: [0.06, 0.16, 0.60], palmL: [-20, 0], right: [-0.12, 0.14, 0.22] },
        { t: 0.52, left: [0.08, 0.16, 0.56] }, { t: 1, ...GUARD }
    ]));
    act(Act.PunchRight, once(Act.PunchRight, [
        { t: 0, ...GUARD }, { t: 0.22, turn: [-38, 4, 0], back: [12, -18, 0], head: [44, 0, 0], right: [-0.22, 0.06, 0.14], hips: [0, 0.86, -0.04] }, { t: 0.46, hips: [0.02, 0.84, 0.14], turn: [20, 12, 0], back: [16, 34, 0], head: [-34, 0, 0], right: [-0.02, 0.18, 0.60], palmR: [-20, 0], left: [0.15, 0.12, 0.20], soleR: [36, -20] },
        { t: 0.56, right: [0, 0.16, 0.56] }, { t: 1, ...GUARD }
    ]));
    act(Act.Kick, once(Act.Kick, [
        { t: 0, ...GUARD }, { t: 0.24, hips: [0.04, 0.88, 0.02], turn: [-6, -4, 0], back: [14, 0, 0], head: [6, 0, 0], footR: [-0.10, 0.62, 0.12], soleR: [30, -6], kneeR: [-0.1, 0.8, 1] }, { t: 0.44, hips: [0.05, 0.90, 0.10], turn: [6, -26, 0], back: [22, 0, 0], footR: [-0.02, 0.98, 0.84], soleR: [-14, 0], left: [0.24, 0.02, 0.20], right: [-0.34, -0.12, 0] },
        { t: 0.62, hips: [0.04, 0.88, 0.06], turn: [-4, -6, 0], footR: [-0.08, 0.56, 0.34], soleR: [24, -6] }, { t: 1, ...GUARD }
    ]));
    act(Act.Block, loop("Block", 1.6, [{ t: 0, ...GUARD, left: [0.09, 0.28, 0.26], right: [-0.09, 0.28, 0.24], back: [22, 0, 0], head: [20, 14, 0], shrug: 8 }], 0, (t) => ({ hips: [sin(t) * 0.015, sin(t, 2) * 0.012, 0] })));
    act(Act.Flinch, once(Act.Flinch, [
        { t: 0 }, { t: 0.18, hips: [0, 0.88, -0.07], turn: [0, -6, 0], back: [-10, 22, 6], head: [26, -14, 10], left: [0.36, -0.14, 0.24], right: [-0.32, -0.20, 0.10], footR: [-0.12, 0.10, -0.24], soleR: [18, -14] },
        { t: 0.48, hips: [0, 0.86, -0.10], back: [22, 10, 2], head: [6, 14, 4], left: [0.18, 0.02, 0.26], right: [-0.28, -0.26, 0.16] }, { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [2, 0, 0], head: [0, 0, 0], left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] }
    ]));
}

function hold(act: (id: Act, spec: ClipSpec) => void): void {
    const still = (t: number): Partial<Key> => ({ right: [sin(t) * 0.003, sin(t, 2) * 0.004, 0], left: [sin(t) * 0.003, sin(t, 2) * 0.004, 0] });
    act(Act.Aim, loop("Aim", 4, [{ t: 0, ...AIMING }], Upper, still as KeyOptions["alive"]));
    act(Act.Fire, once(Act.Fire, [
        { t: 0, ...AIMING }, { t: 0.18, right: [-0.09, 0.235, 0.50], left: [-0.045, 0.20, 0.47], palmR: [80, -14], back: [1, -8, 0], head: [-4, 0, 3], shrug: 4 }, { t: 1, ...AIMING, shrug: 0 }
    ], Upper));
    act(Act.Reload, once(Act.Reload, [
        { t: 0, ...AIMING }, { t: 0.16, right: [-0.10, 0.02, 0.36], palmR: [50, 0], left: [-0.02, -0.02, 0.32], head: [-6, 24, 0] }, { t: 0.36, left: [0.18, -0.34, 0.12] }, { t: 0.58, left: [-0.05, -0.06, 0.31] }, { t: 0.66, left: [-0.06, 0, 0.33], right: [-0.10, 0.04, 0.36] },
        { t: 0.76, left: [-0.04, 0.08, 0.36], palmL: [0, 0] }, { t: 0.84, left: [-0.03, 0.08, 0.26] }, { t: 1, ...AIMING }
    ], Upper));
    act(Act.Phone, loop("Phone", 6, [{ t: 0, right: [-0.105, 0.30, 0.10], palmR: [70, 20], elbowR: [-1, -1, 0.2], head: [-6, 6, -6] }], Arm, (t) => ({ head: [sin(t) * 9, sin(t, 2, 1) * 4, sin(t) * 3], right: [sin(t, 2) * 0.004, sin(t, 3) * 0.004, 0] })));
    act(Act.Film, loop("Film", 5, [{ t: 0, right: [-0.06, 0.24, 0.42], left: [0.05, 0.22, 0.41], palmR: [90, 0], palmL: [90, 0], elbowL: [1, -1, 0], elbowR: [-1, -1, 0], head: [0, 2, 0] }], Upper, (t) => ({ back: [0, sin(t) * 7, 0] })));
    act(Act.Smoke, loop("Smoke", 6, [
        { t: 0, right: [-0.22, -0.18, 0.28] }, { t: 0.22, right: [-0.21, -0.17, 0.28] }, { t: 0.36, right: [-0.04, 0.24, 0.20], palmR: [60, -20], elbowR: [-1, -1, 0], head: [0, 2, 0] }, { t: 0.50, right: [-0.04, 0.24, 0.20], head: [0, -3, 0] }, { t: 0.64, right: [-0.24, -0.12, 0.28], head: [6, -12, 0] }, { t: 0.80, head: [10, -6, 0] }
    ], Arm));
}

function idle(act: (id: Act, spec: ClipSpec) => void): void {
    act(Act.Talk, loop("Talk", 7, [
        { t: 0, left: [0.20, -0.20, 0.26], right: [-0.22, -0.28, 0.18], palmL: [90, 0], palmR: [70, 0] }, { t: 0.12, left: [0.27, -0.06, 0.32], palmL: [125, 10], head: [4, -4, 0] }, { t: 0.22, left: [0.21, -0.16, 0.30], right: [-0.20, -0.18, 0.28] },
        { t: 0.34, left: [0.28, -0.12, 0.34], right: [-0.28, -0.12, 0.34], palmR: [125, 10], head: [-6, 2, 3], shrug: 5 }, { t: 0.46, left: [0.20, -0.22, 0.24], right: [-0.20, -0.20, 0.26], shrug: 0 }, { t: 0.60, right: [-0.24, -0.02, 0.34], palmR: [80, 0], head: [6, 0, -2] }, { t: 0.68, right: [-0.22, -0.10, 0.32] },
        { t: 0.75, right: [-0.24, -0.03, 0.34] }, { t: 0.88, right: [-0.21, -0.26, 0.20], left: [0.19, -0.24, 0.22], head: [0, 5, 0] }
    ], Upper, (t) => ({ back: [sin(t, 2) * 1.5, sin(t) * 4, sin(t, 1, 1) * 2] })));
    act(Act.Cower, loop("Cower", 2.4, [{ t: 0, ...CROUCHED, hips: [0, 0.50, -0.12], back: [40, 0, 0], head: [0, 24, 0], left: [0.10, 0.30, 0.12], right: [-0.10, 0.30, 0.12], elbowL: [0.6, -0.4, 1], elbowR: [-0.6, -0.4, 1], shrug: 16 }], 0, (t) => ({ back: [sin(t, 4) * 1.4, sin(t) * 3, 0], hips: [0, sin(t, 4) * 0.004, 0] })));
    act(Act.Wave, loop("Wave", 1.8, [{ t: 0, right: [-0.30, 0.38, 0.12], palmR: [0, 14], elbowR: [-1, -0.6, 0.2], head: [0, -4, 3] }, { t: 0.25, right: [-0.18, 0.41, 0.14] }, { t: 0.5, right: [-0.31, 0.38, 0.12] }, { t: 0.75, right: [-0.18, 0.41, 0.14] }], Arm));
    act(Act.Point, once(Act.Point, [{ t: 0 }, { t: 0.35, right: [-0.17, 0.10, 0.52], palmR: [20, 0], elbowR: [-1, -1, 0], head: [-4, 0, 0] }, { t: 0.72, right: [-0.17, 0.09, 0.53] }, { t: 1, right: [-0.245, -0.355, 0.06] }], Arm));
    act(Act.Lean, loop("Lean", 6, [{ t: 0, hips: [0, 0.87, -0.14], turn: [0, -9, 0], back: [6, 0, 0], left: [0.14, -0.33, 0.16], right: [-0.14, -0.33, 0.16], footL: [0.09, 0.082, 0.16], footR: [-0.10, 0.34, -0.16], soleR: [48, -8], kneeR: [-0.2, 0.2, 1] }], 0, (t) => ({ head: [sin(t) * 16, sin(t, 2) * 3, 0], back: [0, sin(t) * 2, 0] })));
    act(Act.Dance, loop("Dance", 4, [{ t: 0, hips: [0, 0.875, 0], left: [0.26, -0.10, 0.28], right: [-0.26, -0.10, 0.28] }], 0, (t) => {
        const beat = sin(t, 8), half = sin(t, 4), slow = sin(t, 1);
        return {
            hips: [half * 0.055, -Math.abs(beat) * 0.03, 0], turn: [half * 9 + slow * 8, 0, half * 6], back: [beat * 3, -half * 12, -half * 7], head: [slow * 12, beat * 5, half * 4],
            left: [half * 0.05, 0.10 * half + 0.05 * beat + 0.10 * slow, 0.05 * beat], right: [half * 0.05, -0.10 * half + 0.05 * beat - 0.05 * slow, 0.05 * beat], soleL: [Math.max(0, -half) * 22, 0], soleR: [Math.max(0, half) * 22, 0],
            footL: [0, Math.max(0, -half) * 0.045, 0], footR: [0, Math.max(0, half) * 0.045, 0]
        } as Partial<Key>;
    }));
    act(Act.PickUp, once(Act.PickUp, [
        { t: 0 }, { t: 0.45, hips: [0.02, 0.54, -0.12], turn: [0, 40, 0], back: [38, -8, 0], head: [0, -6, 0], right: [-0.12, -0.42, 0.34], left: [0.20, -0.28, 0.20], footL: [0.12, 0.082, 0.14], footR: [-0.12, 0.12, -0.20], soleR: [30, -10] },
        { t: 0.55, right: [-0.12, -0.42, 0.33] }, { t: 1, hips: [0, 0.915, 0], turn: [0, 2, 0], back: [0, 0, 0], head: [0, 0, 0], left: [0.245, -0.355, 0.06], right: [-0.245, -0.355, 0.06], footL: [0.10, 0.082, -0.03], footR: [-0.10, 0.082, -0.03], soleR: [0, -8] }
    ]));
    act(Act.Type, loop("Type", 3, [{ t: 0, left: [0.045, -0.10, 0.30], right: [-0.045, -0.10, 0.30], palmL: [10, 0], palmR: [10, 0], elbowL: [1, -1, 0], elbowR: [-1, -1, 0], head: [0, 30, 0], back: [6, 0, 0] }], Upper, (t) => ({ left: [sin(t, 7) * 0.004, sin(t, 9) * 0.004, 0], right: [sin(t, 8) * 0.004, sin(t, 7, 2) * 0.004, 0] })));
    act(Act.CrossArms, loop("CrossArms", 6, [{ t: 0, left: [-0.115, -0.08, 0.165], right: [0.115, -0.13, 0.20], palmL: [20, 50], palmR: [10, 50], elbowL: [1, -0.6, 0.2], elbowR: [-1, -0.6, 0.2], back: [-3, 0, 0] }], Upper, (t) => ({ head: [sin(t) * 12, sin(t, 2) * 2, 0], back: [0, sin(t) * 2, 0] })));
}

export function addStances(library: LibraryMaker): void {
    const steady = (t: number): Partial<Key> => ({ head: [sin(t) * 6, sin(t, 2) * 1.5, 0], back: [sin(t, 2) * 0.6, 0, 0] });
    library.stance(Stance.SeatCar, { ...loop("Drive", 5, [{ t: 0, ...SEATED }], Free, steady, true), seat: true });
    library.stance(Stance.SeatBike, { ...loop("Ride", 5, [{ t: 0, ...RIDING }], Free, steady, true), seat: true });
    /* The crawl: an arm pulls while the other goes over the water, the legs beat, the head turns to breathe */
    const stroke = (p: number, s: 1 | -1): V3 => { const a = p * TAU; return [s * (0.20 + 0.10 * Math.max(0, -Math.sin(a))), 0.14 + Math.cos(a) * 0.36, Math.sin(a) * 0.36 + 0.02]; };
    library.stance(Stance.Swim, loop("Swim", 1.7, [{ t: 0, hips: [0, -0.16, -0.30], turn: [0, 80, 0], back: [-8, 0, 0], left: [0, 0, 0], right: [0, 0, 0], elbowL: [1, 0, -0.3], elbowR: [-1, 0, -0.3], footL: [0.09, -0.16, -1.15], footR: [-0.09, -0.16, -1.15], soleL: [150, 0], soleR: [150, 0], kneeL: [0.1, -1, 0.1], kneeR: [-0.1, -1, 0.1], head: [0, -28, 0] }], Free, (t) => ({
        left: stroke(t, 1), right: stroke(t + 0.5, -1), back: [0, sin(t, 1, 0.8) * 24, 0], head: [Math.max(0, sin(t, 1, -0.6)) * 58, 0, 0], footL: [0, sin(t, 3) * 0.12, 0], footR: [0, -sin(t, 3) * 0.12, 0]
    })));
    library.stance(Stance.Down, loop("Down", 4, [{ t: 0, ...LYING }], Free, (t) => ({ back: [sin(t) * 0.8, 0, 0] })));
    library.stance(Stance.Cover, loop("Cover", 5, [{ t: 0, hips: [0, 0.42, -0.10], turn: [0, -4, 0], back: [16, 0, 0], head: [0, -4, 0], left: [0.16, -0.18, 0.26], right: [-0.14, -0.08, 0.28], footL: [0.15, 0.082, 0.24], footR: [-0.14, 0.12, 0.02], soleL: [0, 12], soleR: [26, -12] }], 0, steady));
    library.stance(Stance.Sit, loop("Sit", 6, [{ t: 0, hips: [0, 0.10, -0.02], turn: [0, -6, 0], back: [14, 0, 0], head: [0, 0, 0], left: [0.14, -0.38, 0.26], right: [-0.13, -0.38, 0.26], footL: [0.13, -0.36, 0.42], footR: [-0.12, -0.36, 0.36], soleL: [0, 10], soleR: [0, -10], kneeL: [0.1, 0.5, 1], kneeR: [-0.1, 0.5, 1] }], Free, steady));
}
