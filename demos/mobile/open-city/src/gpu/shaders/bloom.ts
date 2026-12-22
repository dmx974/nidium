/*
 * The light that spreads in a lens, and the exposure that follows the light of the scene as an eye does.
 */

/* Each level is made by a dispatch of the same pass: eleven passes that draw are as many times a phone stops and starts */
const WGSL_LEVEL = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;
fn at(uv: vec2f) -> vec3f { return textureSampleLevel(src, smp, uv, 0.0).rgb; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst); if (any(id.xy >= size)) { return; }
    let uv = (vec2f(id.xy) + 0.5) / vec2f(size); let t = 1.0 / vec2f(textureDimensions(src));
    textureStore(dst, id.xy, vec4f(level(uv, t), 1.0));
}
`;

export const WGSL_BLOOM_FIRST = WGSL_LEVEL + `
fn weigh(c: vec3f) -> vec4f { let l = max(c.r, max(c.g, c.b)); return vec4f(c, 1.0) / (1.0 + l * 0.6); }
fn level(uv: vec2f, t: vec2f) -> vec3f {
    let c = weigh(at(uv - t)) + weigh(at(uv + t * vec2f(1.0, -1.0))) + weigh(at(uv + t * vec2f(-1.0, 1.0))) + weigh(at(uv + t));
    return min(c.rgb / c.a, vec3f(120.0));
}`;

export const WGSL_BLOOM_DOWN = WGSL_LEVEL + `
fn level(uv: vec2f, t: vec2f) -> vec3f {
    return (at(uv) * 4.0 + at(uv - t * 1.5) + at(uv + t * 1.5) + at(uv + t * vec2f(1.5, -1.5)) + at(uv + t * vec2f(-1.5, 1.5))) / 8.0;
}`;

export const WGSL_BLOOM_UP = WGSL_LEVEL + `
fn level(uv: vec2f, t: vec2f) -> vec3f {
    let x = vec2f(t.x, 0.0); let y = vec2f(0.0, t.y);
    return (at(uv) * 2.0 + at(uv + x) + at(uv - x) + at(uv + y) + at(uv - y)) / 6.0;
}`;

export const WGSL_EXPOSURE = `
struct E { now: vec4f };                                    // exposure, average, unused
@group(0) @binding(0) var<storage, read_write> e: E;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u: vec4f;                // dt, bias, 1: at once, what the sun asks for (0: no sun)
@compute @workgroup_size(1) fn main() {
    let s = vec2i(textureDimensions(src)); var a = 0.0; var w = 0.0;
    for (var y = 0; y < 24; y++) { for (var x = 0; x < 16; x++) {
        let q = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(16.0, 24.0); let c = textureLoad(src, vec2i(q * vec2f(s)), 0).rgb;
        // The middle counts the most, the top (the sky) the least
        let k = (1.0 - 0.7 * length((q - vec2f(0.5, 0.56)) * vec2f(1.0, 1.3))) * mix(0.45, 1.0, smoothstep(0.0, 0.35, q.y));
        a += log2(clamp(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 0.002, 24.0)) * k; w += k;
    } }
    // Not all the way: a night stays darker than a day, a street in the shade darker than the beach
    let avg = exp2(a / w); var want = 0.215 * pow(avg, -0.76);
    if (u.w > 0.0) { want *= pow(min(u.w / want, 1.0), 0.35); }
    want = clamp(want * u.y, 0.02, 3.4);
    if (u.z > 0.5 || e.now.x <= 0.0) { e.now.x = want; } else { e.now.x *= exp2(clamp(log2(want / e.now.x), -4.0, 4.0) * (1.0 - exp(-u.x * select(1.0, 2.6, want < e.now.x)))); }
    e.now.y = avg;
}`;
