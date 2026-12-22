/*
 * The water the ink is in: a speed for each cell. A step carries the speeds along themselves, adds the fingers and
 * the eddies the grid would lose, then takes away what would press it (Stam, 1999; Fedkiw, 2001). Whatever the
 * fingers do it can't blow up: nothing is ever more than what was there.
 */
import { TOUCHES } from "../../gpu/common.wgsl.ts";
import { SHARED } from "./shared.wgsl.ts";

const HEAD = `
@group(0) @binding(0) var<uniform> P : Params;
fn inside(c : vec2i) -> vec2i { return clamp(c, vec2i(0), vec2i(P.size.xy) - 1); }
` + SHARED;

export const CARRY = HEAD + `
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var smp : sampler;
@group(0) @binding(3) var speed : texture_2d<f32>;
@group(0) @binding(4) var after : texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var ink : texture_2d<f32>;
fn at(uv : vec2f) -> vec2f { return textureSampleLevel(speed, smp, uv, 0.0).xy; }
fn curl(c : vec2i) -> f32 {
    return 0.5 * (textureLoad(speed, inside(c + vec2i(1, 0)), 0).y - textureLoad(speed, inside(c - vec2i(1, 0)), 0).y
        - textureLoad(speed, inside(c + vec2i(0, 1)), 0).x + textureLoad(speed, inside(c - vec2i(0, 1)), 0).x);
}
@compute @workgroup_size(8, 8) fn carry(@builtin(global_invocation_id) id : vec3u) {
    let c = vec2i(id.xy);
    if (any(c >= vec2i(P.size.xy))) { return; }
    let dt = P.flow.x;
    let uv = (vec2f(c) + 0.5) / P.size.xy;
    let small = min(P.size.x, P.size.y);
    // Half a step back, then a whole one with the speed found there
    let middle = at(uv - at(uv) * dt * 0.5 / P.size.xy);
    var v = at(uv - middle * dt / P.size.xy);

    let w = curl(c);
    let slope = 0.5 * vec2f(abs(curl(c + vec2i(1, 0))) - abs(curl(c - vec2i(1, 0))), abs(curl(c + vec2i(0, 1))) - abs(curl(c - vec2i(0, 1))));
    v += P.flow.z * dt * w * vec2f(slope.y, -slope.x) / (length(slope) + 0.02);

    // A slow wandering, so that nothing is ever quite still, and what the ink does by itself
    let q = uv * aspect() * 2.1; let time = F.clock.x * 0.07;
    let e = 0.05;
    let n0 = fbm2(q + time); let nx = fbm2(q + vec2f(e, 0) + time); let ny = fbm2(q + vec2f(0, e) + time);
    v += vec2f(ny - n0, n0 - nx) / e * P.dye.w * small * dt;
    v += P.dye.yz * small * dt;
    v.y -= P.flow.w * small * dt * min(textureSampleLevel(ink, smp, uv, 0.0).w, 3.0);

    for (var i = 0; i < ${TOUCHES}; i++) {
        let t = F.touch[i];
        if (t.flow.z < 0.004) { continue; }
        let k = stroke(uv, t, P.touch.x * 1.25) * t.flow.z;
        let push = t.flow.xy * P.size.xy;
        v = mix(v, push, sat(k * P.touch.y * dt * 24.0));
        // A finger that comes down pushes the water around it
        let away = (uv - t.at.xy) * aspect();
        v += normalize(away + 1e-5) * k * small * dt * 1.1 * (1.0 - t.flow.z);
    }
    v *= exp(-P.flow.y * dt);
    let most = small * 6.0;
    v *= min(1.0, most / max(length(v), 1.0));
    if (P.touch.w > 0.5 || !(dot(v, v) < 1e12)) { v = vec2f(ny - n0, n0 - nx) / e * small * 0.5 * step(1.5, P.touch.w); }
    textureStore(after, c, vec4f(v, 0, 0));
}
`;

const PRESSURE = HEAD + `
@group(0) @binding(1) var speed : texture_2d<f32>;
@group(0) @binding(2) var pressure : texture_2d<f32>;
/* The water goes on out of the window, where nothing presses it */
fn p(c : vec2i) -> f32 { return select(textureLoad(pressure, inside(c), 0).x, 0.0, any(c != inside(c))); }
`;

/** What comes in a cell more than what goes out is kept with its pressure: a texture less to read */
export const SQUEEZE = PRESSURE + `
@group(0) @binding(3) var after : texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn squeeze(@builtin(global_invocation_id) id : vec3u) {
    let c = vec2i(id.xy);
    if (any(c >= vec2i(P.size.xy))) { return; }
    let gain = textureLoad(speed, inside(c + vec2i(1, 0)), 0).x - textureLoad(speed, inside(c - vec2i(1, 0)), 0).x
        + textureLoad(speed, inside(c + vec2i(0, 1)), 0).y - textureLoad(speed, inside(c - vec2i(0, 1)), 0).y;
    textureStore(after, c, vec4f(p(c) * 0.85, 0.5 * gain, 0, 0));
}
`;

export const RELAX = HEAD + `
@group(0) @binding(1) var before : texture_2d<f32>;
@group(0) @binding(2) var after : texture_storage_2d<rgba32float, write>;
fn p(c : vec2i) -> f32 { return select(textureLoad(before, inside(c), 0).x, 0.0, any(c != inside(c))); }
@compute @workgroup_size(8, 8) fn relax(@builtin(global_invocation_id) id : vec3u) {
    let c = vec2i(id.xy);
    if (any(c >= vec2i(P.size.xy))) { return; }
    let gain = textureLoad(before, c, 0).y;
    let mean = p(c + vec2i(1, 0)) + p(c - vec2i(1, 0)) + p(c + vec2i(0, 1)) + p(c - vec2i(0, 1));
    textureStore(after, c, vec4f((mean - gain) * 0.25, gain, 0, 0));
}
`;

export const RELEASE = PRESSURE + `
@group(0) @binding(3) var after : texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<storage, read_write> counted : array<atomic<u32>>;
@compute @workgroup_size(8, 8) fn release(@builtin(global_invocation_id) id : vec3u) {
    let c = vec2i(id.xy); let last = vec2i(P.size.xy) - 1;
    if (any(c > last)) { return; }
    var v = textureLoad(speed, c, 0).xy - 0.5 * vec2f(p(c + vec2i(1, 0)) - p(c - vec2i(1, 0)), p(c + vec2i(0, 1)) - p(c - vec2i(0, 1)));
    if (!(dot(v, v) < 1e12)) { v = vec2f(0); atomicAdd(&counted[1], 1u); }
    textureStore(after, c, vec4f(v, 0, 0));
    if ((id.x & 7u) == 0u && (id.y & 7u) == 0u) { atomicAdd(&counted[0], u32(min(length(v) / min(P.size.x, P.size.y), 4.0) * 256.0)); }
}
`;

export const INK = HEAD + `
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var smp : sampler;
@group(0) @binding(3) var speed : texture_2d<f32>;
@group(0) @binding(4) var before : texture_2d<f32>;
@group(0) @binding(5) var after : texture_storage_2d<rgba16float, write>;
/* Reads between pixels with a curve that stays sharp (Catmull-Rom in 5 reads), never out of what is around */
fn sharp(uv : vec2f) -> vec4f {
    let size = P.size.zw; let p = uv * size; let c = floor(p - 0.5) + 0.5; let f = p - c;
    let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
    let w12 = w1 + w2; let t0 = (c - 1.0) / size; let t3 = (c + 2.0) / size; let t12 = (c + w2 / w12) / size;
    let middle = textureSampleLevel(before, smp, t12, 0.0);
    var sum = middle * w12.x * w12.y; var weight = w12.x * w12.y;
    sum += textureSampleLevel(before, smp, vec2f(t12.x, t0.y), 0.0) * w12.x * w0.y; weight += w12.x * w0.y;
    sum += textureSampleLevel(before, smp, vec2f(t0.x, t12.y), 0.0) * w0.x * w12.y; weight += w0.x * w12.y;
    sum += textureSampleLevel(before, smp, vec2f(t3.x, t12.y), 0.0) * w3.x * w12.y; weight += w3.x * w12.y;
    sum += textureSampleLevel(before, smp, vec2f(t12.x, t3.y), 0.0) * w12.x * w3.y; weight += w12.x * w3.y;
    let i = vec2i(c - 0.5); let last = vec2i(size) - 1;
    let a = textureLoad(before, clamp(i, vec2i(0), last), 0); let b = textureLoad(before, clamp(i + vec2i(1, 0), vec2i(0), last), 0);
    let d = textureLoad(before, clamp(i + vec2i(0, 1), vec2i(0), last), 0); let e = textureLoad(before, clamp(i + 1, vec2i(0), last), 0);
    return clamp(sum / weight, min(min(a, b), min(d, e)), max(max(a, b), max(d, e)));
}
/* The first picture is drawn already: two ribbons that cross the window */
fn drawn(uv : vec2f) -> vec4f {
    let p = uv * aspect(); let tall = aspect().y;
    let bend = (vec2f(fbm2(p * 1.8 + 3.0), fbm2(p * 1.8 + 11.0)) - 0.47) * 0.75;
    let q = p + bend;
    var c = vec4f(0);
    for (var i = 0; i < 4; i++) {
        let n = f32(i);
        let way = aspect().x * (0.5 + 0.36 * sin(q.y / tall * 5.2 + n * 1.9 + 0.4)) - q.x;
        let ragged = fbm2(q * vec2f(9.0, 5.0) + n * 7.0);
        let k = exp(-way * way * (90.0 + 160.0 * ragged)) * (0.25 + 1.9 * ragged * ragged * 1.6) * smoothstep(0.0, 0.25, uv.y) * smoothstep(1.0, 0.7, uv.y);
        c += vec4f(P.colors[i].rgb, 1.0) * k * 1.5;
    }
    return c;
}
@compute @workgroup_size(8, 8) fn color(@builtin(global_invocation_id) id : vec3u) {
    let c = vec2i(id.xy);
    if (any(c >= vec2i(P.size.zw))) { return; }
    let dt = P.flow.x;
    let uv = (vec2f(c) + 0.5) / P.size.zw;
    let middle = uv - textureSampleLevel(speed, smp, uv, 0.0).xy * dt * 0.5 / P.size.xy;
    let from_ = uv - textureSampleLevel(speed, smp, middle, 0.0).xy * dt / P.size.xy;
    // Clean water comes from out of the window
    let out = max(max(-from_.x, from_.x - 1.0), max(-from_.y, from_.y - 1.0)) * P.size.w;
    var ink = sharp(from_) * exp(-P.dye.x * dt) * (1.0 - sat(out));
    for (var i = 0; i < ${TOUCHES}; i++) {
        let t = F.touch[i];
        if (t.flow.z < 0.004) { continue; }
        // Its color goes round the palette as it draws
        let turn = fract(t.flow.w + F.clock.x * 0.045) * 4.0;
        let a = P.colors[u32(turn) & 3u].rgb; let b = P.colors[(u32(turn) + 1u) & 3u].rgb;
        let pure = mix(a, b, smoothstep(0.35, 0.65, fract(turn)));
        let ragged = 0.55 + 0.9 * fbm2(uv * aspect() * 26.0 + F.clock.x * 0.9);
        let k = stroke(uv, t, P.touch.x * (0.75 + 0.5 * ragged)) * t.flow.z * P.touch.z * dt * (0.5 + 1.5 * min(length(t.flow.xy), 1.5)) * ragged;
        // What is full of ink takes no more
        ink += vec4f(pure, 1.0) * k * max(1.0 - ink.w * 0.3, 0.0);
    }
    ink = min(ink, vec4f(24));
    if (P.touch.w > 0.5 || !(dot(ink, ink) < 1e9)) { ink = drawn(uv) * step(1.5, P.touch.w); }
    textureStore(after, c, ink);
}
`;
