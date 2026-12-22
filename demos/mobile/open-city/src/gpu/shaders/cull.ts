/*
 * What a view shows of the city: each instance is tested once per view, and the indirect draws are filled.
 */
import { LEVELS, WHOLE } from "../car-library.ts";
import { CLOSE, VIEWS } from "../views.ts";

export const WGSL_CULL = `
struct Inst { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
struct Info { center: f32, radius: f32, next: f32, lod: f32, far: f32, views: f32, base: f32, small: f32 };
struct View { planes: array<vec4f, 6>, eye: vec4f, more: vec4f };       // eye.w: what is too small; more: view, meshes, visible per view, instances
@group(0) @binding(0) var<storage, read> insts: array<Inst>;
@group(0) @binding(1) var<storage, read> ids: array<u32>;
@group(0) @binding(2) var<storage, read> infos: array<Info>;
@group(0) @binding(3) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> visible: array<u32>;
@group(0) @binding(5) var<uniform> v: View;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= u32(v.more.w)) { return; }
    let i = insts[id.x]; var m = ids[id.x]; var q = infos[m];
    let s = abs(i.b.xyz);
    var c = i.a.xyz; var r = 0.0;
    if (q.radius <= 0.0) { r = 0.5 * length(s); } else { r = q.radius * max(s.x, max(s.y, s.z)); c.y += q.center * s.y; }
    for (var k = 0; k < 6; k++) { if (dot(v.planes[k].xyz, c) + v.planes[k].w < -r) { return; } }
    let d = distance(c, v.eye.xyz);
    if (r < d * v.eye.w * q.small) { return; }
    // The view right around the player shows what the first cascade does
    let bit = 1u << select(u32(v.more.x), 1u, u32(v.more.x) == ${CLOSE}u);
    for (var k = 0; k < 3; k++) { if (q.next >= 0.0 && (d > q.lod * max(s.y, 0.8) || (u32(q.views) & bit) == 0u)) { m = u32(q.next); q = infos[m]; } }
    if ((u32(q.views) & bit) == 0u || d - r > q.far) { return; }
    let at = atomicAdd(&args[(u32(v.more.x) * u32(v.more.y) + m) * 5u + 1u], 1u);
    visible[u32(v.more.x) * u32(v.more.z) + u32(q.base) + at] = id.x;
}`;

/*
 * The same for the cars: five lists per type, from the one seen from a meter to the one seen from the end of an avenue.
 * Where two levels meet both are drawn, each one in a part of the pixels.
 */
export const WGSL_CULL_CARS = `
struct Car { p: vec4f, q: vec4f, pp: vec4f, col: vec4f, f: vec4f, d: vec4f, e: vec4f, g: vec4f };
struct View { planes: array<vec4f, 6>, eye: vec4f, more: vec4f };       // more: view, types, room per list, cars
struct Limits { ends: vec4f, last: f32, fade: f32 };    // ends, last: until where each level goes, in meters; fade: over how much a level replaces another, 0 without
@group(0) @binding(0) var<storage, read> cars: array<Car>;
@group(0) @binding(1) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> visible: array<u32>;
@group(0) @binding(3) var<uniform> v: View;
@group(0) @binding(4) var<uniform> l: Limits;
const VIEWS = ${VIEWS}u; const LEVELS = ${LEVELS}u; const WHOLE = ${WHOLE}u;
fn put(list: u32, id: u32) {
    let at = atomicAdd(&args[list * 5u + 1u], 1u);
    if (at < u32(v.more.z)) { visible[list * u32(v.more.z) + at] = id; }
    // The glass of the near ones is a draw of its own, behind the lists of all the views
    if (list % LEVELS < WHOLE) { atomicAdd(&args[(VIEWS * u32(v.more.y) * LEVELS + (list / LEVELS) * WHOLE + list % LEVELS) * 5u + 1u], 1u); }
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= u32(v.more.w)) { return; }
    let c = cars[id.x]; if (c.col.w < 0.0) { return; }
    let p = c.p.xyz + vec3f(0.0, 0.7, 0.0);
    for (var k = 0; k < 6; k++) { if (dot(v.planes[k].xyz, p) + v.planes[k].w < -select(3.0, 7.0, c.col.w == 12.0 || c.col.w == 13.0)) { return; } }
    let d = distance(p, v.eye.xyz); if (d > l.last) { return; }
    let types = u32(v.more.y); let first = (u32(v.more.x) * types + u32(c.col.w)) * LEVELS; let full = 127u << 16u;
    var level = 0u; while (level < LEVELS - 1u && d >= l.ends[level]) { level++; } let end = l.ends[min(level, 3u)];
    if (level < LEVELS - 1u && l.fade > 0.0 && d > end * (1.0 - l.fade)) {
        let k = u32(clamp((end - d) / (end * l.fade), 0.0, 1.0) * 127.0);
        put(first + level, id.x | (k << 16u)); put(first + level + 1u, id.x | ((127u - k) << 16u) | 0x80000000u); return;
    }
    put(first + level, id.x | full);
}`;
