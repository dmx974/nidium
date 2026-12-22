/*
 * People: a body follows its bones, twice (this frame and the one before, for what moves to be known); its own shape is in
 * people-dress.ts, and what it's made of in people-surface.ts.
 */
import { BONES } from "../../animation/skeleton.ts";
import { Material, REACH } from "../meshes/people/body-file.ts";
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_LIGHT } from "./light.ts";
import { WGSL_DRESS } from "./people-dress.ts";
import { WGSL_RECORD } from "./people-record.ts";
import { WGSL_PEOPLE_SURFACE, surfaceOf } from "./people-surface.ts";

const WGSL_SKIN_VS = WGSL_RECORD + WGSL_DRESS + `
@group(1) @binding(0) var<storage, read> men: array<Man>;
@group(1) @binding(1) var<storage, read> bones: array<mat3x4f>;
@group(1) @binding(2) var<uniform> halves: vec4u;           // where the bones of this frame start, and the ones of the frame before, in people
struct MIn { @location(0) uv: vec2f, @location(1) joints: vec4u, @location(2) weights: vec4f, @location(3) pos: vec4f, @location(4) oct: vec2f, @location(5) who: u32 };
fn skinned(v: MIn, start: u32) -> mat3x4f {
    let o = (start + v.who) * ${BONES}u; var m = bones[o + v.joints.x] * v.weights.x;
    if (v.weights.y > 0.0) { m += bones[o + v.joints.y] * v.weights.y; }
    if (v.weights.z > 0.0) { m += bones[o + v.joints.z] * v.weights.z; }
    if (v.weights.w > 0.0) { m += bones[o + v.joints.w] * v.weights.w; }
    return m;
}
fn unfold(e: vec2f) -> vec3f { var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y)); let t = max(-n.z, 0.0); n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0); return normalize(n); }
`;

export const WGSL_PEOPLE_DEPTH = WGSL_FRAME + WGSL_SKIN_VS + `
@vertex fn vs(v: MIn) -> @builtin(position) vec4f { return fr.viewProj * vec4f(vec4f(shaped(v.pos.xyz * ${REACH}, v.who), 1.0) * skinned(v, halves.x), 1.0); }`;

const WGSL_BODY = WGSL_LIGHT + WGSL_SKIN_VS + `
struct MOut { @builtin(position) pos: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) lp: vec3f, @location(4) uv: vec2f, @location(5) @interpolate(flat) who: u32, @location(6) cur: vec4f, @location(7) prev: vec4f, @location(8) t0: vec3f, @location(9) t1: vec3f };
@vertex fn vs(v: MIn) -> MOut {
    let made = v.pos.xyz * ${REACH}; let p = vec4f(shaped(made, v.who), 1.0); let now = skinned(v, halves.x); let w = p * now; let z = p * skinned(v, halves.y); let n = unfold(v.oct); var o: MOut;
    o.wp = w; o.pos = fr.viewProj * vec4f(w, 1.0); o.cur = fr.viewProjU * vec4f(w, 1.0); o.prev = fr.prevViewProj * vec4f(z, 1.0);
    o.n = vec4f(n, 0.0) * now; o.lp = made; o.uv = v.uv; o.who = v.who; o.t0 = vec4f(1.0, 0.0, 0.0, 0.0) * now; o.t1 = vec4f(0.0, 1.0, 0.0, 0.0) * now;
    if (GLASSES && dresses[v.who].headTone.w < 0.5) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); }
    return o;
}
`;

export function peopleShader(material: Material): string {
    return `const GLASSES = ${material == Material.Glasses};\n` + WGSL_BODY + WGSL_PEOPLE_SURFACE + `
const BUMP_Y = 1.0;
@fragment fn fs(o: MOut, @builtin(front_facing) front: bool) -> GOut {
    dress = dresses[o.who]; let n = normalize(o.n) * select(-1.0, 1.0, front); let away = fr.cam.xyz - o.wp; let v = normalize(away);
    let ax = normalize(o.t0); let ay = normalize(o.t1); let i = Point(mat3x3f(ax, ay, cross(ax, ay)), o.lp, o.uv, o.wp, n, o.who, smoothstep(5.0, 1.2, length(away)), o.pos.xy); let wetness = max(men[o.who].v[P_Wet], fr.env.y * 0.7);
    ${surfaceOf(material)}
    return gout(s, o.wp, o.pos.xy, o.cur, o.prev);
}`;
}
