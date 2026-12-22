/*
 * The pipelines of the scene. The same mesh is drawn for the eye (color, normal, movement, albedo), for the shadows (depth
 * alone) and for the environment (color alone).
 */
import { DEPTH, HDR } from "./gpu.ts";
import type { Gpu } from "./gpu.ts";

/* What the eye's pass writes */
export const NORMALS: GPUTextureFormat = "rgba8unorm", VELOCITY: GPUTextureFormat = "rg16float", BASE: GPUTextureFormat = "rgba8unorm";

export enum Target { Eye, Environment, Shadow, Blend }

export interface PipelineSpec {
    readonly label: string;
    readonly code: string;
    readonly target: Target;
    readonly layouts: readonly GPUBindGroupLayout[];
    readonly vertex?: string;
    readonly fragment?: string;
    readonly buffers?: readonly GPUVertexBufferLayout[];
    readonly cull?: GPUCullMode;
    /* The sky and the ground are behind everything: drawn last, where nothing was */
    readonly behind?: boolean;
    readonly strip?: boolean;
}

/* The first pipeline of each shader. Asked together, the ones that share it would each have it compiled: they wait */
const firsts = new WeakMap<GPUShaderModule, Map<string, Promise<unknown>>>();

function once<T>(module: GPUShaderModule, entry: string, make: () => Promise<T>): Promise<T> {
    let made = firsts.get(module);
    if (!made) firsts.set(module, made = new Map());
    const first = made.get(entry);
    if (first) return first.then(make, make);
    const pipeline = make();
    made.set(entry, pipeline);
    return pipeline;
}

export function scenePipeline(gpu: Gpu, spec: PipelineSpec): Promise<GPURenderPipeline> {
    const { device } = gpu, module = gpu.module(spec.code, spec.label), { target } = spec;
    const blend: GPUBlendState = {
        color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "zero", dstFactor: "one" }
    };
    const targets: Record<Target, GPUColorTargetState[]> = {
        [Target.Eye]: [{ format: HDR }, { format: NORMALS }, { format: VELOCITY }, { format: BASE }],
        [Target.Environment]: [{ format: HDR }],
        [Target.Shadow]: [],
        [Target.Blend]: [{ format: HDR, blend }]
    };
    const entry = spec.fragment || (target == Target.Environment ? "env" : "fs");
    return gpu.count(once(module, `${target} ${entry}`, () => device.createRenderPipelineAsync({
        label: spec.label,
        layout: device.createPipelineLayout({ bindGroupLayouts: [...spec.layouts] }),
        vertex: { module, entryPoint: spec.vertex || "vs", buffers: [...(spec.buffers || [])] },
        fragment: target == Target.Shadow && !spec.fragment ? undefined : { module, entryPoint: entry, targets: targets[target] },
        primitive: {
            topology: spec.strip ? "triangle-strip" : "triangle-list", cullMode: spec.cull || "none",
            /* The faces of a cube are mirrored */
            frontFace: target == Target.Environment ? "cw" : "ccw"
        },
        depthStencil: target == Target.Shadow
            ? { format: DEPTH, depthWriteEnabled: true, depthCompare: "less", depthBias: 1, depthBiasSlopeScale: 1.6 }
            : { format: DEPTH, depthWriteEnabled: target != Target.Blend && !spec.behind, depthCompare: spec.behind ? "greater-equal" : "greater" }
    })));
}
