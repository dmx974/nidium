/*
 * What a view shows of the city: each instance is tested once per view, and the indirect draws are filled.
 */
import { LEVELS, WHOLE } from "../car-library.ts";
import { CLOSE, ENVIRONMENT, VIEWS } from "../views.ts";
import { WGSL_CASTER, WGSL_HIDDEN, WGSL_HORIZON } from "./horizon.ts";
import { WGSL_WHICH } from "./leaves.ts";

/*
 * Whether something is drawn in a view though it's in its planes; the last cascade is the one right around the player. The
 * near one keeps the city for a few frames and not what moves, which waits for nothing then, as in the last one
 */
const wgslNeeded = (kept: boolean): string => WGSL_HORIZON + WGSL_HIDDEN + WGSL_CASTER + `
fn needed(c: vec3f, r: f32, top: f32) -> bool {
    let view = u32(v.more.x);
    if (view == 0u) { return !hidden(c, r, top); }
    return view == ${ENVIRONMENT}u || !needless(c, r, top, select(view - 1u, 3u, view == ${CLOSE}u${kept ? "" : " || view == 1u"}));
}
`;

export const WGSL_CULL = wgslNeeded(true) + WGSL_WHICH + `
struct Inst { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
struct Info { center: f32, radius: f32, next: f32, lod: f32, far: f32, views: f32, base: f32, small: f32, leaves: vec3f, fade: f32 };         // leaves: from how far they grow (0: it's no plant), how much at least (or the radius of what is thin), at most
struct View { planes: array<vec4f, 6>, eye: vec4f, more: vec4f };       // eye.w: what is too small; more: view, meshes, visible per view, instances
@group(0) @binding(0) var<storage, read> insts: array<Inst>;
@group(0) @binding(1) var<storage, read> ids: array<u32>;
@group(0) @binding(2) var<storage, read> infos: array<Info>;
@group(0) @binding(3) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> visible: array<u32>;
@group(0) @binding(5) var<uniform> v: View;
@group(0) @binding(6) var<uniform> eyes: View;
@group(0) @binding(7) var<uniform> look: Outlook;
@group(0) @binding(8) var<storage, read> horizon: array<f32>;
// The shadows of what is bigger are always there: the buildings
const SMALL = 14.0;
// The leaves of a shadow are fewer and larger, the ones of a reflection much more; in the wide cascades, whatever the distance, as large as what they can show
const SOFTER = array(1.0, 1.6, 1.6, 1.6, 4.0, 1.6);
const LARGE = array(0.0, 1.9, 3.1, 8.0, 0.0, 0.0);
fn put(m: u32, base: f32, which: u32) {
    let at = atomicAdd(&args[(u32(v.more.x) * u32(v.more.y) + m) * 5u + 1u], 1u);
    visible[u32(v.more.x) * u32(v.more.z) + u32(base) + at] = which;
}
fn growing(q: Info, far: f32) -> f32 { return select(1.0, clamp(far / max(q.leaves.x, 1e-3), q.leaves.y, q.leaves.z), q.leaves.x > 0.0); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= u32(v.more.w)) { return; }
    let i = insts[id.x]; var m = ids[id.x]; var q = infos[m];
    let s = abs(i.b.xyz);
    var c = i.a.xyz; var r = 0.0;
    if (q.radius <= 0.0) { r = 0.5 * length(s); } else { r = q.radius * max(s.x, max(s.y, s.z)); c.y += q.center * s.y; }
    for (var k = 0; k < 6; k++) { if (dot(v.planes[k].xyz, c) + v.planes[k].w < -r) { return; } }
    let d = distance(c, v.eye.xyz);
    if (r < d * v.eye.w * q.small) { return; }
    let wide = select(q.radius * max(s.x, s.z), 0.5 * length(s.xz), q.radius <= 0.0); let top = select(c.y + r, c.y + 0.5 * s.y, q.radius <= 0.0);
    if ((v.more.x < 0.5 || r < SMALL) && !needed(c, wide, top)) { return; }
    // The view right around the player shows what the first cascade does
    let bit = 1u << select(u32(v.more.x), 1u, u32(v.more.x) == ${CLOSE}u);
    let eye = v.more.x < 0.5; let scale = select(max(s.y, 0.8), max(0.5 * max(s.x, s.z), 0.02), q.radius <= 0.0); let far = max(d * look.box.z / scale * select(SOFTER[u32(v.more.x)], 1.0, q.leaves.x <= 0.0), LARGE[u32(v.more.x)] * q.leaves.x);
    for (var k = 0; k < 7; k++) { if (q.next >= 0.0 && (far > q.lod || (u32(q.views) & bit) == 0u)) { m = u32(q.next); q = infos[m]; } }
    if ((u32(q.views) & bit) == 0u || d - r > q.far) { return; }
    // It's gone little by little: it sinks where it stands, a plant loses its pixels
    let left = select(1.0, clamp(min((q.far - d + r) / (q.far * 0.12), (r / (d * v.eye.w * q.small) - 1.0) * 3.0), 0.0, 1.0), eye);
    if (q.leaves.x <= 0.0) {
        // What is thinner than a pixel flickers: it gets as wide. A bar is a box with two thin sides
        let bar = s.x + s.y + s.z - max(s.x, max(s.y, s.z)) - min(s.x, min(s.y, s.z)); let thin = select(q.leaves.y, 0.5 * bar, q.radius <= 0.0);
        let wider = select(0.0, max(0.0, 0.5 * d * look.box.y - thin), eye && thin > 0.0);
        put(m, q.base, packed(id.x, exp2(min(wider / WIDEST, 1.0) * MOST), left, false)); return;
    }
    let growth = growing(q, far);
    // Where the next level looks otherwise, both are drawn for a while
    let part = (q.lod - far) / (q.lod * max(q.fade, 1e-3));
    if (eye && q.fade > 0.0 && part < 1.0) {
        put(m, q.base, packed(id.x, growth, part, false)); let n = u32(q.next); put(n, infos[n].base, packed(id.x, growing(infos[n], far), 1.0 - part, true)); return;
    }
    put(m, q.base, packed(id.x, growth, left, false));
}`;

/*
 * The same for the cars: a list per type and level, from the one seen from a meter to the one seen from the end of an avenue.
 * Where two levels meet both are drawn, each one in a part of the pixels.
 */
export const WGSL_CULL_CARS = wgslNeeded(false) + `
struct Car { p: vec4f, q: vec4f, pp: vec4f, col: vec4f, f: vec4f, d: vec4f, e: vec4f, g: vec4f };
struct View { planes: array<vec4f, 6>, eye: vec4f, more: vec4f };       // more: view, types, room per list, cars
struct Limits { n: array<vec4f, 2> };                   // until where each level goes, in meters; then over how much a level replaces another, 0 without
@group(0) @binding(0) var<storage, read> cars: array<Car>;
@group(0) @binding(1) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> visible: array<u32>;
@group(0) @binding(3) var<uniform> v: View;
@group(0) @binding(4) var<uniform> l: Limits;
@group(0) @binding(5) var<uniform> eyes: View;
@group(0) @binding(6) var<uniform> look: Outlook;
@group(0) @binding(7) var<storage, read> horizon: array<f32>;
fn endOf(level: u32) -> f32 { return l.n[level >> 2u][level & 3u]; }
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
    let d = distance(p, v.eye.xyz); if (d > endOf(LEVELS - 1u)) { return; }
    let craft = c.col.w == 12.0 || c.col.w == 13.0; if (!craft && !needed(p, 3.0, c.p.y + 2.6)) { return; }
    let types = u32(v.more.y); let first = (u32(v.more.x) * types + u32(c.col.w)) * LEVELS; let full = 127u << 16u;
    var level = 0u; while (level < LEVELS - 1u && d >= endOf(level)) { level++; } let end = endOf(level); let fade = l.n[1].w;
    if (level < LEVELS - 1u && fade > 0.0 && d > end * (1.0 - fade)) {
        let k = u32(clamp((end - d) / (end * fade), 0.0, 1.0) * 127.0);
        put(first + level, id.x | (k << 16u)); put(first + level + 1u, id.x | ((127u - k) << 16u) | 0x80000000u); return;
    }
    put(first + level, id.x | full);
}`;
