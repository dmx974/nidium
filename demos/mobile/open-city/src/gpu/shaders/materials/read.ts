/*
 * How the shaders of the city read their materials, and what stands on the ground around a point. Both are in the group
 * of the pass, after what it has of its own.
 */

export const stuffBindings = (first: number): string => `
@group(1) @binding(${first}) var looks: texture_2d_array<f32>;
@group(1) @binding(${first + 1}) var slopes: texture_2d_array<f32>;
@group(1) @binding(${first + 2}) var<storage, read> feet: array<vec4f>;
struct Grain { lum: f32, mask: f32, height: f32, ao: f32, slope: vec2f, rough: f32 };
// uv: in tiles. lum is around 0.5
fn grainOf(layer: i32, uv: vec2f) -> Grain {
    let a = textureSampleBias(looks, smpR, uv, layer, log2(fr.detail.w) - 0.2); let b = textureSampleBias(slopes, smpR, uv, layer, log2(fr.detail.w) - 0.2);
    return Grain(a.r, a.g, a.b, a.a, (b.rg - 0.5) * -1.0, b.b);
}
fn between(a: Grain, b: Grain, k: f32) -> Grain {
    return Grain(mix(a.lum, b.lum, k), mix(a.mask, b.mask, k), mix(a.height, b.height, k), mix(a.ao, b.ao, k), mix(a.slope, b.slope, k), mix(a.rough, b.rough, k));
}
// The same without a tile the eye finds: two of them, turned, that share the ground in spots
fn groundGrain(layer: i32, uv: vec2f) -> Grain {
    let k = smoothstep(0.44, 0.56, tnoise(uv * 0.093).r); let q = vec2f(0.8 * uv.x - 0.6 * uv.y, 0.6 * uv.x + 0.8 * uv.y) * 0.93 + 0.37;
    // Most of the ground has one of them alone
    // A phone never reads both: grain by grain it's one or the other
    if (k < 0.01 || (fr.detail.x < 0.5 && k < 0.05 + 0.9 * hash21(floor(uv * 90.0)))) { return grainOf(layer, uv); }
    var b = grainOf(layer, q); b.slope = vec2f(0.8 * b.slope.x + 0.6 * b.slope.y, -0.6 * b.slope.x + 0.8 * b.slope.y); if (k > 0.99 || fr.detail.x < 0.5) { return b; } return between(grainOf(layer, uv), b, k);
}
// A line where a noise has a value: a crack that wanders. Meters from it, for a noise read at p * scale
fn wander(p: vec2f, scale: f32, level: f32) -> f32 {
    let v = tnoise(p * scale).r - level;
    if (fr.detail.x < 0.5) {                                             // a phone reads it once: the slope is the one of the pixels
        let a = dpdx(p); let b = dpdy(p); let s = vec2f(dpdx(v), dpdy(v)); let area = a.x * b.y - a.y * b.x; let g = vec2f(s.x * b.y - s.y * a.y, s.y * a.x - s.x * b.x) / select(area, 1e-9, abs(area) < 1e-9);
        return abs(v) / max(length(g), 0.02);
    }
    let e = 0.03; let g = vec2f(tnoise((p + vec2f(e, 0.0)) * scale).r - level - v, tnoise((p + vec2f(0.0, e)) * scale).r - level - v) / e; return abs(v) / max(length(g), 0.02);
}
// What stands near a point of the ground hides the sky from it: x, how much light is left; y, how close a wall is (dirt)
const FEET_CELL = 4.0; const FEET_X = 160; const FEET_Z = 272; const FEET_EACH = 6;
fn footing(p: vec2f) -> vec2f {
    let c = vec2i(floor((p + vec2f(64.0, 544.0)) / FEET_CELL)); if (any(c < vec2i(0)) || c.x >= FEET_X || c.y >= FEET_Z) { return vec2f(1.0, 0.0); }
    var o = vec2f(1.0, 0.0); let first = (c.y * FEET_X + c.x) * FEET_EACH;
    for (var k = 0; k < FEET_EACH; k++) {
        let f = feet[first + k]; if (f.z == 0.0) { break; }
        if (f.z < 0.0) { let d = max(length(p - f.xy) + f.z, 0.0); let r = -f.z; o.x *= 1.0 - f.w * exp(-d / (r * 0.9 + 0.05)); o.y = max(o.y, 0.6 * exp(-d / 0.10)); }
        else { let q = abs(p - f.xy) - f.zw; let d = max(length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0), 0.0); o.x *= 1.0 - 0.52 * exp(-d / 0.55); o.y = max(o.y, exp(-d / 0.28)); }
    }
    return o;
}
`;
