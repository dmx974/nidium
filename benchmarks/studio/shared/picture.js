/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The picture of the screen, with WebGPU: a million particles (SIMULATE, DOTS), the 256 spectra one behind the
    other (RIDGES), an eye diagram (EYE), and the glow of all of it (BLUR, SHOW).

        const picture = await createPicture(gpu, context, size)        size: { width, height }, in pixels
        picture.draw(frame, levels, loudness)                          levels: the bands of every track
*/

import { BANDS } from "../../audio/shared/bands.js";
import { TRACKS } from "../../audio/shared/session.js";
import { numberOption } from "../../shared/options.js";
import { PICTURE } from "./layout.js";
import { BLUR, DOTS, EYE, RIDGES, SHOW, SIMULATE } from "./shaders.js";

export const PARTICLES = numberOption("particles", 1 << 20);
const TRACES = 600, STEPS = 72;
const LIGHT = "rgba16float";
/* The quadrants of the picture, in points: the third one has text (instrument.js) */
const CONSTELLATION = { x: 0, y: 0, width: 466, height: 254 };
const SPECTRA = { x: 474, y: 0, width: 462, height: 254 };
const NUMBERS = { x: 0, y: 262, width: 466, height: 222 };
const EYES = { x: 474, y: 262, width: 462, height: 222 };

const ADDED = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };

export async function createPicture(gpu, context, { width, height }) {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    const device = await adapter.requestDevice();
    const format = gpu.getPreferredCanvasFormat();
    const ratio = width / PICTURE.width;
    context.configure({ device, format, alphaMode: "opaque" });

    const { queue } = device;
    const usage = GPUBufferUsage;
    const buffer = (size, how) => device.createBuffer({ size, usage: how | usage.COPY_DST });

    /* {{{ Buffers */
    const levels = buffer(TRACKS * BANDS * 4, usage.STORAGE);
    const particles = buffer(PARTICLES * 16, usage.STORAGE);
    const start = new Float32Array(PARTICLES * 4);
    for (let i = 0; i < PARTICLES; i++) {
        start[i * 4] = Math.random() * 2 - 1;
        start[i * 4 + 1] = Math.random() * 2 - 1;
    }
    queue.writeBuffer(particles, 0, start);

    /* What the programs know of the frame, for each quadrant */
    const views = [CONSTELLATION, SPECTRA, EYES].map((pane) => ({ pane, uniform: buffer(32, usage.UNIFORM), values: new ArrayBuffer(32) }));
    const screen = buffer(16, usage.UNIFORM);
    queue.writeBuffer(screen, 0, new Float32Array([width, height, ratio, 0]));
    /* }}} */

    /* {{{ Programs: all of them are compiled together */
    const module = (code, label) => device.createShaderModule({ code, label });
    const drawn = (code, label, topology, target) => {
        const program = module(code, label);
        return device.createRenderPipelineAsync({
            label, layout: "auto", vertex: { module: program }, fragment: { module: program, targets: [target] }, primitive: { topology }
        });
    };
    const [simulate, dots, ridges, eye, blur, show] = await Promise.all([
        device.createComputePipelineAsync({ label: "simulate", layout: "auto", compute: { module: module(SIMULATE, "simulate") } }),
        drawn(DOTS, "dots", "point-list", { format: LIGHT, blend: ADDED }),
        drawn(RIDGES, "ridges", "triangle-strip", { format: LIGHT }),
        drawn(EYE, "eye", "line-strip", { format: LIGHT, blend: ADDED }),
        drawn(BLUR, "blur", "triangle-list", { format: LIGHT }),
        drawn(SHOW([CONSTELLATION, SPECTRA, NUMBERS, EYES]), "show", "triangle-list", { format })
    ]);
    /* }}} */

    /* {{{ What they are given */
    const group = (pipeline, resources) => device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0), entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource }))
    });
    const texture = (scale) => device.createTexture({
        size: [Math.ceil(width / scale), Math.ceil(height / scale)], format: LIGHT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    }).createView();
    const light = texture(1), halfway = texture(3), glow = texture(3);
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const way = (x, y) => {
        const step = buffer(16, usage.UNIFORM);
        queue.writeBuffer(step, 0, new Float32Array([x * 3 / width, y * 3 / height, 0, 0]));
        return { buffer: step };
    };

    const [first, second, third] = views.map(({ uniform }) => ({ buffer: uniform }));
    const all = { buffer: levels }, moving = { buffer: particles };
    const simulated = group(simulate, { 0: first, 1: all, 2: moving });
    const scenes = [
        { view: views[0], pipeline: dots, given: group(dots, { 0: first, 2: moving }), vertices: PARTICLES, instances: 1 },
        { view: views[1], pipeline: ridges, given: group(ridges, { 0: second, 1: all }), vertices: (2 * BANDS - 1) * 2, instances: TRACKS },
        { view: views[2], pipeline: eye, given: group(eye, { 0: third, 1: all }), vertices: STEPS, instances: TRACES }
    ];
    const across = group(blur, { 0: sampler, 1: light, 2: way(1, 0) });
    const along = group(blur, { 0: sampler, 1: halfway, 2: way(0, 1) });
    const shown = group(show, { 0: sampler, 1: light, 2: glow, 3: { buffer: screen } });
    /* }}} */

    function whole(encoder, view, pipeline, given) {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, given);
        pass.draw(3);
        pass.end();
    }

    return {
        draw(frame, bands, loudness) {
            queue.writeBuffer(levels, 0, bands);
            for (const { pane, uniform, values } of views) {
                const floats = new Float32Array(values);
                floats[0] = pane.width * ratio;
                floats[1] = pane.height * ratio;
                floats[2] = ratio;
                new Uint32Array(values)[3] = frame;
                floats[4] = loudness;
                /* As bright with any number of particles, and with any number of pixels */
                floats[5] = 0.022 * (1 << 20) / PARTICLES * ratio * ratio;
                queue.writeBuffer(uniform, 0, values);
            }

            const encoder = device.createCommandEncoder();
            const compute = encoder.beginComputePass();
            compute.setPipeline(simulate);
            compute.setBindGroup(0, simulated);
            compute.dispatchWorkgroups(Math.ceil(PARTICLES / 256));
            compute.end();

            const pass = encoder.beginRenderPass({ colorAttachments: [{ view: light, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
            for (const { view: { pane }, pipeline, given, vertices, instances } of scenes) {
                const place = [pane.x, pane.y, pane.width, pane.height].map((value) => Math.round(value * ratio));
                pass.setViewport(...place, 0, 1);
                pass.setScissorRect(...place);
                pass.setPipeline(pipeline);
                pass.setBindGroup(0, given);
                pass.draw(vertices, instances);
            }
            pass.end();

            whole(encoder, halfway, blur, across);
            whole(encoder, glow, blur, along);
            whole(encoder, context.getCurrentTexture().createView(), show, shown);
            queue.submit([encoder.finish()]);
        }
    };
}
