/*
 * The views a frame is drawn from: the eye, the cascades of the shadow, a face of the environment. Each one has a record in
 * the uniform buffer of the scene (the Frame of src/gpu/shaders/frame.ts) and the planes it is culled with. The last
 * cascade is a small one around the player: the shadow of a nose or of a collar is a few millimeters wide.
 */
import { invert, lookAlong, multiply, orthographic, perspective } from "../core/matrix.ts";
import type { Mat4 } from "../core/matrix.ts";
import type { Gpu } from "./gpu.ts";
import type { Scene } from "./scene.ts";

export const CASCADES = 4;
/* The ones that are culled by the GPU */
export const VIEWS: number = 6;
export const EYE = 0, ENVIRONMENT = 4, CLOSE = 5;
const RECORDS = 6;
export const RECORD_BYTES = 1024;
const RECORD = RECORD_BYTES / 4;
const NEAR = 0.12;
/* Meters around the player */
export const CASCADE_RADII = [16, 60, 260, 2.6] as const;
/* How far the player goes from the middle of the near one: a surface takes the next one from 0.9 of its radius (light.ts) */
const STILL = 1;
/* The view that draws each cascade */
export const cascadeView = (i: number): number => i == 3 ? CLOSE : i + 1;
/* How far toward the light what casts a shadow is looked for */
const REACH = 320;

/* Where each part of a record starts, in floats */
const At = { viewProj: 0, steady: 16, previous: 32, inverse: 48, shadow: 64, cam: 128, key: 132, sun: 136, size: 140, jitter: 144, env: 148, wind: 152, split: 156, player: 160, more: 164, detail: 168 };
/* A record of the culling: 6 planes, the eye, 4 numbers */
export const CULL_BYTES = 256;
const CULL = CULL_BYTES / 4;

const FACES: readonly (readonly number[])[] = [
    [1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, -1], [0, -1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]
];

/* The picture that is made has twice the pixels each way: details are drawn for it, and the frames add them up */
const FINER = 0.5;

export class Views {
    readonly uniforms: GPUBuffer;
    /* The cascades and the face that are drawn at this frame */
    readonly due: boolean[] = [true, true, true, true];
    /* 0 a phone, 1 high, 2 cinema: how many samples the shaders take */
    detail = 1;
    /* Each frame shows alone, without the ones before */
    alone = false;
    face = 0;
    /* A small GPU draws a face of what is mirrored every other frame */
    faceDue = true;
    probesDue = true;
    /* What of the city is in the near cascade is kept for a few frames, and is drawn at this one */
    keeps = false;
    stillDue = true;
    /* 120 pictures a second: what isn't made for each one is spread over them, one thing in each, for none to be late */
    brisk = false;
    private faces = 0;
    /* Where the player was when the near cascade was placed: it stays there as long as what it has is kept */
    private readonly placed = { x: 0, y: 0, z: 0 };
    private readonly records = new Float32Array(RECORDS * RECORD);
    private readonly planes = new Float32Array(RECORDS * CULL);
    private readonly projection = new Float32Array(16);
    private readonly look = new Float32Array(16);
    private readonly steady = new Float32Array(16);
    private readonly before = new Float32Array(16);
    private readonly inverse = new Float32Array(16);
    private readonly faceInverse = new Float32Array(16);
    private readonly cascades: Mat4[] = CASCADE_RADII.map(() => new Float32Array(16));
    private frame = 0;
    private known = false;

    constructor(private readonly gpu: Gpu, public shadowSize: number, private readonly environmentSize: number) {
        this.uniforms = gpu.uniform("frame", RECORDS * RECORD);
    }

    /* Works everything out for a frame of this size, and sends it. cloudTime: which maps of the clouds are blended */
    update(scene: Scene, width: number, height: number, cloudTime: number): void {
        const r = this.records, frame = this.frame++, { eye, forward } = scene;
        const fresh = scene.cut || !this.known;
        lookAlong(this.look, eye.x, eye.y, eye.z, forward.x, forward.y, forward.z, 0, 1, 0);
        perspective(this.projection, scene.fov, width / height, NEAR);
        this.before.set(this.steady);
        multiply(this.steady, this.projection, this.look);
        if (fresh) this.before.set(this.steady);
        this.known = true;

        /* Each frame looks a part of a pixel aside: the antialiasing adds them up */
        const jx = (halton(frame % 16 + 1, 2) - 0.5) * 2 / width, jy = (halton(frame % 16 + 1, 3) - 0.5) * 2 / height;
        r.set(this.steady, At.viewProj);
        for (let c = 0; c < 16; c += 4) {
            r[c] += jx * this.steady[c + 3];
            r[c + 1] += jy * this.steady[c + 3];
        }
        r.set(this.steady, At.steady);
        r.set(this.before, At.previous);
        invert(this.inverse, r.subarray(0, 16));
        r.set(this.inverse, At.inverse);
        this.cullFrom(EYE, this.steady, true, scene, 0.0012);

        for (let i = 0; i < CASCADES; i++) {
            /* The far ones change little: they take turns */
            const turn = this.brisk ? (i == 1 ? frame % 4 == 0 : frame % 16 == 2) : i == 1 ? frame % 2 == 0 : frame % 6 == 1;
            this.due[i] = fresh || scene.sky.jump || i == 0 || i == 3 || turn;
            if (i == 0) this.keepNear(scene, frame, fresh || scene.sky.jump);
            if (i == 0 ? this.stillDue : this.due[i]) this.placeCascade(i, scene);
        }
        this.shared(scene, width, height, frame, cloudTime, jx * 0.5, -jy * 0.5, fresh);

        for (let i = 0; i < CASCADES; i++) {
            const view = cascadeView(i);
            this.copyRecord(view, this.cascades[i]);
            this.cullFrom(view, this.cascades[i], false, scene, i == 0 || i == 3 ? 0.0015 : 0.004);
        }
        this.faceDue = !(this.detail == 0 || this.brisk) || fresh || scene.sky.jump || (this.brisk ? frame % 4 == 3 : frame % 2 == 1);
        this.probesDue = !this.brisk || fresh || scene.sky.jump || (frame % 4 == 2 && frame % 16 != 2);
        if (this.faceDue) this.placeFace(this.faces++ % 6, scene);
        this.gpu.device.queue.writeBuffer(this.uniforms, 0, r);
    }

    /* For how many frames what of the city is drawn in each cascade is shown, at most: who leaves something out of one has to
     * think of where the eye and the player are by then */
    get waits(): readonly [number, number, number, number] {
        return this.brisk ? [4, 4, 16, 1] : [this.detail == 0 ? 2 : 1, 2, 6, 1];
    }

    /* Where this frame looks in its pixels, in uv */
    get jitter(): readonly [number, number] { return [this.records[At.jitter], this.records[At.jitter + 1]]; }

    /* The same moment once more, in a picture of another size, seen from this place in its pixels (-0.5 to 0.5): how the
     * pictures the network learns from are made. Only what the eye sees: the shadows stay the ones of the frame */
    again(width: number, height: number, x: number, y: number, turn: number): void {
        const r = this.records, jx = x * 2 / width, jy = y * 2 / height;
        for (let c = 0; c < 16; c += 4) {
            r[c] = this.steady[c] + jx * this.steady[c + 3];
            r[c + 1] = this.steady[c + 1] + jy * this.steady[c + 3];
        }
        invert(this.inverse, r.subarray(0, 16));
        r.set(this.inverse, At.inverse);
        put(r, At.size, width, height, 1 / width, 1 / height);
        put(r, At.jitter, jx * 0.5, -jy * 0.5, 1, 0);
        r[At.wind + 2] = turn % 1024;
        r[At.detail + 3] = 1;
        this.gpu.device.queue.writeBuffer(this.uniforms, 0, r, 0, RECORD);
    }

    /* Where the record of a view is in the buffer */
    offset(view: number): number {
        return view * RECORD_BYTES;
    }

    /* What is culled, how many kinds of it there are and the room each list has: the city and the cars have a buffer each */
    sendCulling(buffer: GPUBuffer, count: number, kinds: number, room: number): void {
        for (let v = 0; v < VIEWS; v++) put(this.planes, v * CULL + 28, v, kinds, room, count);
        this.gpu.device.queue.writeBuffer(buffer, 0, this.planes, 0, VIEWS * CULL);
    }

    private shared(scene: Scene, width: number, height: number, frame: number, cloudTime: number, ju: number, jv: number, fresh: boolean): void {
        const r = this.records, { sky, eye, player } = scene;
        for (let i = 0; i < CASCADES; i++) r.set(this.cascades[i], At.shadow + i * 16);
        put(r, At.cam, eye.x, eye.y, eye.z, scene.time);
        put(r, At.key, sky.key.x, sky.key.y, sky.key.z, sky.keyIsSun ? 1 : 0);
        put(r, At.sun, sky.sun.x, sky.sun.y, sky.sun.z, scene.dt);
        put(r, At.size, width, height, 1 / width, 1 / height);
        put(r, At.jitter, ju, jv, this.alone ? 1 : 0, fresh ? 0 : 1);
        put(r, At.env, sky.night, sky.wet, sky.rain, sky.clouds);
        put(r, At.wind, sky.windX, sky.windZ, frame % 1024, cloudTime);
        put(r, At.split, CASCADE_RADII[0], CASCADE_RADII[1], CASCADE_RADII[2], CASCADE_RADII[3]);
        put(r, At.player, player.x, player.y, player.z, player.yaw);
        put(r, At.more, sky.flash, scene.blur, sky.lamps, sky.haze);
        put(r, At.detail, this.detail, 1 / this.shadowSize, VIEWS > CLOSE ? 1 : 0, this.alone ? 1 : FINER);
    }

    /* What the other views have of their own is their matrix */
    private copyRecord(view: number, matrix: Mat4): void {
        const o = view * RECORD;
        this.records.copyWithin(o, 0, RECORD);
        this.records.set(matrix, o);
        this.records.set(matrix, o + At.steady);
        this.records.set(matrix, o + At.previous);
    }

    /* The leaves in it move with the wind, a little: 30 times a second is enough for their shadows */
    private keepNear({ player }: Scene, frame: number, anew: boolean): void {
        const every = this.brisk ? 4 : this.detail == 0 ? 2 : 1, { placed } = this, moved = Math.hypot(player.x - placed.x, player.y - placed.y, player.z - placed.z);
        this.stillDue = anew || every == 1 || !this.keeps || frame % every == 1 || moved > STILL;
        this.keeps = every > 1;
        if (this.stillDue) { placed.x = player.x; placed.y = player.y; placed.z = player.z; }
    }

    /* Moved by whole texels, so that the edges of the shadows don't crawl */
    private placeCascade(i: number, scene: Scene): void {
        const radius = CASCADE_RADII[i], { key } = scene.sky, look = this.look, texel = 2 * radius / this.shadowSize;
        const p = scene.player;
        lookAlong(look, 0, 0, 0, -key.x, -key.y, -key.z, 0, 0, 1);
        /* The small one is around the head and the chest */
        const py = p.y + (i == 3 ? 1 : 0);
        const x = look[0] * p.x + look[4] * py + look[8] * p.z, y = look[1] * p.x + look[5] * py + look[9] * p.z;
        const z = look[2] * p.x + look[6] * py + look[10] * p.z;
        look[12] = -Math.round(x / texel) * texel;
        look[13] = -Math.round(y / texel) * texel;
        look[14] = -z - REACH;
        orthographic(this.projection, radius, 0, REACH * 2);
        multiply(this.cascades[i], this.projection, look);
    }

    private placeFace(face: number, scene: Scene): void {
        const [fx, fy, fz, ux, uy, uz] = FACES[face], p = scene.player, o = ENVIRONMENT * RECORD, look = this.look, matrix = this.inverse;
        this.face = face;
        lookAlong(look, p.x, p.y + 1.1, p.z, fx, fy, fz, ux, uy, uz);
        perspective(this.projection, Math.PI / 2, 1, 0.6);
        this.projection[0] = -this.projection[0];       /* the faces of a cube are seen from the outside */
        multiply(matrix, this.projection, look);
        this.copyRecord(ENVIRONMENT, matrix);
        this.records[o + At.detail + 3] = 1;
        put(this.records, o + At.cam, p.x, p.y + 1.1, p.z, scene.time);
        put(this.records, o + At.size, this.environmentSize, this.environmentSize, 1 / this.environmentSize, 1 / this.environmentSize);
        invert(this.faceInverse, matrix);
        this.records.set(this.faceInverse, o + At.inverse);
        this.cullFrom(ENVIRONMENT, matrix, true, scene, 0.012);
    }

    /* The planes of a view, from its matrix: the distances to the eye decide of the levels of detail in all of them */
    private cullFrom(view: number, m: Mat4, deep: boolean, scene: Scene, smallest: number): void {
        const o = view * CULL, p = this.planes;
        for (let k = 0; k < 6; k++) {
            const row = k >> 1, sign = k & 1 ? -1 : 1, q = o + k * 4;
            if (row == 2) { p[q] = p[q + 1] = p[q + 2] = 0; p[q + 3] = 1; continue; }
            const w = deep ? 1 : 0;
            const a = m[3] * w + sign * m[row], b = m[7] * w + sign * m[row + 4], c = m[11] * w + sign * m[row + 8];
            const d = (deep ? m[15] : 1) + sign * m[row + 12], l = 1 / Math.sqrt(a * a + b * b + c * c);
            p[q] = a * l; p[q + 1] = b * l; p[q + 2] = c * l; p[q + 3] = d * l;
        }
        put(p, o + 24, scene.eye.x, scene.eye.y, scene.eye.z, smallest);
    }
}

function put(out: Float32Array, at: number, x: number, y: number, z: number, w: number): void {
    out[at] = x; out[at + 1] = y; out[at + 2] = z; out[at + 3] = w;
}

function halton(i: number, base: number): number {
    let f = 1, r = 0;
    while (i > 0) {
        f /= base;
        r += f * (i % base);
        i = Math.floor(i / base);
    }
    return r;
}
