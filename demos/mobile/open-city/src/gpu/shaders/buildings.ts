/*
 * What doesn't move: instances of a few meshes (a box is a wall, a ledge, a sign...). The facades have their depth
 * from the fragment shader: windows set back in the wall with their sides, a room behind each pane, shops with shelves.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_FACADE } from "./city/facade.ts";
import { WGSL_INTERIOR } from "./city/interior.ts";
import { WGSL_LIGHT } from "./light.ts";
import { Stuffs } from "./materials/make.ts";
import { WGSL_WHICH } from "./leaves.ts";
import { stuffBindings } from "./materials/read.ts";

export const WGSL_STATIC_VS = WGSL_WHICH + `
struct Inst { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
@group(1) @binding(0) var<storage, read> insts: array<Inst>;
struct VIn { @location(0) pos: vec3f, @location(1) n: vec4f, @location(2) col: vec4f, @location(3) id: u32 };
struct LeafIn { @location(0) pos: vec3f, @location(1) n: vec4f, @location(2) col: vec4f, @location(3) id: u32, @location(4) leaf: vec4f };
fn leafOf(v: LeafIn) -> VIn { return VIn(grown(v.pos, v.leaf, v.id), v.n, v.col, v.id); }
fn sway(p: vec3f, base: vec3f, w: f32, t: f32) -> vec3f {        // leaves and trunks in the wind
    let ph = dot(base.xz, vec2f(0.13, 0.17)); let g = 0.6 + 0.4 * sin(t * 0.37 + base.x * 0.02 + base.z * 0.03);
    let a = length(fr.wind.xy) * g;
    let big = vec3f(fr.wind.x, 0.0, fr.wind.y) * (0.5 + 0.5 * sin(t * 1.1 + ph)) * w * w * 0.9;
    let f = sin(t * 4.3 + p.x * 1.7 + p.z * 1.3 + ph) * w * a;
    return p + big + vec3f(f * 0.10, f * 0.16, -f * 0.08);
}
fn place(v: VIn, i: Inst, t: f32) -> vec3f {
    var p = rotY(v.pos * i.b.xyz, i.a.w) + i.a.xyz;
    let m = v.n.w * 127.0;
    if (m > 8.5 && m < 9.5) { p += rotY(v.n.xyz, i.a.w) * widerOf(v.id); }
    if (m > 3.5 && m < 5.5) { p = sway(p, i.a.xyz, v.col.a * i.b.y, t); }
    return p;
}
`;

export const WGSL_STATIC_DEPTH = WGSL_FRAME + WGSL_STATIC_VS + `
fn seen(v: VIn) -> vec4f { return fr.viewProj * vec4f(place(v, insts[whichOf(v.id)], fr.cam.w), 1.0); }
@vertex fn vs(v: VIn) -> @builtin(position) vec4f { return seen(v); }
@vertex fn vsLeaves(v: LeafIn) -> @builtin(position) vec4f { return seen(leafOf(v)); }
`;

export const WGSL_STATIC = WGSL_LIGHT + WGSL_STATIC_VS + stuffBindings(1) + WGSL_INTERIOR + `
// Little goes from a vertex to its pixels: a phone keeps all of it in memory until they are drawn. What the instance has is read there
struct Vary {
    @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) lp: vec3f, @location(2) ln: vec3f, @location(3) col: vec4f, @location(4) @interpolate(flat) id: vec2u     // and the material
};
struct Leaf { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) lp: vec3f, @location(2) ln: vec3f, @location(3) col: vec4f, @location(4) @interpolate(flat) id: vec2u, @location(5) was: vec3f };
struct VOut { pos: vec4f, wp: vec3f, n: vec3f, lp: vec3f, col: vec4f, kind: vec2f, ic: vec4f, d: vec4f, size: vec4f, ln: vec3f };
fn vary(v: VIn, i: Inst, p: vec3f) -> Vary {
    return Vary(fr.viewProj * vec4f(p, 1.0), p, v.pos * i.b.xyz, normalize(v.n.xyz / max(i.b.xyz, vec3f(1e-3))), v.col, vec2u(v.id, u32(round(v.n.w * 127.0))));
}
@vertex fn vs(v: VIn) -> Vary {
    let i = insts[whichOf(v.id)]; let p = place(v, i, fr.cam.w);
    return vary(v, i, mix(i.a.xyz, p, partOf(v.id)) + rotY(v.n.xyz, i.a.w) * widerOf(v.id));
}
// What the wind moves was somewhere else a frame before
@vertex fn vsLeaves(leaf: LeafIn) -> Leaf {
    let v = leafOf(leaf); let i = insts[whichOf(v.id)]; let o = vary(v, i, place(v, i, fr.cam.w));
    return Leaf(o.pos, o.wp, o.lp, o.ln, o.col, o.id, place(v, i, fr.cam.w - fr.sun.w));
}
fn whole(o: Vary) -> VOut {
    let i = insts[whichOf(o.id.x)]; return VOut(o.pos, o.wp, rotY(o.ln, i.a.w), o.lp, o.col, vec2f(i.b.w, f32(o.id.y)), i.c, i.d, vec4f(i.b.xyz, i.a.w), o.ln);
}
fn written(s: Surf, i: VOut, was: vec3f) -> GOut { return gout(s, i.wp, i.pos.xy, fr.viewProjU * vec4f(i.wp, 1.0), fr.prevViewProj * vec4f(was, 1.0)); }

` + WGSL_FACADE + `
/* Plain things of the buildings and of the street: painted plaster, that rain and hands dirtied */
fn solid(sIn: Surf, i: VOut, n: vec3f) -> Surf {
    var s = sIn; let a = abs(n); let q = select(select(i.wp.xy, i.wp.zy, a.x > a.z), i.wp.xz, a.y > 0.7); let g = grainOf(${Stuffs.Plaster}, q / 2.1); let m = tnoise(q * 0.13 + i.d.x); var run = 0.0; if (a.y < 0.5) { run = textureSampleBias(looks, smpR, vec2f(q.x / 2.7, q.y / 6.0), ${Stuffs.Streaks}, log2(fr.detail.w)).r; }
    s.albedo *= (0.74 + 0.42 * g.lum) * (0.84 + 0.28 * m.r); s.albedo *= 1.0 - 0.26 * smoothstep(0.45, 0.95, run) * m.g; s.albedo *= 1.0 - 0.32 * smoothstep(0.4, 0.75, m.g) * step(0.7, n.y); s.rough = 0.78 + 0.15 * g.rough;
    let b = g.slope * 0.5; s.n = normalize(n + select(select(vec3f(b.x, b.y, 0.0), vec3f(0.0, b.y, b.x), a.x > a.z), vec3f(b.x, 0.0, b.y), a.y > 0.7)); s.ao = mix(1.0, g.ao, 0.5) * select(1.0, 0.7, n.y < -0.5); return s;
}
/* What stands out of a wall (d.y: 1 to 4, the wall is towards +x, -x, +z, -z) sees less and less of the sky near it */
fn ledge(i: VOut) -> f32 {
    if (i.d.y < 0.5 || abs(i.ln.y) < 0.5) { return 1.0; }
    let e = i.lp.xz; let h = i.size.xz * 0.5; let w = select(select(h.y + e.y, h.y - e.y, i.d.y < 3.5), select(h.x + e.x, h.x - e.x, i.d.y < 1.5), i.d.y < 2.5);
    return 0.42 + 0.50 * w / sqrt(w * w + 2.2);
}
fn generic(i: VOut, v: vec3f, front: bool, px: vec2f) -> Surf {
    let k = i32(i.kind.x + 0.5); let m = select(i32(i.kind.y), 0, k == 14); var n = normalize(i.n);
    let night = fr.env.x;
    var c = i.col.rgb;
    if (m < 4 || m > 5) { c = mix(c, c * i.ic.rgb, i.col.a); }
    var s = surf(c, 0.8, n);
    s.sky = smoothstep(25.0, 60.0, distance(i.wp, fr.cam.xyz));
    if (k == 5 || k == 6) {                                              // signs, along (5) or up (6)
        let side = abs(i.ln.x) > 0.5 || abs(i.ln.z) > 0.5;
        s.albedo = vec3f(0.05, 0.05, 0.07); s.rough = 0.4;
        if (side) {
            let tl = vec3f(i.ln.z, 0.0, -i.ln.x); let w = abs(i.size.x * tl.x) + abs(i.size.z * tl.z);
            var uv = vec2f(dot(i.lp, tl) / w + 0.5, 0.5 - i.lp.y / i.size.y);
            if (w > 0.6) {
                if (k == 6) { uv = vec2f(1.0 - uv.y, uv.x); uv = vec2f(1.0) - uv; uv.y = uv.y; }
                let cell = vec2f(i.d.x % 2.0, floor(i.d.x / 2.0));
                let g = vec2f(uv.x, (uv.y - 0.5) * 0.92 + 0.5);
                let t = textureSampleGrad(signTex, smpC, (cell + g) / vec2f(2.0, 16.0), dpdx(g) * fr.detail.w / vec2f(2.0, 16.0), dpdy(g) * fr.detail.w / vec2f(2.0, 16.0));
                let flick = 1.0 - 0.6 * step(0.985, hash11(floor(fr.cam.w * 11.0) + i.d.x * 7.0)) * step(0.8, hash11(i.d.x));
                s.emit = i.ic.rgb * (t.r * 2.2 + t.g * 0.55) * mix(0.75, 3.4 * flick, night);
                s.albedo = mix(s.albedo, vec3f(0.8), t.r * 0.8);
            }
        }
        return s;
    }
    if (k == 8) {                                                        // striped awnings
        let st = fract((i.lp.x + i.lp.z) / 0.9); s.albedo = select(vec3f(0.80, 0.78, 0.74), i.ic.rgb, st < 0.5); s.leaf = 0.35; if (i.ln.y < -0.5) { s.ao = ledge(i); }
        return s;
    }
    if (k == 10) { s.emit = i.ic.rgb * mix(0.4, 5.0, night); s.albedo = vec3f(0.6); return s; }                  // neon tubes
    if (k == 11) {                                                       // boards
        let b = fract((i.lp.x + i.lp.z * 0.2) / 0.22); s.albedo = i.ic.rgb * (0.75 + 0.4 * tnoise(i.lp.xz * vec2f(0.02, 0.4)).r) * step(0.06, b); return s;
    }
    if (k == 13) { s.albedo = i.ic.rgb; s.rough = 0.25; s.coat = 0.6; return s; }                               // boats
    if (m == 0) { s = solid(s, i, n); if (k == 0) { s.ao *= ledge(i); } }
    if (m == 1) { s.metal = 0.9; s.rough = 0.35; }
    if (m == 2) { s.rough = 0.06; s.albedo = vec3f(0.02); s.coat = 1.0; }
    if (m == 3) { s.emit = vec3f(1.0, 0.72, 0.42) * 60.0 * fr.more.z; s.albedo = vec3f(0.8); }
    if (m == 4) {
        if (dot(n, v) < 0.0) { n = -n; }
        s.n = n; s.leaf = 0.9; s.rough = 0.62; s.ao = mix(0.45, 0.95, smoothstep(0.02, 0.12, c.g)); s.albedo = c * (0.75 + 0.5 * hash11(i.d.x * 3.1)) * i.ic.rgb; s.f0 = 0.02;
    }
    if (m == 5) { s.albedo = c * (0.7 + 0.6 * tnoise(vec2f(i.lp.y * 0.55, i.lp.x)).r); }
    if (m >= 6 && m <= 8) {
        let on = signalState(i.d.yz, i.d.w, fr.cam.w) == f32(8 - m);
        s.albedo = c * 0.15; s.emit = c * select(0.02, 9.0, on); s.rough = 0.2;
    }
    if (m == 11) { s.rough = 0.3; s.coat = 0.5; }
    if (m == 12) { s.leaf = 0.5; }
    return s;
}
fn rained(s: Surf) -> Surf { return wet(s, fr.env.y * smoothstep(-0.2, 0.7, s.n.y) * step(s.leaf, 0.7), 0.0); }
fn look(i: VOut, front: bool) -> Surf {
    let v = normalize(fr.cam.xyz - i.wp); let k = i.kind.x;
    if ((k > 0.5 && k < 4.5) || (k > 11.5 && k < 12.5)) { return rained(facade(i, v)); }
    return rained(generic(i, v, front, i.pos.xy));
}
@fragment fn fs(o: Vary, @builtin(front_facing) front: bool) -> GOut { let i = whole(o); return written(look(i, front), i, i.wp); }
// The glass of a balcony: TAA makes it clear
@fragment fn fsGlass(o: Vary) -> GOut {
    let i = whole(o);
    if (ign(i.pos.xy) > 0.45 && abs(i.lp.y) < i.size.y * 0.5 - 0.05) { discard; }
    var s = surf(vec3f(0.10, 0.16, 0.17), 0.05, normalize(i.n)); s.coat = 1.0; return written(s, i, i.wp);
}
// Leaves the camera goes through get out of its way
const WIRE = 0.009;
@fragment fn fsLeaves(o: Leaf, @builtin(front_facing) front: bool) -> GOut {
    let part = partOf(o.id.x); if (part < 1.0) { let t = ign(o.pos.xy); if (select(t >= part, t < 1.0 - part, (o.id.x >> 31u) == 1u)) { discard; } }
    if (o.id.y == 9u && ign(o.pos.xy) > WIRE / (WIRE + widerOf(o.id.x))) { discard; }     // as wide as a pixel, as much of it as there was
    let i = whole(Vary(o.pos, o.wp, o.lp, o.ln, o.col, o.id));
    if (i.kind.y == 4.0 && i.kind.x != 14.0) { let near = distance(i.wp, fr.cam.xyz); if (near < 0.9 && ign(i.pos.xy) > smoothstep(0.30, 0.9, near)) { discard; } }
    return written(rained(generic(i, normalize(fr.cam.xyz - i.wp), front, i.pos.xy)), i, o.was);
}
@fragment fn env(o: Vary, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let i = whole(o);
    return envOut(look(i, front), i.wp);
}
`;
