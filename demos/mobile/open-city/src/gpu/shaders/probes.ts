/*
 * The light around each place of the city, in a grid of probes: the sky it sees between the buildings, the sun and the
 * lamps on the walls and the ground next to it. The buildings are a map of heights: a ray is a walk over it.
 */
import { WGSL_LAMP_GRID } from "../../world/lamps.ts";
import { WGSL_ATM } from "./atmosphere.ts";
import { PROBES, WGSL_PROBE_SPACE } from "./probe-space.ts";
import { WGSL_SKYMAP } from "./sky-map.ts";

/* A texel of the map of heights, in meters */
export const HEIGHT_CELL = 1.5;

export const WGSL_PROBES = WGSL_LAMP_GRID + WGSL_ATM + WGSL_SKYMAP + WGSL_PROBE_SPACE + `
struct U { sun: vec4f, key: vec4f, env: vec4f, first: vec4f };                          // env: night, layer of the clouds, lamps, unused; first: the group a run starts from
struct Light { sh: array<vec4f, 9>, key: vec4f, sun: vec4f, zenith: vec4f, horizon: vec4f };
@group(0) @binding(0) var red: texture_storage_3d<rgba16float, write>;
@group(0) @binding(1) var green: texture_storage_3d<rgba16float, write>;
@group(0) @binding(2) var blue: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var<uniform> u: U;
@group(0) @binding(4) var<storage, read> light: Light;
@group(0) @binding(5) var heights: texture_2d<f32>;
@group(0) @binding(6) var skyTex: texture_2d<f32>;
@group(0) @binding(7) var cloudTex: texture_2d_array<f32>;
@group(0) @binding(8) var smp: sampler;
@group(0) @binding(9) var<storage, read> lamps: array<vec4f>;
@group(0) @binding(10) var<storage, read> lampGrid: array<u32>;
const RAYS = 24;
fn top(p: vec2f) -> f32 {
    let c = vec2i(floor((p - vec2f(${PROBES.X.toFixed(1)}, ${PROBES.Z.toFixed(1)})) / ${HEIGHT_CELL.toFixed(1)})); let s = vec2i(textureDimensions(heights));
    if (any(c < vec2i(0)) || any(c >= s)) { return 0.0; }
    return textureLoad(heights, c, 0).r;
}
fn skyAt(d: vec3f) -> vec3f {
    let e = normalize(vec3f(d.x, max(d.y, 0.01), d.z));
    let c = textureSampleLevel(skyTex, smp, skyUV(e, u.sun.xyz), 0.0).rgb + u.env.x * nightGlow(d);
    let k = textureSampleLevel(cloudTex, smp, domeUV(e), i32(u.env.y), 2.0); return min(c * k.a + k.rgb, vec3f(12.0));
}
fn sunSees(p: vec3f) -> f32 {
    var t = 2.0;
    for (var i = 0; i < 12; i++) { let q = p + u.key.xyz * t; if (q.y > 110.0) { return 1.0; } if (q.y < top(q.xz)) { return 0.0; } t *= 1.42; }
    return 1.0;
}
fn lampsOn(p: vec3f, n: vec3f) -> vec3f {
    let cell = lampCell(p.xz); var c = vec3f(0.0);
    if (u.env.z <= 0.0 || cell < 0) { return c; }
    for (var k = 0; k < LAMPS_PER_CELL; k++) {
        let id = lampGrid[cell + k]; if (id == 0u) { break; }
        let a = lamps[(id - 1u) * 2u]; let b = lamps[(id - 1u) * 2u + 1u]; let d = a.xyz - p; let r2 = dot(d, d); if (r2 > a.w * a.w) { continue; }
        let l = d * inverseSqrt(r2); let w = 1.0 - r2 * r2 / (a.w * a.w * a.w * a.w);
        c += b.rgb * (w * w * select(0.4 / (r2 + 7.0), smoothstep(0.15, 0.75, l.y) / (r2 + 1.0), b.w < 0.5) * max(dot(n, l), 0.0));
    }
    return c * u.env.z * mix(0.07, 1.0, u.env.x);
}
fn trace(o: vec3f, d: vec3f) -> vec3f {
    var t = 0.0; var before = o; var step = 1.3;
    for (var i = 0; i < 22; i++) {
        t += step; step *= 1.14; let q = o + d * t; let h = top(q.xz);
        if (q.y > h && q.y > 0.0) { before = q; if (q.y > 110.0) { break; } continue; }
        // The ground, a roof, or the wall that was crossed
        var n = vec3f(0.0, 1.0, 0.0); var albedo = vec3f(0.36, 0.34, 0.31); var at = q;
        if (q.y <= 0.0 && h <= 0.0) {
            at = o + d * (-o.y / min(d.y, -1e-3)); albedo = select(vec3f(0.19, 0.185, 0.175), vec3f(0.52, 0.45, 0.33), at.x < -20.0);
        } else if (before.y < h) {
            let alongX = top(vec2f(q.x, before.z)) > q.y; albedo = vec3f(0.50, 0.46, 0.41);
            n = select(vec3f(0.0, 0.0, -sign(d.z)), vec3f(-sign(d.x), 0.0, 0.0), alongX); at = before;
        }
        let nol = max(dot(n, u.key.xyz), 0.0); var e = vec3f(0.0);
        if (nol > 0.0) { e = light.key.rgb * nol * 0.3183 * sunSees(at + n * 1.0); }
        // The sky, and what is around sent back once more
        let s = light.sh[0].rgb + light.sh[1].rgb * n.y + light.sh[2].rgb * n.z + light.sh[3].rgb * n.x;
        return albedo * (e + max(s, vec3f(0.0)) * 0.75 + lampsOn(at, n) * 0.3183);
    }
    return skyAt(d);
}
@compute @workgroup_size(${PROBES.GROUP}, ${PROBES.GROUP}, ${PROBES.LEVELS}) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_id) l: vec3u) {
    let g = w.x + u32(u.first.x); let across = ${PROBES.ACROSS / PROBES.GROUP}u; let id = vec3u((g % across) * ${PROBES.GROUP}u + l.x, (g / across) * ${PROBES.GROUP}u + l.y, l.z);
    if (id.y >= ${PROBES.ALONG}u) { return; }
    var p = vec3f(${PROBES.X.toFixed(1)} + (f32(id.x) + 0.5) * ${PROBES.CELL.toFixed(1)}, probeHeight(f32(id.z)), ${PROBES.Z.toFixed(1)} + (f32(id.y) + 0.5) * ${PROBES.CELL.toFixed(1)});
    // One that is inside of a building looks from the closest place that isn't: what is blended next to its walls
    if (top(p.xz) > p.y) {
        for (var k = 0; k < 40; k++) {
            let a = f32(k) * 0.785398; let q = p.xz + vec2f(cos(a), sin(a)) * (2.0 + 2.0 * f32(k / 8)); if (top(q) <= p.y) { p = vec3f(q.x, p.y, q.y); break; }
        }
    }
    var r = vec4f(0.0); var gr = vec4f(0.0); var b = vec4f(0.0);
    if (top(p.xz) <= p.y) {
        for (var k = 0; k < RAYS; k++) {
            let y = 1.0 - (f32(k) + 0.5) * 2.0 / f32(RAYS); let a = f32(k) * 2.399963; let s = sqrt(1.0 - y * y);
            let d = vec3f(cos(a) * s, y, sin(a) * s); let c = trace(p, d); let q = vec4f(d, 1.0) / f32(RAYS);
            r += q * c.r; gr += q * c.g; b += q * c.b;
        }
    }
    textureStore(red, id, r); textureStore(green, id, gr); textureStore(blue, id, b);
}`;
