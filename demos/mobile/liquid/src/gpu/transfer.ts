/*
 * Moves what a world has in a texture to another one, of another size: the window was resized, or the phone was
 * turned a quarter (the picture then stays where it is in the hand).
 */
import type { Turn } from "../worlds/world.ts";
import type { Gpu } from "./device.ts";

const TRANSFER = `
@group(0) @binding(0) var before : texture_2d<f32>;
@group(0) @binding(1) var smp : sampler;
override TURN = 0; override ARROWS = 0;
fn was(uv : vec2f) -> vec2f {
    if (TURN == 1) { return vec2f(1.0 - uv.y, uv.x); }
    if (TURN == 2) { return vec2f(uv.y, 1.0 - uv.x); }
    return uv;
}
@fragment fn transfer(s : Screen) -> @location(0) vec4f {
    var c = textureSampleLevel(before, smp, was(s.uv), 0.0);
    if (ARROWS == 1 && TURN == 1) { c = vec4f(c.y, -c.x, c.zw); }
    if (ARROWS == 1 && TURN == 2) { c = vec4f(-c.y, c.x, c.zw); }
    return c;
}
`;

const TURNS = [0, 1, 2] as const;

export class Transfer {
    static async create(gpu: Gpu): Promise<Transfer> {
        const module = gpu.module("transfer", TRANSFER);
        const make = (ARROWS: number): Promise<GPURenderPipeline[]> => Promise.all(TURNS.map((TURN) =>
            gpu.render(module, "transfer", { format: "rgba16float" }, { constants: { TURN, ARROWS } })));
        return new Transfer(gpu, await make(0), await make(1));
    }

    private constructor(private readonly gpu: Gpu, private readonly plain: GPURenderPipeline[], private readonly arrows: GPURenderPipeline[]) {}

    /** |arrows|: the first two numbers are a direction, which turns with the phone */
    move(encoder: GPUCommandEncoder, before: GPUTexture, after: GPUTexture, turn: Turn, arrows = false): void {
        const { gpu } = this, pipeline = (arrows ? this.arrows : this.plain)[turn];
        gpu.fill(encoder, gpu.target(after), pipeline, gpu.bind(pipeline, { 0: before, 1: gpu.linear }));
    }
}
