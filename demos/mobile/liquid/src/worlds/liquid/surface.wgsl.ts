/* From the particles to a surface: their heights, smoothed, the way it looks at each pixel, and the light it bends. */
import { SHARED } from "./shared.wgsl.ts";

/* Each particle is a ball. One pass keeps the highest point, the most foam, and adds the thicknesses */
export const BALLS = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read> drawn : array<vec4f>;
struct Ball {
    @builtin(position) pos : vec4f, @location(0) at : vec2f, @location(1) @interpolate(flat) z : vec3f
};
@vertex fn ball(@builtin(vertex_index) v : u32, @builtin(instance_index) i : u32) -> Ball {
    let d = drawn[i];
    let dense = floor(d.w) / 64.0;
    let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
    // A drop alone is smaller than what is in the mass
    let r = P.eye.w * mix(0.5, 1.0, sat(dense * 1.5));
    let k = P.eye.z / (P.eye.z + P.box.z - d.z);
    let at = P.eye.xy + (d.xy - 0.5 * P.box.xy - P.eye.xy) * k + corner * r * k;
    return Ball(vec4f(at / (0.5 * P.box.xy), 0.5, 1), corner, vec3f(d.z, r, fract(d.w)));
}
@fragment fn ball_color(b : Ball) -> @location(0) vec4f {
    let d = 1.0 - dot(b.at, b.at);
    if (d <= 0.0) { discard; }
    let h = sqrt(d) * b.z.y;
    return vec4f((b.z.x + h + 1.0) / 64.0, b.z.z, b.z.z * h, h * 0.55);
}
`;

/* The balls made one surface: a blur of the heights that keeps the edges, across then down */
export const SMOOTH = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var src : texture_2d<f32>;
@group(0) @binding(2) var dst : texture_storage_2d<rgba32float, write>;
override DX : i32 = 1;
override DY : i32 = 0;
override FIRST : bool = true;
fn take(at : vec2i) -> vec4f {
    let t = textureLoad(src, at, 0);
    if (FIRST) { return vec4f(t.x * 64.0, t.y, t.z / max(t.w, 0.01), t.w); }
    return t;
}
@compute @workgroup_size(8, 8) fn smooth_heights(@builtin(global_invocation_id) id : vec3u) {
    let size = vec2i(textureDimensions(src));
    let at = vec2i(id.xy);
    if (any(at >= size)) { return; }
    let middle = take(at);
    let cellPx = f32(size.x) / P.box.x;
    // As wide as the particles are apart
    let reach = i32(clamp(ceil(cellPx * 1.15), 3.0, 14.0));
    let s2 = 0.5 / (f32(reach * reach) * 0.2);
    let there = middle.x > 0.5;
    var sum = 0.0; var total = 0.0; var other = vec3f(0); var all = 0.0;
    for (var i = -reach; i <= reach; i++) {
        let q = clamp(at + vec2i(DX, DY) * i, vec2i(0), size - 1);
        let t = take(q);
        let g = exp(-f32(i * i) * s2);
        other += t.yzw * g; all += g;
        if (t.x < 0.5) { continue; }
        var h = t.x;
        if (there) {
            // What is far over hides, what is far under is behind
            if (h < middle.x - 2.2) { continue; }
            h = min(h, middle.x + 1.6);
        }
        sum += h * g; total += g;
    }
    other /= all;
    textureStore(dst, at, vec4f(select(0.0, sum / max(total, 1e-5), total > 0.0), other));
}
`;

/* The direction the surface looks at, with its height and its thickness, in a texture that can be stretched */
export const NORMALS = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var src : texture_2d<f32>;
@group(0) @binding(2) var normals : texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var extra : texture_storage_2d<rgba16float, write>;
fn height(at : vec2i, size : vec2i, h : f32) -> f32 {
    let t = textureLoad(src, clamp(at, vec2i(0), size - 1), 0).x;
    return select(t, h, t < 0.5);
}
@compute @workgroup_size(8, 8) fn normals_of(@builtin(global_invocation_id) id : vec3u) {
    let size = vec2i(textureDimensions(src));
    let at = vec2i(id.xy);
    if (any(at >= size)) { return; }
    let t = textureLoad(src, at, 0);
    let h = t.x;
    let cells = P.box.x / f32(size.x) * (P.eye.z + P.box.z - h) / P.eye.z;
    let s = 2;
    let l = height(at - vec2i(s, 0), size, h); let r = height(at + vec2i(s, 0), size, h);
    let u = height(at - vec2i(0, s), size, h); let d = height(at + vec2i(0, s), size, h);
    // On the side that changes the least: an edge isn't a slope
    let dx = select(r - h, h - l, abs(h - l) < abs(r - h)); let mx = 0.5 * (r - l);
    let dy = select(h - d, u - h, abs(u - h) < abs(h - d)); let my = 0.5 * (u - d);
    let far = 1.2;
    let slope = vec2f(select(dx, mx, abs(r - l) < far), select(dy, my, abs(u - d) < far)) / (cells * f32(s));
    let n = normalize(vec3f(-slope, 1.0));
    textureStore(normals, at, vec4f(n.xy, h / 32.0, t.w));
    textureStore(extra, at, vec4f(t.y, t.z, 0, 0));
}
`;

/*
 * Caustics: a sheet of light falls on the surface, is bent there, and is drawn where it lands on the floor. It's
 * as bright as it was gathered.
 */
export const CAUSTICS = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var normals : texture_2d<f32>;
override NX : u32 = 96u;
override NY : u32 = 208u;
struct Ray { @builtin(position) pos : vec4f, @location(0) was : vec2f, @location(1) to : vec2f };
@vertex fn sheet(@builtin(vertex_index) v : u32) -> Ray {
    let quad = v / 6u; let k = v % 6u;
    let corner = vec2u(select(0u, 1u, k == 1u || k == 2u || k == 4u), select(0u, 1u, k == 2u || k == 4u || k == 5u));
    let g = (vec2f(vec2u(quad % NX, quad / NX) + corner) / vec2f(f32(NX), f32(NY))) * 1.08 - 0.04;
    let at = (g - 0.5) * P.box.xy;
    let depth = P.eye.z / (P.eye.z + P.box.z);
    let seen = (P.eye.xy + (at - P.eye.xy) * depth) / P.box.xy + 0.5;
    let size = vec2f(textureDimensions(normals));
    let t = textureLoad(normals, vec2i(clamp(vec2f(seen.x, 1.0 - seen.y) * size, vec2f(0), size - 1.0)), 0);
    let h = t.z * 32.0 * smoothstep(0.1, 0.8, t.w);
    let n = normalize(vec3f(t.xy * 1.15, sqrt(max(1.0 - dot(t.xy, t.xy), 0.05))));
    let ray = refract(normalize(vec3f(0.20, -0.34, -1.0)), n, 1.0 / P.absorb.w);
    let flat_ = refract(normalize(vec3f(0.20, -0.34, -1.0)), vec3f(0, 0, 1), 1.0 / P.absorb.w);
    let to = at + (ray.xy / max(-ray.z, 0.2) - flat_.xy / -flat_.z) * h * 1.5;
    return Ray(vec4f(to / (0.5 * P.box.xy), 0, 1), at, to);
}
@fragment fn sheet_color(r : Ray) -> @location(0) vec4f {
    let before = abs(determinant(mat2x2f(dpdx(r.was), dpdy(r.was))));
    let after = abs(determinant(mat2x2f(dpdx(r.to), dpdy(r.to))));
    return vec4f(min(before / max(after, 1e-6), 12.0), 0, 0, 1);
}
`;
