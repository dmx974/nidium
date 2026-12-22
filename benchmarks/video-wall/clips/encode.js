/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The page make.js opens: draws each clip and encodes it with the encoder of the browser (WebCodecs) */

import { CLIP } from "../shared/clip.js";
import { mp4 } from "./mp4.js";
import { sceneOf } from "./scenes.js";

const { width, height, rate, frames, keyEvery } = CLIP;

function painter(clip) {
    const canvas = new OffscreenCanvas(width, height), gl = canvas.getContext("webgl2");
    const { source, seed } = sceneOf(clip);
    const program = gl.createProgram();

    for (const [type, text] of [[gl.VERTEX_SHADER, "#version 300 es\nin vec2 at; void main() { gl_Position = vec4(at, 0, 1); }"], [gl.FRAGMENT_SHADER, source]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(gl.getAttribLocation(program, "at"), 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(program, "size"), width, height);
    gl.uniform1f(gl.getUniformLocation(program, "seed"), seed);
    const time = gl.getUniformLocation(program, "time");

    return (seconds) => {
        gl.uniform1f(time, seconds);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return canvas;
    };
}

/* The number of the clip and the time of the picture, in it: what is synchronized is seen */
function label(context, clip, frame) {
    const two = (value) => String(value).padStart(2, "0");
    context.fillStyle = "rgba(0, 0, 0, 0.45)";
    context.fillRect(28, height - 92, 330, 64);
    context.fillStyle = "#fff";
    context.font = "600 44px Consolas, Menlo, monospace";
    context.fillText(`${two(clip + 1)}  ${two(Math.floor(frame / rate))}:${two(frame % rate)}`, 44, height - 44);
    context.fillStyle = "#ffcf3f";
    context.fillRect(0, height - 10, width * (frame + 1) / frames, 10);
}

async function encode(clip) {
    const paint = painter(clip), samples = [];
    const picture = new OffscreenCanvas(width, height), context = picture.getContext("2d", { alpha: false });
    let avcc = null, failed = null;

    const encoder = new VideoEncoder({
        output(chunk, { decoderConfig }) {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            samples.push({ data, key: chunk.type === "key" });
            if (decoderConfig?.description) avcc = new Uint8Array(decoderConfig.description);
        },
        error(error) { failed = error; }
    });
    encoder.configure({ codec: "avc1.640028", width, height, framerate: rate, bitrate: CLIP.bitrate, latencyMode: "quality", avc: { format: "avc" } });

    for (let frame = 0; frame < frames && !failed; frame++) {
        context.drawImage(paint(frame / rate), 0, 0);
        label(context, clip, frame);
        const video = new VideoFrame(picture, { timestamp: Math.round(frame * 1e6 / rate), duration: Math.round(1e6 / rate) });
        encoder.encode(video, { keyFrame: frame % keyEvery === 0 });
        video.close();
        while (encoder.encodeQueueSize > 8) await new Promise((next) => encoder.addEventListener("dequeue", next, { once: true }));
    }
    await encoder.flush();
    encoder.close();
    if (failed) throw failed;

    return new Blob(mp4({ width, height, rate, avcc, samples }));
}

const send = (path, body) => fetch(path, { method: "POST", body });

try {
    for (const clip of new URLSearchParams(location.search).get("clips").split(",").map(Number)) {
        await send(`/clip/${clip}`, await encode(clip));
    }
    await send("/done", "");
} catch (error) {
    await send("/failed", String(error?.stack ?? error));
}
