/* What the shaders are told each frame : the camera and the sky, the marble and the boxes around it, the grade */

import { lookAt, ortho, perspective, multiply, invert } from "./math.ts";
import type { FrameView, MarblePose } from "./view.ts";
import type { Solid, Vec3 } from "../game/world.ts";

export const SHADOW = 1536, SHADOW_HALF = 17, BOXES = 8;
export const SOLID_FLOATS = 16;

export class Camera {
    readonly globals = new Float32Array(100);
    readonly post = new Float32Array(20);
    readonly viewProj = new Float32Array(16);
    private readonly inverse = new Float32Array(16);
    private readonly projection = new Float32Array(16);
    private readonly view = new Float32Array(16);
    private readonly basis = new Float32Array(9);
    private readonly lightProjection = ortho(new Float32Array(16), SHADOW_HALF, 1, 90);
    private readonly lightView = new Float32Array(16);
    private readonly lightBasis = new Float32Array(9);
    private readonly lightViewProj = new Float32Array(16);

    /* Fills globals and post for a picture of w by h pixels */
    update(v: FrameView, w: number, h: number): void {
        const aspect = w / h, sky = v.sky, g = this.globals, b = this.basis;
        const [ex, ey, ez] = v.eye;
        lookAt(this.view, b, ex, ey, ez, v.target[0], v.target[1], v.target[2], v.up[0], v.up[1], v.up[2]);
        perspective(this.projection, v.tanY, aspect, 0.2, 1200);
        multiply(this.viewProj, this.projection, this.view);
        invert(this.inverse, this.viewProj);

        // The light, snapped to the texels of its shadow so that the edges don't swim
        const sun = sky.sun, snap = 2 * SHADOW_HALF / SHADOW * 8;
        const fx = Math.round(v.marble.x / snap) * snap, fy = Math.round(v.marble.y), fz = Math.round((v.marble.z - 5) / snap) * snap;
        lookAt(this.lightView, this.lightBasis, fx + sun[0] * 45, fy + sun[1] * 45, fz + sun[2] * 45, fx, fy, fz, 0, 0, 1);
        multiply(this.lightViewProj, this.lightProjection, this.lightView);

        g.set(this.viewProj, 0);
        g.set(this.inverse, 16);
        g.set(this.lightViewProj, 32);
        this.vec(48, v.eye, v.time);
        g[52] = b[6]; g[53] = b[7]; g[54] = b[8]; g[55] = v.cloudTop;
        this.vec(56, sun, v.theme);
        this.vec(60, sky.sunColor, sky.haze);
        this.vec(64, sky.zenith, sky.stars);
        this.vec(68, sky.horizon, sky.aurora);
        this.vec(72, sky.below, sky.disk[0]);
        this.vec(76, sky.cloudLit, sky.disk[1]);
        this.vec(80, sky.cloudDark, sky.disk[2]);
        g[84] = v.marble.x; g[85] = v.marble.y; g[86] = v.marble.z; g[87] = v.marble.radius;
        g[88] = w; g[89] = h; g[90] = 1 / w; g[91] = 1 / h;
        g[92] = v.tanY * aspect; g[93] = v.tanY; g[94] = 1 / SHADOW; g[95] = v.ghost ? 1 : 0;
        this.updatePost(v, aspect);
    }

    /* How strong the rays of light are in the picture : 0 when the sun is behind */
    get rays(): number { return this.post[6]; }

    private updatePost(v: FrameView, aspect: number): void {
        // Where the sun is on the screen
        const m = this.viewProj, p = this.post, sky = v.sky;
        const x = v.eye[0] + sky.disk[0] * 500, y = v.eye[1] + sky.disk[1] * 500, z = v.eye[2] + sky.disk[2] * 500;
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        p[0] = v.tanY * aspect; p[1] = v.tanY; p[2] = v.focus; p[3] = v.dof;
        let rays = 0;
        if (cw > 0) {
            p[4] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5;
            p[5] = 0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5;
            rays = sky.rays * Math.max(0, 1 - Math.max(Math.abs(p[4] - 0.5), Math.abs(p[5] - 0.5)) * 0.9);
        }
        p[6] = rays; p[7] = v.time;
        p[8] = sky.lift[0]; p[9] = sky.lift[1]; p[10] = sky.lift[2]; p[11] = sky.saturation * v.saturation;
        p[12] = sky.gain[0]; p[13] = sky.gain[1]; p[14] = sky.gain[2]; p[15] = sky.exposure * v.exposure;
        p[16] = v.flash; p[17] = 0.34; p[18] = 0.85; p[19] = v.aberration;
    }

    private vec(at: number, v: Vec3, w: number): void {
        const g = this.globals;
        g[at] = v[0]; g[at + 1] = v[1]; g[at + 2] = v[2]; g[at + 3] = w;
    }
}

/* One instance of a box, at |o| in |data|. |time| : the time of the world, for what a spring does. */
export function writeSolid(data: Float32Array, o: number, s: Solid, time: number): void {
    const look = s.look!, gone = s.fall > 30, c = look.color;
    data[o] = s.x; data[o + 1] = s.y; data[o + 2] = s.z; data[o + 3] = gone ? 0 : s.bevel;
    data[o + 4] = gone ? 0 : s.hx; data[o + 5] = gone ? 0 : s.hy; data[o + 6] = gone ? 0 : s.hz; data[o + 7] = look.material;
    data[o + 8] = s.q[0]; data[o + 9] = s.q[1]; data[o + 10] = s.q[2]; data[o + 11] = s.q[3];
    data[o + 12] = c[0]; data[o + 13] = c[1]; data[o + 14] = c[2]; data[o + 15] = look.theme;
    // About to fall : it shakes
    if (s.broken > 0 && s.active) {
        data[o] += Math.sin(s.broken * 93) * 0.025;
        data[o + 2] += Math.sin(s.broken * 71) * 0.025;
    }
    if (s.spring) {
        const a = time - s.hit;
        if (a >= 0 && a < 0.6) data[o + 1] += Math.sin(a * 30) * 0.16 * (1 - a / 0.6);
    }
}

/* The marble and, around it, the boxes its rays can hit : the closest ones */
export class MarbleUniform {
    readonly data = new Float32Array(24 + BOXES * SOLID_FLOATS);
    private readonly nearest = new Int32Array(BOXES);
    private readonly distance = new Float64Array(BOXES);

    update(marble: MarblePose, solids: Solid[], time: number): void {
        const d = this.data, q = marble.q, x = q[0], y = q[1], z = q[2], w = q[3];
        const count = this.around(marble, solids, time);
        d[0] = marble.x; d[1] = marble.y; d[2] = marble.z; d[3] = marble.radius;
        d[4] = 1 - 2 * (y * y + z * z); d[5] = 2 * (x * y + w * z); d[6] = 2 * (x * z - w * y);
        d[8] = 2 * (x * y - w * z); d[9] = 1 - 2 * (x * x + z * z); d[10] = 2 * (y * z + w * x);
        d[12] = 2 * (x * z + w * y); d[13] = 2 * (y * z - w * x); d[14] = 1 - 2 * (x * x + y * y);
        d[16] = marble.sx; d[17] = marble.sy; d[18] = marble.sz; d[19] = marble.squash;
        d[20] = marble.tint[0]; d[21] = marble.tint[1]; d[22] = marble.tint[2]; d[23] = count;
    }

    private around(marble: MarblePose, solids: Solid[], time: number): number {
        const index = this.nearest, dist = this.distance;
        let count = 0;
        for (let i = 0; i < solids.length; i++) {
            const s = solids[i];
            if (!s.active || !s.look) continue;
            const dx = Math.max(Math.abs(marble.x - s.x) - s.bound, 0), dy = marble.y - s.y, dz = Math.max(Math.abs(marble.z - s.z) - s.bound, 0);
            const d = dx * dx + dz * dz + dy * dy * 0.2;
            if (count === BOXES && d >= dist[BOXES - 1]) continue;
            let k = count < BOXES ? count : BOXES - 1;
            while (k > 0 && dist[k - 1] > d) { dist[k] = dist[k - 1]; index[k] = index[k - 1]; k--; }
            dist[k] = d; index[k] = i;
            if (count < BOXES) count++;
        }
        for (let k = 0; k < count; k++) writeSolid(this.data, 24 + k * SOLID_FLOATS, solids[index[k]], time);
        return count;
    }
}
