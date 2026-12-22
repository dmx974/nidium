/*
 * What the buildings hide from the eye, worked out by the GPU at each frame (src/gpu/shaders/horizon.ts): what is culled
 * asks it.
 */
import type { Occluders } from "../world/occluders.ts";
import type { Gpu } from "./gpu.ts";
import type { Scene } from "./scene.ts";
import { BINS, RAYS, WGSL_MAKE_HORIZON } from "./shaders/horizon.ts";
import { CASCADE_RADII } from "./views.ts";

/* The part of a cascade where the next one is never read (sunShadow(), src/gpu/shaders/light.ts) */
const SURE = 0.77;
/* How fast the eye is ready to turn, in radians a second, and how fast it may go when nothing tells: after a cut */
const TURNING = 2.8, UNKNOWN = 20;
/* Looking more down or up than this, the picture has too many directions */
const STEEP = 0.8;

/* How wide a pixel is a meter away in the picture the distances of the levels were chosen for */
const PIXEL = 0.00098;

interface Place { x: number; y: number; z: number }
const apart = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const keep = (to: Place, from: Place): void => { to.x = from.x; to.y = from.y; to.z = from.z; };

export class Horizon {
    readonly rays: GPUBuffer;
    readonly look: GPUBuffer;
    /* To compare a picture with the one that has everything */
    on = true;
    private readonly numbers = new Float32Array(28);
    /* Where the eye and the player were, how fast they went, how long the frame before took */
    private readonly from = { eye: { x: 0, y: 0, z: 0 }, player: { x: 0, y: 0, z: 0 } };
    private readonly speed = { eye: UNKNOWN, player: UNKNOWN };
    private before = 0;
    private readonly group: GPUBindGroup;
    private readonly layout: GPUBindGroupLayout;
    private pipeline!: GPUComputePipeline;

    constructor(private readonly gpu: Gpu, private readonly occluders: Occluders) {
        const { boxes } = occluders, storage = GPUBufferUsage.STORAGE;
        this.rays = gpu.buffer("horizon", RAYS * BINS * 4, storage);
        this.look = gpu.uniform("look at the horizon", this.numbers.length);
        this.layout = gpu.layout("horizon", GPUShaderStage.COMPUTE, ["read", "write", "uniform"]);
        this.group = gpu.group("horizon", this.layout, [{ buffer: gpu.buffer("walls", boxes.byteLength, storage, boxes) }, { buffer: this.rays }, { buffer: this.look }]);
    }

    async prepare(): Promise<void> {
        this.pipeline = await this.gpu.compute("horizon", WGSL_MAKE_HORIZON, this.layout);
    }

    /*
     * width, height: of the picture; waits: for how many frames each cascade is shown (views.ts); milliseconds: since the
     * frame before
     */
    turn(scene: Scene, width: number, height: number, waits: readonly number[], milliseconds: number): void {
        const { eye, forward, fov, player, sky: { key } } = scene, n = this.numbers;
        const flat = Math.hypot(forward.x, forward.z), tall = Math.tan(fov / 2), aspect = width / height, pixel = 2 * tall / height;
        /* A picture that looks down or up is wider at one of its ends */
        const half = this.on && flat > STEEP ? Math.min(1.5, Math.atan(tall * aspect / Math.max(0.2, flat - Math.abs(forward.y) * tall)) + 0.03) : 0;
        n[0] = eye.x; n[1] = eye.y; n[2] = eye.z; n[3] = Math.atan2(forward.x, forward.z);
        n[4] = key.x; n[5] = this.on ? key.y : 0; n[6] = key.z; n[7] = half;
        n[8] = player.x; n[9] = player.y; n[10] = player.z;
        this.wait(scene, waits, milliseconds);
        n[16] = this.occluders.count; n[17] = pixel; n[18] = Math.min(2, Math.max(0.5, pixel / PIXEL));
        this.gpu.device.queue.writeBuffer(this.look, 0, n);
    }

    /* A cascade that is kept is seen from where the eye and the player are by then: how far they go, how much the eye turns */
    private wait({ eye, player, cut }: Scene, waits: readonly number[], milliseconds: number): void {
        const n = this.numbers, { from, speed } = this, last = Math.min(0.1, Math.max(0.004, milliseconds / 1000)), frame = Math.max(last, this.before);
        const ran = cut ? UNKNOWN : apart(player, from.player) / last, flew = cut ? UNKNOWN : apart(eye, from.eye) / last, arm = apart(eye, player);
        for (let i = 0; i < 4; i++) {
            /* One that is drawn at each frame waits for nothing */
            const time = waits[i] > 1 ? waits[i] * frame : 0, turns = TURNING * time, goes = Math.max(speed.player, ran) * time;
            if (i == 1 || i == 2) n[11 + i] = CASCADE_RADII[i - 1] * SURE - goes;
            n[20 + i] = turns;
            n[24 + i] = Math.max(Math.max(speed.eye, flew) * time, goes + turns * arm) * (1 + turns);
        }
        speed.player = ran; speed.eye = flew;
        this.before = last;
        keep(from.eye, eye); keep(from.player, player);
    }

    find(pass: GPUComputePassEncoder): void {
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.group);
        pass.dispatchWorkgroups(RAYS / 32);
    }
}
