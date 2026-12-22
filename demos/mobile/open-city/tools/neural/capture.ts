/*
 * Makes what the network learns from: moments of the game drawn small, as it's played, and the same moments drawn many
 * times at the size of the picture, which is what the network has to find. Run by tools/neural/capture.cjs, never by the game.
 *
 * A clip is a file: for each frame, for each of its two crops, what a pixel of the small picture has (color, movement,
 * depth: 16 bytes), then the reference and the picture of the temporal antialiasing (4 bytes a pixel each, the square
 * root of the tone). What is common to a frame (the place in the pixel, the exposure) is in the .json next to it.
 */
import type { Session } from "../../src/session.ts";
import type { Inside } from "../../src/gpu/renderer.ts";
import { sceneTargets, destroyTargets } from "../../src/gpu/targets.ts";
import type { SceneTargets } from "../../src/gpu/targets.ts";
import { Quality, Reconstruction } from "../../src/gpu/quality.ts";
import { Page } from "../../src/store.ts";

export const SMALL = 192, CROPS = 2;
const STEP = 1 / 60, WARM = 40;

export interface Order { first: number; last: number; frames: number; samples: number; out: string; test: boolean; network?: boolean; large?: boolean }
interface Frame { jx: number; jy: number; exposure: number; cut: boolean }
export interface Clip { file: string; kind: string; hour: number; weather: number; quality: number; width: number; height: number; crops: number[][]; frames: Frame[] }

const COMMON = `
struct U { at: vec4i, k: vec4f };                           // origin of the crop, size, unused; exposure, samples, first, unused
@group(0) @binding(0) var<uniform> u: U;
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn tone(c: vec3f) -> vec3f { let e = max(c, vec3f(0.0)) * u.k.x; return e / (1.0 + lum(e)); }
`;
const WGSL_TAKE = COMMON + `
@group(0) @binding(1) var colTex: texture_2d<f32>;
@group(0) @binding(2) var velTex: texture_2d<f32>;
@group(0) @binding(3) var depthTex: texture_depth_2d;
@group(0) @binding(4) var<storage, read_write> o: array<vec4u>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    if (any(vec2i(g.xy) >= u.at.zw)) { return; }
    let p = vec2i(g.xy) + u.at.xy; let c = min(textureLoad(colTex, p, 0).rgb, vec3f(60000.0));
    o[g.y * u32(u.at.z) + g.x] = vec4u(pack2x16float(c.rg), pack2x16float(vec2f(c.b, 0.0)), pack2x16float(textureLoad(velTex, p, 0).xy), bitcast<u32>(textureLoad(depthTex, p, 0)));
}`;
const WGSL_ADD = COMMON + `
@group(0) @binding(1) var colTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> sum: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    if (any(vec2i(g.xy) >= u.at.zw)) { return; }
    let k = g.y * u32(u.at.z) + g.x; let c = vec4f(tone(textureLoad(colTex, vec2i(g.xy) + u.at.xy, 0).rgb), 1.0);
    if (u.k.z > 0.5) { sum[k] = c; } else { sum[k] += c; }
}`;
const WGSL_PACK = COMMON + `
@group(0) @binding(1) var<storage, read> sum: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> o: array<u32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    if (any(vec2i(g.xy) >= u.at.zw)) { return; }
    let k = g.y * u32(u.at.z) + g.x; o[k] = pack4x8unorm(vec4f(sqrt(sum[k].rgb / sum[k].a), 1.0));
}`;

export async function capture(session: Session, order: Order): Promise<void> {
    const game = session.game!, renderer = session.renderer!, { store } = session;
    /* The game stops by itself once a page is open: from there it's played by hand */
    session.saves = false;
    session.show(Page.Settings);
    session.setTimeRuns(false);
    await wait(2500);
    /* With the network the "temporal" picture of a clip is the one it makes, in the game */
    if (order.network) { renderer.setReconstruction(Reconstruction.Neural); await wait(4000); }
    const kindOf = order.network ? "live" : order.test ? "test" : "train";
    /* The loop of the game still draws for a few frames, which would take the movements from ours */
    const draw = renderer.render.bind(renderer), show = (): void => draw(game.scene, 16);
    renderer.render = () => {};
    const clips: Clip[] = [], maker = new Maker(renderer.inside);
    for (let k = order.first; k < order.last; k++) {
        const random = generator(k * 7919 + (order.test ? 500009 : 13)), kind = KINDS[k % KINDS.length], place = pickPlace(game.city.parking, random, order.test);
        renderer.setQuality(order.large ? Quality.Cinema : k % 3 == 2 ? Quality.High : Quality.Phone);
        for (let i = 0; order.network && !renderer.inside.post.hasNetwork && i < 100; i++) await wait(100);
        const hour = HOURS[Math.floor(random() * HOURS.length)] + (order.test ? 0.35 : 0) + random() * 0.3, weather = random() < 0.62 ? 0 : random() < 0.5 ? 1 : 2;
        session.setHour(hour); session.setWeather(weather);
        const aspect = store.width / store.height, c = game.controls, turn = (random() - 0.5) * (kind == "turn" ? 0.10 : 0.03);
        game.place(place.x + 1.9 * Math.cos(place.yaw), place.z - 1.9 * Math.sin(place.yaw), place.yaw + (kind == "drive" ? 0 : (random() - 0.5) * 6));
        const step = (): void => {
            const driving = game.player.car != null;
            c.lookX = kind == "still" ? 0 : turn; c.lookY = 0;
            c.moveY = kind == "walk" || kind == "run" || (kind == "drive" && !driving) ? 1 : 0; c.run = kind == "run";
            c.throttle = driving ? 1 : 0; c.steer = driving ? turn * 6 : 0;
            game.step(STEP, aspect);
        };
        if (kind == "drive") {
            for (let i = 0; i < 4; i++) step();
            c.enter = true;
            for (let i = 0; i < 260; i++) step();
        }
        c.lookY = (random() - 0.65) * 0.25;
        game.camera.step(STEP, c, game.player, aspect, false);
        for (let i = 0; i < WARM; i++) { step(); show(); if (i % 6 == 5) await wait(0); }
        clips.push(await maker.film(`${kindOf}_${k}`, order, kind, hour, weather, step, show, () => renderer.inside, game.scene, random));
        const list = new File(`${order.out}/${kindOf}_${order.first}.json`);
        list.openSync("w"); list.writeSync(JSON.stringify(clips)); list.closeSync();
        console.log(`[capture] clip ${k} ${kind} ${hour.toFixed(1)} h, weather ${weather}, ${renderer.resolution}`);
    }
    console.log("[capture] done");
}

class Maker {
    private readonly pipelines: Promise<GPUComputePipeline[]>;
    private readonly uniforms: GPUBuffer[] = [];
    private readonly small: GPUBuffer[] = [];
    private readonly sums: GPUBuffer[] = [];
    private readonly packed: GPUBuffer[] = [];
    private readonly exposure: GPUBuffer;
    private readonly read: GPUBuffer;
    /* Bytes a crop has in a frame: what was drawn, the reference, the temporal antialiasing */
    private readonly sizes = [SMALL * SMALL * 16, SMALL * SMALL * 16, SMALL * SMALL * 16];

    constructor(inside: Inside) {
        const { gpu } = inside, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC;
        this.pipelines = Promise.all([gpu.compute("take", WGSL_TAKE), gpu.compute("add", WGSL_ADD), gpu.compute("pack", WGSL_PACK)]);
        for (let i = 0; i < CROPS * 2; i++) this.uniforms.push(gpu.uniform("crop", 8));
        for (let i = 0; i < CROPS; i++) {
            this.small.push(gpu.buffer("small", this.sizes[0], S));
            this.sums.push(gpu.buffer("sum", SMALL * SMALL * 4 * 16, S));
            this.packed.push(gpu.buffer("reference", this.sizes[1], S), gpu.buffer("temporal", this.sizes[2], S));
        }
        this.exposure = gpu.device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        this.read = gpu.device.createBuffer({ size: CROPS * SMALL * SMALL * 48, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    }

    async film(
        name: string, order: Order, kind: string, hour: number, weather: number, step: () => void, render: () => void, inside: () => Inside,
        scene: import("../../src/gpu/scene.ts").Scene, random: () => number
    ): Promise<Clip> {
        const { gpu, targets } = inside(), { width, height } = targets, big = sceneTargets(gpu, width * 2, height * 2), [take, add, pack] = await this.pipelines;
        const file = new File(`${order.out}/${name}.bin`), frames: Frame[] = [];
        const crops = Array.from({ length: CROPS }, (_, i) => [
            Math.floor((random() * 0.5 + i * 0.5) * (width - SMALL) / 8) * 8, Math.floor((0.15 + 0.85 * random()) * (height - SMALL) / 8) * 8
        ]);
        file.openSync("w");
        for (let f = 0; f < order.frames; f++) {
            step();
            if (order.network && f == 0) scene.cut = true;
            const exposure = await this.readExposure(inside());
            const cut = scene.cut;
            render();
            const now = inside(), jitter = now.jitter;
            frames.push({ jx: jitter[0], jy: jitter[1], exposure, cut });
            crops.forEach(([x, y], i) => {
                gpu.device.queue.writeBuffer(this.uniforms[i], 0, crop(x, y, SMALL, exposure, 0, 0));
                gpu.device.queue.writeBuffer(this.uniforms[CROPS + i], 0, crop(x * 2, y * 2, SMALL * 2, exposure, order.samples, 1));
            });
            const encoder = gpu.device.createCommandEncoder(), view = (t: GPUTexture): GPUTextureView => t.createView();
            for (let i = 0; i < CROPS; i++) {
                run(gpu.device, encoder, take, [{ buffer: this.uniforms[i] }, view(now.targets.combined), view(now.targets.velocity), view(now.targets.depth), { buffer: this.small[i] }], SMALL);
                run(gpu.device, encoder, add, [{ buffer: this.uniforms[CROPS + i] }, view(now.post.picture), { buffer: this.sums[i] }], SMALL * 2);
                run(gpu.device, encoder, pack, [{ buffer: this.uniforms[CROPS + i] }, { buffer: this.sums[i] }, { buffer: this.packed[i * 2 + 1] }], SMALL * 2);
            }
            gpu.device.queue.submit([encoder.finish()]);
            /* The network keeps its memory where the references are drawn: it's watched without them */
            if (!order.network) this.reference(now, big, scene, order.samples, add, crops, exposure);
            await this.write(now, file, pack);
        }
        file.closeSync();
        const own = inside();
        own.post.resize(own.targets, own.output);
        destroyTargets(big);
        return { file: `${name}.bin`, kind, hour, weather, quality: width > 900 ? 2 : 1, width, height, crops, frames };
    }

    private reference(now: Inside, big: SceneTargets, scene: import("../../src/gpu/scene.ts").Scene, samples: number, add: GPUComputePipeline, crops: number[][], exposure: number): void {
        const { queue } = now.gpu.device;
        now.post.resize(big, now.output);
        for (let s = 0; s < samples; s++) {
            const encoder = now.drawAgain(big, scene, halton(s + 1, 2) - 0.5, halton(s + 1, 3) - 0.5, s * 37 + 11);
            crops.forEach(([x, y], i) => {
                if (s < 2) queue.writeBuffer(this.uniforms[CROPS + i], 0, crop(x * 2, y * 2, SMALL * 2, exposure, samples, s == 0 ? 1 : 0));
                run(now.gpu.device, encoder, add, [{ buffer: this.uniforms[CROPS + i] }, big.combined.createView(), { buffer: this.sums[i] }], SMALL * 2);
            });
            queue.submit([encoder.finish()]);
        }
        now.post.resize(now.targets, now.output);
    }

    private async readExposure({ gpu, post }: Inside): Promise<number> {
        const encoder = gpu.device.createCommandEncoder();
        encoder.copyBufferToBuffer(post.exposureBuffer, 0, this.exposure, 0, 16);
        gpu.device.queue.submit([encoder.finish()]);
        await this.exposure.mapAsync(GPUMapMode.READ);
        const value = new Float32Array(this.exposure.getMappedRange())[0];
        this.exposure.unmap();
        return value;
    }

    private async write({ gpu }: Inside, file: File, pack: GPUComputePipeline): Promise<void> {
        const encoder = gpu.device.createCommandEncoder();
        let at = 0;
        for (let i = 0; i < CROPS; i++) {
            run(gpu.device, encoder, pack, [{ buffer: this.uniforms[CROPS + i] }, { buffer: this.sums[i] }, { buffer: this.packed[i * 2] }], SMALL * 2);
            for (const [buffer, size] of [[this.small[i], this.sizes[0]], [this.packed[i * 2], this.sizes[1]], [this.packed[i * 2 + 1], this.sizes[2]]] as const) {
                encoder.copyBufferToBuffer(buffer, 0, this.read, at, size);
                at += size;
            }
        }
        gpu.device.queue.submit([encoder.finish()]);
        await this.read.mapAsync(GPUMapMode.READ);
        file.writeSync(this.read.getMappedRange().slice(0));
        this.read.unmap();
    }
}

const KINDS = ["turn", "drive", "run", "still", "drive", "walk", "turn"];
const HOURS = [7, 9, 11, 13, 15, 17, 18.4, 19.3, 20, 22, 23.5, 2];

/* What is tested is in a part of the city the network never saw */
function pickPlace(places: readonly { x: number; z: number; yaw: number }[], random: () => number, test: boolean): { x: number; z: number; yaw: number } {
    for (;;) {
        const place = places[Math.floor(random() * places.length)];
        if ((place.z > 200) == test) return place;
    }
}

function crop(x: number, y: number, size: number, exposure: number, samples: number, first: number): ArrayBuffer {
    const data = new ArrayBuffer(32);
    new Int32Array(data, 0, 4).set([x, y, size, size]);
    new Float32Array(data, 16, 4).set([exposure, samples, first, 0]);
    return data;
}

function run(device: GPUDevice, encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, resources: GPUBindingResource[], size: number): void {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8));
    pass.end();
}

function generator(seed: number): () => number {
    let a = seed | 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function halton(i: number, base: number): number {
    let f = 1, r = 0;
    for (; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); }
    return r;
}

function wait(milliseconds: number): Promise<void> {
    return new Promise((next) => setTimeout(next, milliseconds));
}
