/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The spectra on the screen: one draw of WebGL 2, the same in both versions. The bands of every track are
    the pixels of a texture, 48 by the number of tracks: their level, and the peak that falls slowly.
*/

import { BINS, RATE, TRACKS } from "./session.js";

const BANDS = 48;
const LOWEST = -80, HIGHEST = -32;

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 place;
void main() { place = vec2(corner.x, 1.0 - corner.y); gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D levels;
uniform vec2 size;
uniform vec2 grid;
uniform float tracks;
in vec2 place;
out vec4 color;

void main() {
    vec2 at = place * grid;
    vec2 cell = floor(at), inside = fract(at);
    vec2 tile = size / grid, px = inside * tile;
    float track = cell.y * grid.x + cell.x;
    vec3 ground = vec3(0.027, 0.032, 0.040);
    vec2 margin = vec2(3.0);
    vec2 screen = (px - margin) / (tile - 2.0 * margin);
    float corner = length(max(abs(px - tile * 0.5) - (tile * 0.5 - margin - 5.0), 0.0)) - 5.0;
    float glass = 1.0 - smoothstep(-0.7, 0.7, corner);

    if (track >= tracks || glass <= 0.0) { color = vec4(ground, 1.0); return; }

    vec3 lit = vec3(0.043, 0.054, 0.068) + 0.02 * (1.0 - screen.y);
    float band = clamp(screen.x * ${BANDS}.0, 0.0, ${BANDS - 1}.0);
    vec2 value = texelFetch(levels, ivec2(int(band), int(track)), 0).rg;
    float height = 1.0 - screen.y;
    float bar = smoothstep(0.08, 0.2, fract(band)) * (1.0 - smoothstep(0.8, 0.92, fract(band)));
    float row = smoothstep(0.1, 0.3, fract(height * 14.0));
    vec3 ink = mix(vec3(0.10, 0.78, 0.95), vec3(0.45, 0.95, 0.42), smoothstep(0.1, 0.5, height));
    ink = mix(ink, vec3(1.0, 0.72, 0.18), smoothstep(0.5, 0.75, height));
    ink = mix(ink, vec3(1.0, 0.24, 0.20), smoothstep(0.78, 0.95, height));

    float on = step(height, value.r);
    lit += ink * bar * row * mix(0.05, 0.95, on);
    lit += ink * 0.10 * smoothstep(0.35, 0.0, abs(height - value.r)) * step(0.02, value.r);
    lit += ink * bar * 0.9 * (1.0 - smoothstep(0.008, 0.028, abs(height - value.g))) * step(0.02, value.g);
    /* The reflection of the room on the glass */
    lit += 0.05 * smoothstep(0.02, 0.0, screen.y - 0.42 + screen.x * 0.35);
    color = vec4(mix(ground, lit, glass), 1.0);
}`;

/* The bins of each band, from 40 Hz to 18 kHz, and at least one */
const EDGES = Array.from({ length: BANDS + 1 }, (_, band) => 40 * (18000 / 40) ** (band / BANDS) / (RATE / 2) * BINS);
const FROM = Int32Array.from({ length: BANDS }, (_, band) => Math.floor(EDGES[band]));
const TO = Int32Array.from({ length: BANDS }, (_, band) => Math.min(BINS, Math.max(FROM[band] + 1, Math.floor(EDGES[band + 1]))));

export function createView(gl, width, height) {
    const columns = Math.ceil(Math.sqrt(TRACKS)), rows = Math.ceil(TRACKS / columns);
    const pixels = new Uint8Array(BANDS * TRACKS * 2);
    const program = gl.createProgram();

    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8, BANDS, TRACKS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    gl.uniform1i(gl.getUniformLocation(program, "levels"), 0);
    gl.uniform2f(gl.getUniformLocation(program, "size"), width, height);
    gl.uniform2f(gl.getUniformLocation(program, "grid"), columns, rows);
    gl.uniform1f(gl.getUniformLocation(program, "tracks"), TRACKS);

    return {
        /* |spectrum|: the bins of |track|, in dB */
        set(track, spectrum) {
            let at = track * BANDS * 2;
            for (let band = 0; band < BANDS; band++, at += 2) {
                let most = LOWEST;
                for (let bin = FROM[band]; bin < TO[band]; bin++) if (spectrum[bin] > most) most = spectrum[bin];
                const level = Math.min(255, (most - LOWEST) / (HIGHEST - LOWEST) * 255);
                pixels[at] = level;
                pixels[at + 1] = Math.max(level, pixels[at + 1] - 1);
            }
        },
        draw() {
            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BANDS, TRACKS, gl.RG, gl.UNSIGNED_BYTE, pixels);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    };
}
