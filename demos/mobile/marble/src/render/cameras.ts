/* Where the picture is seen from : behind the marble while it plays, in front of the islands on the map */

import { nodePosition } from "./map-scene.ts";
import type { FrameView } from "./view.ts";
import type { Sim } from "../game/sim.ts";

const clamp = (v: number, a: number, b: number): number => v < a ? a : v > b ? b : v;
/* How much of the way is done in dt seconds, towards something that is followed at |rate| */
const ease = (dt: number, rate: number): number => 1 - Math.exp(-dt * rate);

export class ChaseCamera {
    /* 0 to 1, what a hard landing adds */
    trauma = 0;
    private x = 0;
    private y = 0;
    private z = 0;
    private yaw = 0;
    private pitch = 0.56;
    private dist = 11;
    private snap = true;

    /* No travelling : straight to the marble */
    cut(): void {
        this.snap = true;
        this.trauma = 0;
        this.yaw = 0;
        this.pitch = 0.56;
    }

    update(v: FrameView, sim: Sim, dt: number, aspect: number, tx: number, tz: number): void {
        const m = sim.marble, done = sim.done, snap = this.snap;
        this.snap = false;
        // What is followed : the marble and a bit of where it goes
        const lx = m.x + clamp(m.vx * 0.3, -2, 2);
        const lz = m.z + (done ? 0 : clamp(m.vz * 0.28, -3, 2) - 1.8);
        // A fall is watched from above, not followed
        const ly = m.grounded || m.y > this.y ? m.y : Math.max(m.y, this.y - 1.2);
        const k = snap ? 1 : ease(dt, 5.5);
        this.x += (lx - this.x) * k;
        this.z += (lz - this.z) * k;
        this.y += (ly - this.y) * (snap ? 1 : ease(dt, m.grounded ? 3.5 : 2.2));
        if (done) {
            this.yaw += dt * 0.34;
            this.pitch += (0.36 - this.pitch) * ease(dt, 1.5);
        }
        this.dist += ((done ? 8.5 : aspect < 1 ? 12 : 10.5) - this.dist) * ease(dt, 2);

        const pitch = this.pitch + tz * 0.045;
        const shake = this.trauma * this.trauma * 0.35;
        this.trauma = Math.max(0, this.trauma - dt * 1.8);
        const sx = Math.sin(v.time * 71) * shake, sy = Math.sin(v.time * 93 + 1) * shake;
        v.target[0] = this.x + sx; v.target[1] = this.y + 0.3 + sy; v.target[2] = this.z;
        v.eye[0] = this.x + Math.sin(this.yaw) * Math.cos(pitch) * this.dist + sx;
        v.eye[1] = this.y + 0.3 + Math.sin(pitch) * this.dist + sy;
        v.eye[2] = this.z + Math.cos(this.yaw) * Math.cos(pitch) * this.dist;
        // The world leans : so does the horizon
        v.up[0] = -tx * 0.085; v.up[1] = 1; v.up[2] = 0;
        v.tanY = (aspect < 1 ? Math.min(0.8, 0.37 / aspect) : 0.5) * (done ? 0.92 : 1);
        v.focus = Math.hypot(v.eye[0] - m.x, v.eye[1] - m.y, v.eye[2] - m.z);
        v.cloudTop = Math.min(-13, sim.world.killY - 4);
        v.aberration = shake * 0.04;
    }
}

export class MapCamera {
    /* The island looked at, and where the view is between two of them */
    target = 0;
    private at = 0;

    cut(): void {
        this.at = this.target;
    }

    update(v: FrameView, dt: number, aspect: number, title: boolean): void {
        this.at += (this.target - this.at) * ease(dt, 7);
        const i = Math.floor(this.at), f = this.at - i;
        const a = nodePosition(i), b = nodePosition(Math.min(12, i + 1));
        const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
        const wide = aspect > 1;
        const yaw = title ? Math.sin(v.time * 0.11) * 0.45 + 0.25 : Math.sin(v.time * 0.13) * 0.09;
        const pitch = title ? 0.3 : 0.5, dist = title ? 9.5 : 12.5;
        // On the map the card takes the bottom (or the right) : the island goes above it (or left of it)
        const dy = title ? 0.7 : wide ? 0.2 : -1.9, dx = !title && wide ? 3.6 : 0;
        v.target[0] = x + dx; v.target[1] = y + dy; v.target[2] = z - (title ? 3 : 1);
        v.eye[0] = v.target[0] + Math.sin(yaw) * Math.cos(pitch) * dist;
        v.eye[1] = v.target[1] + Math.sin(pitch) * dist;
        v.eye[2] = v.target[2] + Math.cos(yaw) * Math.cos(pitch) * dist;
        v.up[0] = 0; v.up[1] = 1; v.up[2] = 0;
        v.tanY = aspect < 1 ? Math.min(0.8, 0.37 / aspect) : 0.48;
        v.focus = Math.hypot(v.eye[0] - v.marble.x, v.eye[1] - v.marble.y, v.eye[2] - v.marble.z);
        v.cloudTop = y - 15;
        v.aberration = 0;
    }
}
