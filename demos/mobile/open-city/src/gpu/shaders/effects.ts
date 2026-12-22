/*
 * What is blended over the scene: the shade under cars and people, smoke and sparks (moved by their vertex shader from the time they were born), tire
 * marks, rain, and the pillars of light of the missions.
 */
import { WGSL_LIGHT } from "./light.ts";
import type { CarType } from "../../physics/car-types.ts";

export const WGSL_PARTICLES = WGSL_LIGHT + `
struct Part { p: vec4f, v: vec4f, c: vec4f, m: vec4f };       // position + time of birth; speed + life; color, opacity; size, growth, kind (0 smoke, 1 spark, 2 drops, 3 dust), drag
@group(1) @binding(0) var<storage, read> parts: array<Part>;
struct POut { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) c: vec4f, @location(2) @interpolate(flat) kind: f32, @location(3) wp: vec3f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
    let q = parts[ii]; var o: POut; let age = fr.cam.w - q.p.w; let life = q.v.w;
    if (age < 0.0 || age > life || life <= 0.0) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); return o; }
    let k = age / life; let drag = (1.0 - exp(-age * q.m.w)) / max(q.m.w, 0.01);
    var p = q.p.xyz + q.v.xyz * drag; let g = select(select(0.9, -9.0, q.m.z == 1.0 || q.m.z == 2.0), 0.25, q.m.z == 3.0);
    p.y += 0.5 * g * age * age + 0.0; if (q.m.z < 0.5 || q.m.z > 2.5) { p += vec3f(fr.wind.x, 0.0, fr.wind.y) * age * 0.7; p.y = max(p.y, 0.1); }
    let size = q.m.x + q.m.y * sqrt(k);
    let c = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
    let f = normalize(fr.cam.xyz - p); let r = normalize(cross(vec3f(0.0, 1.0, 0.0), f)); let u = cross(f, r);
    var w = p + (r * c.x + u * c.y) * size;
    if (q.m.z == 1.0) { let vel = q.v.xyz * exp(-age * q.m.w) + vec3f(0.0, g * age, 0.0); let a = normalize(vel); w = p + a * c.y * 0.16 + normalize(cross(a, f)) * c.x * 0.012; }
    o.pos = fr.viewProj * vec4f(w, 1.0); o.uv = c; o.kind = q.m.z; o.wp = p;
    o.c = vec4f(q.c.rgb, q.c.a * (1.0 - k) * smoothstep(0.0, 0.06, k + 0.03) * select(smoothstep(1.5, 6.0, distance(p, fr.cam.xyz)), 1.0, q.m.z == 1.0)); return o;
}
@fragment fn fs(i: POut) -> @location(0) vec4f {
    let r = length(i.uv); if (i.kind == 1.0) { return vec4f(i.c.rgb * i.c.a * 14.0, 0.0); }
    let n = textureSample(noiseTex, smpR, i.uv * 0.13 + i.wp.xz * 0.05 + i.wp.y * 0.03).r;
    let a = i.c.a * smoothstep(1.0, 0.25, r + (n - 0.5) * 1.1 * step(i.kind, 0.5)) ;
    let lit = light.key.rgb * 0.16 * (0.6 + 0.4 * i.uv.y) + irradiance(vec3f(0.0, 1.0, 0.0)) * 0.8;
    return vec4f(haze(i.c.rgb * lit, i.wp) * a, a);
}`;

export const WGSL_MARKS = WGSL_LIGHT + `
struct Mark { a: vec4f, b: vec4f };                          // the two ends (x, z); half width, darkness, time, height
@group(1) @binding(0) var<storage, read> marks: array<Mark>;
struct POut { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) k: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
    let m = marks[ii]; var o: POut; let d = m.a.zw - m.a.xy; let l = max(length(d), 1e-3); let s = vec2f(-d.y, d.x) / l * m.b.x; let e = d / l * 0.002;
    let c = vec2f(f32(vi & 1u), f32(vi >> 1u)); let p = mix(m.a.xy - e, m.a.zw + e, c.y) + s * (c.x * 2.0 - 1.0);
    o.pos = fr.viewProj * vec4f(p.x, m.b.w + 0.012, p.y, 1.0); if (m.b.y <= 0.0) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); }
    o.uv = c; o.k = m.b.y * (1.0 - smoothstep(25.0, 45.0, fr.cam.w - m.b.z)); return o;
}
@fragment fn fs(i: POut) -> @location(0) vec4f { let e = smoothstep(0.0, 0.2, i.uv.x) * smoothstep(1.0, 0.8, i.uv.x); return vec4f(vec3f(0.0), i.k * e * (0.7 + 0.3 * step(0.5, fract(i.uv.x * 4.0)))); }`;

export const WGSL_RAIN = WGSL_LIGHT + `
struct POut { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) wp: vec3f, @location(2) @interpolate(flat) splash: f32, @location(3) @interpolate(flat) life: f32, @location(4) @interpolate(flat) near: f32 };
const SPLASH = 0.03;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
    var o: POut; let h = vec3f(hash11(f32(ii) * 0.37 + 0.1), hash11(f32(ii) * 0.73 + 5.0), hash11(f32(ii) * 1.13 + 9.0));
    let c = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0; let box = vec3f(26.0, 16.0, 26.0); let vel = vec3f(fr.wind.x * 3.0, -13.0 - 3.0 * h.y, fr.wind.y * 3.0);
    let splash = ii % 3u == 0u;
    var p = h * box + select(vel, vec3f(0.0), splash) * fr.cam.w; let org = fr.cam.xyz - box * 0.5;
    p = org + (p - org) - floor((p - org) / box) * box;
    var w: vec3f; var life = 0.0; let away = distance(p, fr.cam.xyz);
    // A drop close to the lens is out of focus: it never gets wider in the picture, and goes before it's in front of it
    o.near = select(smoothstep(1.5, 4.0, away), 1.0, splash);
    if (splash) {                                               // where a drop lands
        let t = fract(fr.cam.w * 3.0 + h.y); let k = floor(fr.cam.w * 3.0 + h.y); let q = hash22(vec2f(f32(ii), k)) * box.xz; let g = org.xz + q - floor((org.xz + q - org.xz) / box.xz) * box.xz;
        let y = select(groundHeight(g), CURB, abs(g.x - round(g.x / PX) * PX) > RW && abs(g.y - Z0 - round((g.y - Z0) / PZ) * PZ) > RW && g.x > SHORE);
        w = vec3f(g.x + c.x * SPLASH, y + 0.012, g.y + c.y * SPLASH); o.uv = c; life = t / 0.45;       // a ring that opens for 0.15 s
    } else { let a = normalize(vel); let s = normalize(cross(a, p - fr.cam.xyz)); w = p + a * c.y * 0.28 + s * c.x * min(0.0045, 0.0012 * away); o.uv = c; }
    o.splash = select(0.0, 1.0, splash); o.wp = w; o.pos = fr.viewProj * vec4f(w, 1.0);
    o.life = life; if (h.x * 0.999 > fr.env.z || life > 1.0 || o.near <= 0.0) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); } return o;
}
@fragment fn fs(i: POut) -> @location(0) vec4f {
    if (i.splash > 0.5) {
        let r = length(i.uv); let at = 0.25 + 0.6 * i.life; let ring = smoothstep(0.24, 0.06, abs(r - at)) * (1.0 - i.life);
        return vec4f(irradiance(vec3f(0.0, 1.0, 0.0)) * 0.25 * ring, ring * 0.12);
    }
    let v = normalize(fr.cam.xyz - i.wp); var c = light.horizon.rgb * 0.85 + lampLight(i.wp, v, v, surf(vec3f(1.0), 1.0, v), vec3f(1.2), vec3f(0.0)) * 1.6;
    let a = 0.20 * i.near * (1.0 - i.uv.y * i.uv.y); return vec4f(c * a, a * 0.5);
}`;

export const WGSL_BEACONS = WGSL_LIGHT + `
struct Beacon { p: vec4f, c: vec4f };                        // position + radius, color + strength
struct Beacons { list: array<Beacon, 8> };
@group(1) @binding(0) var<uniform> b: Beacons;
struct POut { @builtin(position) pos: vec4f, @location(0) h: f32, @location(1) @interpolate(flat) c: vec4f, @location(2) a: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
    let q = b.list[ii]; let k = vi / 6u; let c = array(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0))[vi % 6u];
    let a = (f32(k) + c.x) / 32.0 * 6.2831853; var o: POut; let r = q.p.w * (1.0 + 0.03 * sin(fr.cam.w * 3.0));
    o.pos = fr.viewProj * vec4f(q.p.xyz + vec3f(cos(a) * r, c.y * 2.6 * q.p.w * 0.5, sin(a) * r), 1.0); o.h = c.y; o.c = q.c; o.a = a; return o;
}
@fragment fn fs(i: POut) -> @location(0) vec4f {
    let e = pow(1.0 - i.h, 2.2) * (0.75 + 0.25 * sin(i.a * 12.0 + fr.cam.w * 2.0)) + 0.9 * smoothstep(0.035, 0.0, i.h);
    let m = 1.0 + lum(light.key.rgb) * 0.12; return vec4f(i.c.rgb * e * i.c.a * m, e * i.c.a * 0.35);
}`;

/* What the sky doesn't reach: under a car and around the feet of somebody, closer than the ambient occlusion sees */
const contact = (data: string, place: string): string => WGSL_LIGHT + data + `
struct POut { @builtin(position) pos: vec4f, @location(0) at: vec2f, @location(1) @interpolate(flat) half: vec3f, @location(2) k: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
    let c = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0; var o: POut; var middle: vec4f; var half: vec3f;       // place + yaw; half width, half length, how far it fades
    ${place}
    let at = c * (half.xy + half.z); let w = middle.xyz + rotY(vec3f(at.x, 0.015, at.y), middle.w); let d = distance(w, fr.cam.xyz);
    o.pos = fr.viewProj * vec4f(w, 1.0); if (half.x <= 0.0 || d > 70.0) { o.pos = vec4f(0.0, 0.0, -1.0, 1.0); }
    o.at = at; o.half = half; o.k = smoothstep(70.0, 45.0, d); return o;
}
@fragment fn fs(i: POut) -> @location(0) vec4f {
    let q = max(abs(i.at) - i.half.xy + i.half.z, vec2f(0.0)); let e = 1.0 - smoothstep(0.0, 2.0 * i.half.z, length(q));
    return vec4f(0.0, 0.0, 0.0, 0.72 * e * i.k);
}`;

export const contactOfCars = (types: readonly CarType[]): string => contact(`
struct Car { p: vec4f, q: vec4f, pp: vec4f, col: vec4f, f: vec4f, d: vec4f, e: vec4f, g: vec4f };
@group(1) @binding(0) var<storage, read> cars: array<Car>;
const HALF = array<vec2f, ${types.length}>(${types.map((t) => `vec2f(${(t.W / 2 - 0.12).toFixed(3)}, ${(t.L / 2 - 0.15).toFixed(3)})`).join(", ")});`,
`let car = cars[ii]; middle = car.p; if (car.col.w >= 0.0) { half = vec3f(HALF[u32(car.col.w)], 0.28); }`);

export const WGSL_CONTACT_PEOPLE = contact(`
struct Man { p: vec4f, pp: vec4f, a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, g: vec4f, h: vec4f };
@group(1) @binding(0) var<storage, read> men: array<Man>;`, "middle = men[ii].p; half = vec3f(0.15, 0.13, 0.13); if (men[ii].p.y < -50.0) { half.x = 0.0; }");
