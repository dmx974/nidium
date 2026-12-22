/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The programs of the picture (picture.js), in WGSL: the same text for nidium and for the browser */

import { TRACKS } from "../../audio/shared/session.js";
import { BANDS } from "../../audio/shared/bands.js";

const VIEW = `
struct View { size: vec2f, ratio: f32, frame: u32, loudness: f32, dot: f32, unused: vec2f };
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> levels: array<f32>;

const TRACKS = ${TRACKS}u;
const BANDS = ${BANDS}u;

fn scramble(seed: u32) -> u32 {
    let state = seed * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}
fn chance(seed: u32) -> f32 { return f32(scramble(seed) >> 8u) / 16777216.0; }
`;

/*
    A million particles go from one of the 16 symbols to another, each pushed away from its symbol by the level
    of one band of one track: the louder the session, the wider the symbols.
*/
export const SIMULATE = `${VIEW}
struct Particle { place: vec2f, speed: vec2f };
@group(0) @binding(2) var<storage, read_write> particles: array<Particle>;

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u) {
    let index = id.x;
    if (index >= arrayLength(&particles)) { return; }
    var particle = particles[index];

    let level = levels[(index % TRACKS) * BANDS + (index / TRACKS) % BANDS];
    let turn = (view.frame + scramble(index) % 420u) / 420u;
    let symbol = scramble(index ^ (turn * 7919u)) % 16u;
    let place = (vec2f(f32(symbol % 4u), f32(symbol / 4u)) - 1.5) * 0.44;

    let away = particle.place - place;
    let far = length(away);
    let push = vec2f(chance(index * 2u + view.frame * 6007u), chance(index * 2u + 1u + view.frame * 7001u)) - 0.5;
    particle.speed = particle.speed * 0.90 - away * 0.012 + vec2f(-away.y, away.x) * 0.007 * smoothstep(0.02, 0.3, far) + push * (0.0045 + 0.016 * level);
    particle.place += particle.speed;
    particles[index] = particle;
}
`;

export const DOTS = `${VIEW}
struct Particle { place: vec2f, speed: vec2f };
@group(0) @binding(2) var<storage, read> particles: array<Particle>;

struct Dot { @builtin(position) position: vec4f, @location(0) light: vec3f };

@vertex fn vertex(@builtin(vertex_index) index: u32) -> Dot {
    let particle = particles[index];
    let fast = clamp(length(particle.speed) * 46.0, 0.0, 1.0);
    var dot: Dot;
    dot.position = vec4f(particle.place.x * view.size.y / view.size.x * 1.12, particle.place.y * 1.12 - 0.02, 0.0, 1.0);
    dot.light = mix(vec3f(1.0, 0.12, 0.05), vec3f(1.0, 0.55, 0.12), fast) * mix(1.0, 0.35, fast) * view.dot;
    return dot;
}

@fragment fn fragment(dot: Dot) -> @location(0) vec4f { return vec4f(dot.light, 1.0); }
`;

/* The spectra of the tracks, one behind the other: each one is a strip whose top is the line, and hides what is behind it */
export const RIDGES = `${VIEW}
struct Ridge { @builtin(position) position: vec4f, @location(0) below: f32, @location(1) level: f32, @location(2) near: f32 };

@vertex fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) line: u32) -> Ridge {
    let track = TRACKS - 1u - line;
    let column = index / 2u;
    let across = f32(column) / f32(2u * BANDS - 2u);
    let band = column / 2u;
    let first = levels[track * BANDS + band];
    let level = select(first, (first + levels[track * BANDS + min(band + 1u, BANDS - 1u)]) * 0.5, column % 2u == 1u);

    let deep = f32(track) / f32(TRACKS);
    let scale = 1.0 / (1.0 + deep * 1.25);
    let ground = -0.94 + 1.52 * (1.0 - scale) / (1.0 - 1.0 / 2.25);
    let height = level * level * 0.95 * scale;

    var ridge: Ridge;
    let top = index % 2u == 0u;
    ridge.position = vec4f((across * 2.0 - 1.0) * 0.97 * scale, ground + select(-0.03, height, top), 0.0, 1.0);
    ridge.below = select(height + 0.03, 0.0, top) * view.size.y * 0.5;
    ridge.level = level;
    ridge.near = 1.0 - deep;
    return ridge;
}

@fragment fn fragment(ridge: Ridge) -> @location(0) vec4f {
    let slope = max(length(vec2f(dpdx(ridge.below), dpdy(ridge.below))), 0.001);
    let line = 1.0 - smoothstep(0.2, 1.5 * view.ratio, ridge.below / slope);
    let ink = mix(vec3f(0.55, 0.06, 0.62), vec3f(1.0, 0.32, 0.86), ridge.level) + vec3f(1.0, 0.75, 0.55) * pow(ridge.level, 5.0);
    let light = ink * line * (0.22 + 0.95 * ridge.near) * (0.12 + 1.8 * ridge.level);
    return vec4f(light + ink * 0.06 * ridge.level * exp(-ridge.below * 0.06 / view.ratio), 1.0);
}
`;

/* 600 traces of a signal of four levels through its filter, over two symbols: they leave the eyes open */
export const EYE = `${VIEW}
const STEPS = 72u;
struct Trace { @builtin(position) position: vec4f, @location(0) light: f32 };

fn pulse(t: f32) -> f32 {
    let x = 3.14159265 * t;
    let wave = select(sin(x) / x, 1.0, abs(t) < 0.001);
    let roll = 0.7 * t;
    return wave * cos(x * 0.35) / max(1.0 - roll * roll, 0.05);
}

@vertex fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) trace: u32) -> Trace {
    let time = f32(index) / f32(STEPS - 1u) * 2.0;
    let life = view.frame / 3u + trace;
    let level = levels[(life % TRACKS) * BANDS + trace % BANDS];
    var value = 0.0;
    for (var symbol = 0u; symbol < 9u; symbol++) {
        let sent = (f32(scramble(life * 131u + symbol) % 4u) - 1.5) / 1.5;
        value += sent * pulse(time - f32(symbol) + 3.5);
    }
    value += (chance(life * 977u) - 0.5) * 0.12 * (0.3 + level);

    var point: Trace;
    point.position = vec4f(time - 1.0, value * 0.62 - 0.05, 0.0, 1.0);
    point.light = 0.035 + 0.12 * level;
    return point;
}

@fragment fn fragment(point: Trace) -> @location(0) vec4f {
    return vec4f(vec3f(0.10, 1.0, 0.22) * point.light, 1.0);
}
`;

const WHOLE = `
struct Corner { @builtin(position) position: vec4f, @location(0) at: vec2f };
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Corner {
    let at = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    var corner: Corner;
    corner.position = vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
    corner.at = at;
    return corner;
}
@group(0) @binding(0) var smooth_sampler: sampler;
@group(0) @binding(1) var light: texture_2d<f32>;
`;

/* The glow of the screen: what is bright, spread along x then along y in a smaller picture */
export const BLUR = `${WHOLE}
struct Way { step: vec2f, unused: vec2f };
@group(0) @binding(2) var<uniform> way: Way;

@fragment fn fragment(corner: Corner) -> @location(0) vec4f {
    var sum = textureSampleLevel(light, smooth_sampler, corner.at, 0.0).rgb * 0.16;
    sum += (textureSampleLevel(light, smooth_sampler, corner.at + way.step * 1.4, 0.0).rgb + textureSampleLevel(light, smooth_sampler, corner.at - way.step * 1.4, 0.0).rgb) * 0.15;
    sum += (textureSampleLevel(light, smooth_sampler, corner.at + way.step * 3.3, 0.0).rgb + textureSampleLevel(light, smooth_sampler, corner.at - way.step * 3.3, 0.0).rgb) * 0.12;
    sum += (textureSampleLevel(light, smooth_sampler, corner.at + way.step * 5.2, 0.0).rgb + textureSampleLevel(light, smooth_sampler, corner.at - way.step * 5.2, 0.0).rgb) * 0.09;
    sum += (textureSampleLevel(light, smooth_sampler, corner.at + way.step * 7.1, 0.0).rgb + textureSampleLevel(light, smooth_sampler, corner.at - way.step * 7.1, 0.0).rgb) * 0.06;
    return vec4f(sum, 1.0);
}
`;

/* The light and its glow on the glass, with the frame and the graduations of each quadrant */
export const SHOW = (panes) => `${WHOLE}
@group(0) @binding(2) var glow: texture_2d<f32>;
struct Screen { size: vec2f, ratio: f32, unused: f32 };
@group(0) @binding(3) var<uniform> screen: Screen;

fn frame(at: vec2f, pane: vec4f, parts: vec2f) -> f32 {
    let inside = at - pane.xy;
    if (any(inside < vec2f(0.0)) || any(inside > pane.zw)) { return 0.0; }
    let edge = min(min(inside.x, inside.y), min(pane.z - inside.x, pane.w - inside.y));
    let cell = pane.zw / parts;
    let near = abs(fract(inside / cell + 0.5) - 0.5) * cell;
    let dotted = step(0.5, fract((inside.x + inside.y) / 4.0));
    return max(1.0 - smoothstep(0.4, 1.1, edge), (1.0 - smoothstep(0.2, 0.8, min(near.x, near.y))) * dotted * 0.35);
}

@fragment fn fragment(corner: Corner) -> @location(0) vec4f {
    let at = corner.at * screen.size / screen.ratio;
    var color = textureSampleLevel(light, smooth_sampler, corner.at, 0.0).rgb + textureSampleLevel(glow, smooth_sampler, corner.at, 0.0).rgb * 0.9;
    color = 1.0 - exp(-color * 1.25);
    var lines = 0.0;
${panes.map(({ x, y, width, height }) => `    lines = max(lines, frame(at, vec4f(${[x, y, width, height].map((n) => n.toFixed(1)).join(", ")}), vec2f(10.0, 8.0)));`).join("\n")}
    color = vec3f(0.012, 0.014, 0.018) + color + vec3f(0.42, 0.45, 0.50) * lines * 0.5 * (1.0 - min(1.0, max(color.r, max(color.g, color.b))));
    return vec4f(color, 1.0);
}
`;
