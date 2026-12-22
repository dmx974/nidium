/* Every pipeline of the picture, made once */

import { SOLIDS } from "./shaders/solids.ts";
import { MARBLE } from "./shaders/marble.ts";
import { EFFECTS } from "./shaders/effects.ts";
import { SKY, BACKGROUND } from "./shaders/sky.ts";
import { POST } from "./shaders/post.ts";

export const HDR = "rgba16float", SAMPLES = 4;

export type Pipelines = ReturnType<typeof createPipelines>;

const attribute = (format: GPUVertexFormat, offset: number, shaderLocation: number) => ({ format, offset, shaderLocation });

/* |count| vec4 of an instance, from the location |first| */
const instances = (count: number, first = 0): GPUVertexBufferLayout => ({
    arrayStride: count * 16,
    stepMode: "instance",
    attributes: Array.from({ length: count }, (_, i) => attribute("float32x4", i * 16, first + i))
});

export function createPipelines(device: GPUDevice, format: GPUTextureFormat) {
    const module = (code: string, label: string) => device.createShaderModule({ code, label });
    const solids = module(SOLIDS, "solids"), marble = module(MARBLE, "marble"), effects = module(EFFECTS, "effects");
    const sky = module(SKY, "sky"), back = module(BACKGROUND, "background"), post = module(POST, "post");

    const boxLayout: GPUVertexBufferLayout[] = [
        { arrayStride: 24, attributes: [attribute("float32x3", 0, 0), attribute("float32x3", 12, 1)] },
        instances(4, 2)
    ];
    const ballLayout: GPUVertexBufferLayout[] = [{ arrayStride: 12, attributes: [attribute("float32x3", 0, 0)] }];
    const depth = (write: boolean, compare: GPUCompareFunction = "less"): GPUDepthStencilState => ({ format: "depth24plus", depthWriteEnabled: write, depthCompare: compare });
    const add: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "zero", dstFactor: "one" } };

    /* A pipeline of the pass of the scene */
    const scene = (mod: GPUShaderModule, vertex: string, fragment: string, buffers: GPUVertexBufferLayout[],
        options: { add?: boolean; strip?: boolean; cull?: "back" } = {}) => device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: vertex, buffers },
        fragment: { module: mod, entryPoint: fragment, targets: [{ format: HDR, blend: options.add ? add : undefined }] },
        primitive: { topology: options.strip ? "triangle-strip" : "triangle-list", cullMode: options.cull ?? "none" },
        depthStencil: depth(!options.add),
        multisample: { count: SAMPLES }
    });
    const shadow = (mod: GPUShaderModule, buffers: GPUVertexBufferLayout[]) => device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: "shadow", buffers },
        primitive: { cullMode: "none" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" }
    });
    /* A pass over a whole target */
    const full = (mod: GPUShaderModule, entryPoint: string, target: GPUTextureFormat, blend?: GPUBlendState, second?: GPUTextureFormat) => device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: "screen" },
        fragment: { module: mod, entryPoint, targets: second ? [{ format: target, blend }, { format: second }] : [{ format: target, blend }] }
    });

    return {
        solid: scene(solids, "vertex", "fragment", boxLayout, { cull: "back" }),
        solidShadow: shadow(solids, boxLayout),
        marble: scene(marble, "vertex", "fragment", ballLayout, { cull: "back" }),
        marbleShadow: shadow(marble, ballLayout),
        ghost: scene(marble, "vertex", "ghost", ballLayout, { add: true, cull: "back" }),
        gem: scene(effects, "crystal", "gem", [ballLayout[0], instances(2, 1)]),
        ring: scene(effects, "ring", "solidColor", [{ arrayStride: 16, attributes: [attribute("float32x4", 0, 0)] }, instances(3, 1)]),
        halo: scene(effects, "halo", "glow", [instances(3)], { add: true, strip: true }),
        spark: scene(effects, "spark", "dot_", [instances(3)], { add: true, strip: true }),
        mote: scene(effects, "mote", "dot_", [], { add: true, strip: true }),
        back: device.createRenderPipeline({
            layout: "auto",
            vertex: { module: back, entryPoint: "screen" },
            fragment: { module: back, entryPoint: "fragment", targets: [{ format: HDR }] },
            depthStencil: depth(false, "less-equal"),
            multisample: { count: SAMPLES }
        }),
        sky: full(sky, "fragment", HDR),
        downScene: full(post, "downScene", HDR, undefined, "r16float"),
        down: full(post, "down", HDR),
        up: full(post, "up", HDR, { color: { srcFactor: "constant", dstFactor: "one-minus-constant" }, alpha: {} }),
        occlusion: full(post, "occlusion", "rgba8unorm"),
        rays: full(post, "rays", HDR),
        composite: full(post, "composite", format)
    };
}

export function bindGroup(device: GPUDevice, pipeline: GPURenderPipeline, ...resources: Array<[number, GPUBindingResource]>): GPUBindGroup {
    return device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: resources.map(([binding, resource]) => ({ binding, resource }))
    });
}
