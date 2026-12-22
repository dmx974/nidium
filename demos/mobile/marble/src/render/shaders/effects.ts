/* Crystals, rings, halos and sparks */

import { COMMON } from "./common.ts";

export const EFFECTS = COMMON + /* wgsl */`
struct Out {
    @builtin(position) at : vec4f,
    @location(0) world : vec3f,
    @location(1) color : vec4f,
    @location(2) uv : vec2f
};

fn spin(a : f32, v : vec3f) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(v.x * c + v.z * s, v.y, v.z * c - v.x * s);
}

// An octahedron, turning and bobbing
@vertex fn crystal(@location(0) v : vec3f, @location(1) pos : vec4f, @location(2) color : vec4f) -> Out {
    var o : Out;
    let t = g.eye.w;
    var p = spin(t * 1.8 + pos.x * 3.0 + pos.z, v * vec3f(0.2, 0.34, 0.2) * pos.w);
    p += pos.xyz + vec3f(0.0, sin(t * 2.4 + pos.z) * 0.08, 0.0);
    o.world = p;
    o.color = color;
    o.at = g.viewProj * vec4f(p, 1.0);
    return o;
}

@fragment fn gem(i : Out) -> @location(0) vec4f {
    var n = normalize(cross(dpdx(i.world), dpdy(i.world)));
    let v = normalize(g.eye.xyz - i.world);
    if (dot(n, v) < 0.0) { n = -n; }
    let rd = reflect(-v, n);
    let fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    let facet = 0.35 + 0.65 * max(dot(n, normalize(vec3f(0.4, 0.7, 0.5))), 0.0);
    let spark = pow(max(dot(rd, g.sun.xyz), 0.0), 30.0) * 5.0;
    let col = i.color.rgb * (0.55 + facet * 1.4) + skyColor(rd) * (0.15 + fres) + vec3f(spark);
    return vec4f(col, dot(i.world - g.eye.xyz, g.fwd.xyz));
}

// A ring : flat on the floor, or upright. ring = (radius, tube, upright, yaw)
@vertex fn ring(@location(0) v : vec4f, @location(1) pos : vec4f, @location(2) ring_ : vec4f, @location(3) color : vec4f) -> Out {
    var o : Out;
    let t = g.eye.w;
    // v : angle around, angle of the tube
    let a = v.x + t * pos.w;
    let around = vec3f(cos(a), sin(a), 0.0);
    var p = around * ring_.x + (around * cos(v.y) + vec3f(0.0, 0.0, sin(v.y))) * ring_.y;
    if (ring_.z < 0.5) { p = vec3f(p.x, p.z, p.y); }
    p = spin(ring_.w, p) + pos.xyz;
    o.world = p;
    // beads of light running around
    let bead = 0.55 + 0.45 * sin(v.x * 3.0 - t * 4.0);
    o.color = vec4f(color.rgb * (0.35 + color.a * (0.6 + bead)), 1.0);
    o.at = g.viewProj * vec4f(p, 1.0);
    return o;
}

@fragment fn solidColor(i : Out) -> @location(0) vec4f {
    return vec4f(i.color.rgb, dot(i.world - g.eye.xyz, g.fwd.xyz));
}

fn corner(i : u32) -> vec2f {
    return vec2f(f32((i << 1u) & 2u), f32(i & 2u)) - 1.0;   // a triangle strip of 4
}

// Halos, beams, portal discs : quads facing the camera. size = (half width, half height, kind)
@vertex fn halo(@builtin(vertex_index) i : u32, @location(0) pos : vec4f, @location(1) size : vec4f, @location(2) color : vec4f) -> Out {
    var o : Out;
    let c = corner(i);
    var right = normalize(cross(g.fwd.xyz, vec3f(0.0, 1.0, 0.0)));
    var up = cross(right, g.fwd.xyz);
    if (size.z > 0.5) { up = vec3f(0.0, 1.0, 0.0); }   // beams and discs stand
    let p = pos.xyz + right * c.x * size.x + up * c.y * size.y;
    o.world = p;
    o.uv = c;
    o.color = vec4f(color.rgb * color.a, size.z);
    o.at = g.viewProj * vec4f(p, 1.0);
    return o;
}

@fragment fn glow(i : Out) -> @location(0) vec4f {
    let t = g.eye.w;
    var k = 0.0;
    if (i.color.w < 0.5) {
        let r = length(i.uv);
        k = pow(max(1.0 - r, 0.0), 2.2);
    } else if (i.color.w < 1.5) {
        // a column of light
        let x = 1.0 - abs(i.uv.x);
        let y = 1.0 - (i.uv.y * 0.5 + 0.5);
        k = pow(x, 3.0) * y * y * (0.7 + 0.3 * sin(i.uv.y * 9.0 - t * 4.0 + i.uv.x * 2.0));
    } else {
        // the veil of a gate : a slow whirl
        let r = length(i.uv);
        let a = atan2(i.uv.y, i.uv.x);
        k = smoothstep(1.0, 0.75, r) * (0.25 + 0.75 * pow(0.5 + 0.5 * sin(a * 3.0 + r * 9.0 - t * 4.0), 2.0)) * (0.35 + r);
    }
    return vec4f(i.color.rgb * k, 0.0);
}

// Sparks : thrown once, then computed from their age. a = (position, birth), b = (velocity, life), c = (color, size)
@vertex fn spark(@builtin(vertex_index) i : u32, @location(0) a : vec4f, @location(1) b : vec4f, @location(2) c_ : vec4f) -> Out {
    var o : Out;
    let age = g.eye.w - a.w;
    if (age < 0.0 || age > b.w) {
        o.at = vec4f(2.0, 2.0, 2.0, 1.0);
        return o;
    }
    let k = age / b.w;
    let drag = (1.0 - exp(-age * 2.0)) / 2.0;
    let p = a.xyz + b.xyz * drag + vec3f(0.0, -3.5 * age * age, 0.0);
    let q = corner(i);
    let right = normalize(cross(g.fwd.xyz, vec3f(0.0, 1.0, 0.0)));
    let up = cross(right, g.fwd.xyz);
    let s = c_.w * (1.0 - k * 0.6);
    o.world = p + (right * q.x + up * q.y) * s;
    o.uv = q;
    o.color = vec4f(c_.rgb * (1.0 - k * k), 0.0);
    o.at = g.viewProj * vec4f(o.world, 1.0);
    return o;
}

// The air : motes of dust, embers or snow that live around the marble
@vertex fn mote(@builtin(vertex_index) i : u32, @builtin(instance_index) n : u32) -> Out {
    var o : Out;
    let f = f32(n);
    let t = g.eye.w;
    let theme = g.sun.w;
    var p = vec3f(hash(vec3f(f, 1.0, 0.0)), hash(vec3f(f, 2.0, 0.0)), hash(vec3f(f, 3.0, 0.0))) * vec3f(26.0, 14.0, 30.0);
    var rise = 0.25;
    if (theme > 1.5) { rise = -0.9; } else if (theme > 0.5) { rise = 0.7; }
    p += vec3f(sin(t * 0.3 + f) * 0.8, t * rise, cos(t * 0.23 + f * 2.0) * 0.6);
    // wrapped around the marble
    let box = vec3f(26.0, 14.0, 30.0);
    let at = g.marble.xyz + vec3f(0.0, 1.0, -4.0);
    p = fract((p - at) / box + 0.5) * box - box * 0.5 + at;
    let q = corner(i);
    let right = normalize(cross(g.fwd.xyz, vec3f(0.0, 1.0, 0.0)));
    let up = cross(right, g.fwd.xyz);
    let s = 0.018 + 0.03 * hash(vec3f(f, 4.0, 0.0));
    o.world = p + (right * q.x + up * q.y) * s;
    o.uv = q;
    var c = vec3f(1.0, 0.82, 0.5);
    if (theme > 1.5) { c = vec3f(0.8, 0.92, 1.0); } else if (theme > 0.5) { c = mix(vec3f(0.1, 0.9, 1.0), vec3f(1.0, 0.2, 0.8), step(0.5, hash(vec3f(f, 5.0, 0.0)))); }
    let twinkle = 0.55 + 0.45 * sin(t * 2.0 + f * 7.0);
    o.color = vec4f(c * twinkle * 1.1, 0.0);
    o.at = g.viewProj * vec4f(o.world, 1.0);
    return o;
}

@fragment fn dot_(i : Out) -> @location(0) vec4f {
    let k = max(1.0 - length(i.uv), 0.0);
    return vec4f(i.color.rgb * k * k * 1.6, 0.0);
}
`;

/* ---------------------------------------------------------------- the sky, drawn at half size */
