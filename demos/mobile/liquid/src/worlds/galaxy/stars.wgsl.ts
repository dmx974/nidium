/*
 * A million stars. Each one has a home that moves (an orbit, a place in a cloud), a spring brings it back there, and
 * fingers are wells that pull it away. The arms of the spirals are ellipses that turn a little more the wider they
 * are: they last, where real arms would wind up.
 */
import { TOUCHES } from "../../gpu/common.wgsl.ts";

/** Where the groups of numbers of |Params| are */
export const PARAMS = { size: 0, right: 4, up: 8, ahead: 12, lens: 16, motion: 20, well: 24, look: 28, core: 32, warm: 36, cool: 40, spark: 44, gas: 48, sky: 52, count: 56 } as const;

export const SHARED = `
struct Params {
    size : vec4f,       // pixels across and down, stars, pixels per point
    right : vec4f,      // the eye: its axes, then how far it is,
    up : vec4f,         // the length of its lens in pixels,
    ahead : vec4f,      // the shape (0 spiral, 1 nebula, 2 ring, 3 collision)
    lens : vec4f,       // what is sharp (distance), how wide the lens is open (pixels), light of a star, what stays of the last frame
    motion : vec4f,     // time, seconds of a step, how strong the springs are, 1 to start at home
    well : vec4f,       // how a finger pulls, how wide, how it makes them turn, a random number
    look : vec4f,       // gas, dust, light of the middle, the light of the interface
    core : vec4f, warm : vec4f, cool : vec4f, spark : vec4f, gas : vec4f, sky : vec4f
};
struct Star { at : vec3f, tint : f32, speed : vec3f, heat : f32 };
const SUN = vec3f(0.795, 0.445, 0.413);
const PLANET = 0.34;
/* In the axes of the eye */
fn seen(p : vec3f) -> vec3f { return vec3f(dot(p, P.right.xyz), dot(p, P.up.xyz), dot(p, P.ahead.xyz) + P.right.w); }
fn spin(p : vec2f, a : f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(p.x * c - p.y * s, p.x * s + p.y * c); }
/* Two galaxies that fall around each other */
fn center(which : f32, t : f32) -> vec3f {
    let a = t * 0.16 + 0.9;
    let d = 0.50 + 0.17 * cos(t * 0.23);
    let s = select(1.0, -0.72, which > 0.5);
    return vec3f(cos(a) * d * s, sin(a) * d * s, 0.12 * s * sin(t * 0.21));
}
`;

/** Where each star lives. Done once per shape */
export const PLAN = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read_write> homes : array<vec4f>;
fn bell(a : f32, b : f32) -> vec2f { let l = sqrt(-2.0 * log(max(a, 1e-6))); return vec2f(cos(b * 2.0 * PI), sin(b * 2.0 * PI)) * l; }
fn noise3(p : vec3f) -> f32 {
    let z = floor(p.z); let f = fract(p.z); let u = f * f * (3.0 - 2.0 * f);
    return mix(noise2(p.xy + z * vec2f(37.0, 17.0)), noise2(p.xy + (z + 1.0) * vec2f(37.0, 17.0)), u);
}
fn cloud(p0 : vec3f) -> f32 {
    var p = p0; var a = 0.5; var s = 0.0;
    for (var i = 0; i < 4; i++) { s += a * noise3(p); p = p.yzx * 2.03 + 11.7; a *= 0.5; }
    return s;
}
fn ridge(p : vec3f) -> f32 { return noise3(p) * 0.72 + noise3(p.yzx * 2.1 + 5.0) * 0.28; }
@compute @workgroup_size(64) fn plan(@builtin(global_invocation_id) id : vec3u) {
    let i = id.x;
    if (i >= u32(P.size.z)) { return; }
    let r = vec4f(hash11(i * 11u), hash11(i * 11u + 1u), hash11(i * 11u + 2u), hash11(i * 11u + 3u));
    let q = vec4f(hash11(i * 11u + 4u), hash11(i * 11u + 5u), hash11(i * 11u + 6u), hash11(i * 11u + 7u));
    let g = bell(r.x, r.y); let k = bell(q.x, q.y);
    var tint = r.w * 0.98;
    var h : vec4f;
    if (P.ahead.w < 0.5 || P.ahead.w > 2.5) {
        let two = P.ahead.w > 2.5 && r.z > 0.56;
        if (q.z < 0.10) {
            h = vec4f(vec3f(g, k.x * 0.7) * 0.10 * (0.15 + 1.5 * q.w * q.w), select(1.0, 3.0, two) + tint);
        } else {
            // Many near the middle, few far away, thinner outside
            let wide = 0.05 + 0.36 * -log(max(1.0 - q.w * 0.955, 1e-4)) * 0.92;
            h = vec4f(wide, r.y * 2.0 * PI, k.x * 0.016 * (0.5 + 1.0 / (0.6 + wide * 2.0)) + k.y * 0.006, select(0.0, 2.0, two) + tint);
        }
    } else if (P.ahead.w < 1.5) {
        // What an explosion left: shells that noise tears into threads
        var d = normalize(vec3f(g, k.x) + 1e-5);
        let deep = cloud(d * 1.7 + 3.0);
        // Each family gathers along the lines where the noise has one height: threads, thinner than the noise
        let level = 0.38 + 0.08 * floor(r.z * 3.0);
        let s = select(2.6, 4.6, q.z < 0.33); let e = 0.03;
        var off = 1.0;
        for (var n = 0; n < 5; n++) {
            let c = ridge(d * s);
            let slope = vec3f(ridge(d * s + vec3f(e, 0, 0)) - c, ridge(d * s + vec3f(0, e, 0)) - c, ridge(d * s + vec3f(0, 0, e)) - c) / e;
            off = level - c;
            d = normalize(d + slope * off / (dot(slope, slope) + 0.05) / s * (0.25 + 0.6 * q.x));
        }
        tint *= mix(0.45, 1.0, exp(-abs(off) * 30.0));
        let shell = select(0.92, 0.50, q.z < 0.33) * (0.62 + 0.80 * deep);
        let far = shell * (1.0 - 0.30 * pow(q.w, 5.0)) + k.y * 0.004;
        h = vec4f(d * far * vec3f(1.0, 0.82, 0.86), 6.0 + tint);
        if (q.z > 0.965) { h = vec4f(vec3f(g, k.x) * 0.5, 6.0 + tint); }
    } else {
        // Rings and the gaps between them
        var wide = 0.50 + 0.66 * sqrt(q.w);
        let band = noise2(vec2f(wide * 26.0, 3.0)) * 0.6 + noise2(vec2f(wide * 90.0, 9.0)) * 0.4;
        if (r.z > band * 1.7 - 0.12) { wide += (noise2(vec2f(wide * 26.0 + 5.0, 8.0)) - 0.5) * 0.10; }
        if (wide > 0.853 && wide < 0.893) { wide += select(-0.045, 0.045, r.z > 0.5); }
        h = vec4f(wide, r.y * 2.0 * PI, k.x * 0.0022, 4.0 + tint);
    }
    homes[i] = h;
}
`;

export const MOVE = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var<storage, read> homes : array<vec4f>;
@group(0) @binding(3) var<storage, read_write> stars : array<Star>;
@group(0) @binding(4) var<storage, read_write> counted : array<atomic<u32>>;
fn disc(h : vec4f, t : f32) -> vec3f {
    let a = h.x;
    let turn = h.y - t * 0.55 / (0.16 + a);
    let p = vec2f(cos(turn), sin(turn) * (0.80 + 0.1 * a)) * a;
    return vec3f(spin(p, -3.7 * log(a + 0.02) - t * 0.05), h.z * (1.0 + a) + 0.035 * a * a * sin(turn * 1.0 + a * 4.0));
}
fn home(h : vec4f, t : f32) -> vec3f {
    let kind = floor(h.w);
    if (kind == 0.0) {
        let p = disc(h, t);
        if (P.ahead.w < 2.5) { return p; }
        // The one that passes pulls the arms after it
        let other = center(1.0, t) - center(0.0, t);
        return center(0.0, t) + p * 0.62 + other * 0.38 * h.x * h.x * smoothstep(-0.3, 1.0, dot(normalize(p.xy + 1e-4), normalize(other.xy)));
    }
    if (kind == 1.0) { return vec3f(spin(h.xy, -t * 0.8), h.z) + select(vec3f(0), center(0.0, t), P.ahead.w > 2.5); }
    if (kind == 2.0) {
        let p = disc(h, -t * 1.2).yzx;
        let other = center(0.0, t) - center(1.0, t);
        return center(1.0, t) + vec3f(p.x, p.y * 0.5 + p.z * 0.75, p.z * 0.6 - p.y) * 0.46 + other * 0.42 * h.x * h.x * smoothstep(-0.2, 1.0, dot(normalize(p.xz + 1e-4), normalize(other.xy)));
    }
    if (kind == 3.0) { return center(1.0, t) + h.xyz * 0.8; }
    if (kind == 4.0) { let a = h.y - t * 0.16 / pow(h.x, 1.5); return vec3f(cos(a) * h.x, sin(a) * h.x, h.z); }
    let breath = 1.0 + 0.025 * sin(t * 0.4 + length(h.xyz) * 6.0);
    return vec3f(spin(h.xy, t * 0.045 * (1.4 - length(h.xyz))), h.z).xzy * breath;
}
@compute @workgroup_size(64) fn move_star(@builtin(global_invocation_id) id : vec3u) {
    let i = id.x;
    if (i >= u32(P.size.z)) { return; }
    let h = homes[i];
    let t = P.motion.x; let dt = P.motion.y;
    let goal = home(h, t);
    let going = (goal - home(h, t - 0.02)) / 0.02;
    var s = stars[i];
    if (P.motion.w > 0.5) { s = Star(goal * 0.02, 0.0, goal * 0.4, 1.0); }

    let mine = 0.7 + 0.6 * hash11(i * 5u + 2u);
    var hold = P.motion.z * mine;
    var push = vec3f(0);
    for (var k = 0; k < ${TOUCHES}; k++) {
        let T = F.touch[k];
        if (T.flow.z < 0.004) { continue; }
        // The finger is on the glass: its well is where its ray crosses the plane of the stars
        let ray = (T.at.xy - 0.5) * P.size.xy * vec2f(1.0, -1.0) / P.up.w;
        let way = P.right.xyz * ray.x + P.up.xyz * ray.y + P.ahead.xyz;
        let eye = -P.ahead.xyz * P.right.w;
        let flat_ = select(-eye.z / way.z, P.right.w, abs(way.z) < 0.22);
        let well = eye + way * clamp(flat_, P.right.w * 0.55, P.right.w * 1.6);
        let d = well - s.at; let far = dot(d, d) + 0.0016;
        let near = exp(-far / (P.well.y * P.well.y));
        let pull = P.well.x * T.flow.z / (far + 0.035);
        push += d * pull * (0.25 + 0.75 * near);
        // Close to it they fall in a spiral, the faster the closer
        let r = sqrt(far);
        let around = cross(P.ahead.xyz, d) / r * P.well.z * (0.35 + 0.9 * r / (r * r + 0.03)) * 0.35 + d * 1.1 + P.ahead.xyz * dot(d, P.ahead.xyz) * 2.0;
        s.speed += (around - s.speed) * (1.0 - exp(-dt * 6.0 * near * near * T.flow.z));
        hold *= 1.0 - 0.93 * near * T.flow.z;
    }
    s.speed += (push + (goal - s.at) * hold) * dt;
    s.speed += (going - s.speed) * (1.0 - exp(-dt * 1.7 * sqrt(max(hold, 0.02))));
    let fast = length(s.speed);
    s.speed *= min(1.0, 7.0 / max(fast, 0.001));
    s.at += s.speed * dt;
    let apart = length(s.speed - going);
    s.heat += (min(apart * 0.55, 2.5) - s.heat) * (1.0 - exp(-dt * select(1.4, 9.0, apart * 0.55 > s.heat)));
    s.tint = h.w;
    if (!(dot(s.at, s.at) < 400.0) || !(s.heat < 1e3)) {
        s = Star(goal, h.w, vec3f(0), 0.0);
        atomicAdd(&counted[1], 1u);
    }
    stars[i] = s;
    if ((i & 63u) == 0u) { atomicAdd(&counted[0], u32(min(apart, 4.0) * 256.0)); }
}
`;
