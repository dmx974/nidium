/*
 * What the last pass is told (the U of src/gpu/shaders/final.ts): the minimap, where the sun is, how the camera is set.
 */
import type { Gpu } from "./gpu.ts";
import { gradeOf } from "./grade.ts";
import type { Grade } from "./grade.ts";
import { BLIPS } from "./limits.ts";
import type { Scene } from "./scene.ts";

/* How the picture is shown */
export interface Shown {
    pixelRatio: number;
    minimap: boolean;
    /* How much sharper it's made */
    sharpen: number;
    /* Left of it, what was drawn before the reconstruction: 0 to 1, -1 without */
    split: number;
}

const HEAD = 32;
const FLOATS = HEAD + BLIPS * 8;

export class Composite {
    readonly uniform: GPUBuffer;
    private readonly numbers = new Float32Array(FLOATS);
    private readonly grade: Grade = { red: 1, green: 1, blue: 1, contrast: 1, black: 0, bloom: 0, grain: 0, saturation: 1 };

    constructor(private readonly gpu: Gpu) {
        this.uniform = gpu.uniform("composite", FLOATS);
    }

    send(frame: Scene, aspect: number, shown: Shown): void {
        const n = this.numbers, { minimap: m, lens } = frame, ratio = shown.pixelRatio, width = shown.minimap ? m.width * ratio : 0, { grade } = this;
        n[0] = m.x * ratio; n[1] = m.y * ratio; n[2] = width; n[3] = width;
        n[4] = frame.player.x; n[5] = frame.player.z; n[6] = m.metersPerPoint / ratio; n[7] = m.turn;
        this.placeSun(frame, aspect);
        gradeOf(grade, frame.sky);
        n[12] = m.blipCount; n[13] = frame.fade; n[14] = frame.saturation * grade.saturation; n[15] = m.searchRadius;
        n[16] = grade.red; n[17] = grade.green; n[18] = grade.blue; n[19] = grade.contrast;
        n[20] = grade.black; n[21] = grade.bloom; n[22] = grade.grain; n[23] = shown.sharpen;
        n[24] = lens.aperture; n[25] = lens.look; n[26] = lens.lookAmount; n[27] = lens.hurt;
        n[28] = shown.split;
        n.set(m.blips, HEAD);
        this.gpu.device.queue.writeBuffer(this.uniform, 0, n);
    }

    /* Where the sun is in the picture, and how much its light streaks */
    private placeSun(frame: Scene, aspect: number): void {
        const n = this.numbers, { sky, forward } = frame, facing = forward.x * sky.sun.x + forward.y * sky.sun.y + forward.z * sky.sun.z;
        n[10] = 0;
        if (facing <= 0.1 || sky.sun.y <= -0.02) return;
        const f = 1 / Math.tan(frame.fov / 2), flat = Math.sqrt(1 - forward.y * forward.y) || 1e-3;
        const sideways = (-forward.z * sky.sun.x + forward.x * sky.sun.z) / flat, upward = (sky.sun.y - facing * forward.y) / flat;
        n[8] = 0.5 + sideways / facing * f / aspect * 0.5;
        n[9] = 0.5 - upward / facing * f * 0.5;
        n[10] = (1 - sky.clouds * 0.8) * Math.min(1, facing * 1.5);
    }
}
