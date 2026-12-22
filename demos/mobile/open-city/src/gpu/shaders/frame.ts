/*
 * What every shader shares: the view and the time (one record per view in one buffer, chosen by a dynamic
 * offset: the eye, the cascades of the shadow, a face of the environment), hashes and rotations.
 */
import { PLAN_WGSL } from "./plan.ts";

export const WGSL_FRAME = PLAN_WGSL + `
struct Frame {
    viewProj: mat4x4f,          // jittered (TAA)
    viewProjU: mat4x4f,         // not jittered
    prevViewProj: mat4x4f,      // of the frame before, not jittered
    invViewProj: mat4x4f,       // of viewProj
    shadow: array<mat4x4f, 4>,  // near, middle, far, then the one around the player
    cam: vec4f,                 // position, time
    key: vec4f,                 // direction to the sun or the moon, 1 for the sun
    sun: vec4f,                 // direction to the sun, dt
    size: vec4f,                // of what is drawn in: w, h, 1/w, 1/h
    jitter: vec4f,              // in uv, 1: without what was before (to compare), 0 after a cut
    env: vec4f,                 // night, wet, rain, cloud cover
    wind: vec4f,                // x, z, frame number, time of the clouds
    split: vec4f,               // the radius of each cascade
    player: vec4f,              // position, heading
    more: vec4f,                // flash (lightning), speed blur, lamps on (0 to 1), haze
    detail: vec4f               // quality (0 phone, 1 high, 2 cinema), texel of the shadow map, 1: the last cascade has the city, how much finer than its pixels the picture is drawn (see footprint)
};
@group(0) @binding(0) var<uniform> fr: Frame;

fn hash11(p: f32) -> f32 { var x = fract(p * 0.1031); x *= x + 33.33; x *= x + x; return fract(x); }
fn hash21(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash22(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
fn hash31(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn hsv(c: vec3f) -> vec3f { let p = abs(fract(c.xxx + vec3f(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3f(1.0), clamp(p - 1.0, vec3f(0.0), vec3f(1.0)), c.y); }
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn sq(x: f32) -> f32 { return x * x; }
// Interleaved gradient noise, another one at each frame: TAA averages it
fn ign(px: vec2f) -> f32 { let p = px + 5.588238 * (fr.wind.z % 64.0); return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn rotY(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }
fn rotX(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(p.x, c * p.y - s * p.z, c * p.z + s * p.y); }
fn rotZ(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * p.x - s * p.y, c * p.y + s * p.x, p.z); }
fn velocity(cur: vec4f, prev: vec4f) -> vec2f { return (cur.xy / cur.w - prev.xy / prev.w) * vec2f(0.5, -0.5); }
`;
