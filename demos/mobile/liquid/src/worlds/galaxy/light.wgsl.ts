/*
 * The light of the stars: each one adds its color to a pixel, somewhere in the disc its lens makes of it, and the
 * frames add up. Their gas is the same picture, blurred, that dust hides in places. The nearest are drawn one by one.
 */
import { SHARED } from "./stars.wgsl.ts";

const COLOR = SHARED + `
fn color(s : Star) -> vec3f {
    let kind = floor(s.tint); let mine = fract(s.tint);
    var c : vec3f;
    if (kind < 4.0) {
        let middle = select(vec3f(0), center(select(0.0, 1.0, kind > 1.5), P.motion.x), P.ahead.w > 2.5);
        let far = length(s.at - middle) * select(1.0, 1.7, P.ahead.w > 2.5);
        c = mix(P.core.rgb, P.warm.rgb, smoothstep(0.02, 0.30, far));
        // The second galaxy is an older one, without blue stars
        let arms = select(P.cool.rgb, P.warm.rgb * vec3f(1.0, 0.85, 0.7), kind > 1.5);
        c = mix(c, arms, smoothstep(0.16, 0.80, far + (mine - 0.5) * 0.45));
        if (mine > 0.955) { c = P.spark.rgb * 2.2; }
        c *= 0.35 + 1.5 * mine * mine;
    } else if (kind < 5.0) {
        // The rings: ice and dust, in the shadow of the planet on one side
        let wide = length(s.at.xy);
        c = mix(P.warm.rgb, P.cool.rgb, smoothstep(0.3, 0.7, noise2(vec2f(wide * 21.0, 1.0)))) * (0.45 + 0.8 * noise2(vec2f(wide * 60.0, 4.0)));
        let along = dot(s.at, normalize(SUN)); let off = length(s.at - normalize(SUN) * along);
        c *= 1.0 - 0.94 * smoothstep(PLANET * 1.04, PLANET * 0.92, off) * step(along, 0.0);
        if (mine > 0.97) { c = P.spark.rgb * 1.8; }
    } else {
        let far = length(s.at);
        c = mix(P.cool.rgb, P.warm.rgb, smoothstep(0.35, 0.80, far + (mine - 0.5) * 0.12));
        c = mix(c, P.core.rgb, smoothstep(0.90, 1.12, far));
        if (mine > 0.955) { c = P.spark.rgb * 2.6; }
        c *= 0.4 + 1.2 * mine * mine;
    }
    // Speed is heat
    return mix(c, (P.spark.rgb * 0.6 + 0.5) * (0.5 + mine), sat(s.heat * 0.42)) * (1.0 + 0.9 * s.heat);
}
/* What is behind the planet isn't seen */
fn hidden(p : vec3f) -> bool {
    if (P.ahead.w < 1.5 || P.ahead.w > 2.5) { return false; }
    let eye = -P.ahead.xyz * P.right.w; let way = normalize(p - eye);
    let along = dot(-eye, way); let off = length(eye + way * along);
    return off < PLANET * 0.985 && length(p - eye) > along;
}
fn open(z : f32) -> f32 { return min(P.lens.y * abs(z - P.lens.x) / max(z, 0.2), 60.0 * P.size.w); }
`;

export const SPLAT = COLOR + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read> stars : array<Star>;
@group(0) @binding(2) var<storage, read_write> light : array<atomic<u32>>;
@compute @workgroup_size(64) fn splat(@builtin(global_invocation_id) id : vec3u) {
    let i = id.x;
    if (i >= u32(P.size.z)) { return; }
    let s = stars[i];
    let e = seen(s.at);
    if (e.z < 0.12 || hidden(s.at)) { return; }
    let blur = open(e.z);
    if ((i & 511u) == 0u && blur > 3.0 * P.size.w) { return; }           // drawn as a disc
    let seed = i * 3u + u32(P.well.w * 4294967.0);
    let a = hash11(seed) * 2.0 * PI;
    let away = sqrt(hash11(seed + 1u)) * (blur + 0.55);
    let at = P.size.xy * 0.5 + vec2f(e.x, -e.y) / e.z * P.up.w + vec2f(cos(a), sin(a)) * away;
    if (any(at < vec2f(0)) || any(at >= P.size.xy)) { return; }
    let c = min(color(s) * P.lens.z * 1024.0, vec3f(4e6));
    let part = vec3u(c + hash11(seed + 2u));
    let cell = (u32(at.x) + u32(at.y) * u32(P.size.x)) * 3u;
    atomicAdd(&light[cell], part.x);
    atomicAdd(&light[cell + 1u], part.y);
    atomicAdd(&light[cell + 2u], part.z);
}
`;

export const GATHER = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read_write> light : array<atomic<u32>>;
@group(0) @binding(2) var before : texture_2d<f32>;
@group(0) @binding(3) var after : texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn gather_light(@builtin(global_invocation_id) id : vec3u) {
    if (any(vec2f(id.xy) >= P.size.xy)) { return; }
    let cell = (id.x + id.y * u32(P.size.x)) * 3u;
    let c = vec3f(f32(atomicExchange(&light[cell], 0u)), f32(atomicExchange(&light[cell + 1u], 0u)), f32(atomicExchange(&light[cell + 2u], 0u))) / 1024.0;
    let was = textureLoad(before, vec2i(id.xy), 0).rgb;
    textureStore(after, vec2i(id.xy), vec4f(min(mix(c, was, P.lens.w), vec3f(6e4)), 1));
}
`;

/** Smaller, then blurred across and down */
export const GAS = `
@group(0) @binding(0) var src : texture_2d<f32>;
@group(0) @binding(1) var smp : sampler;
override DX = 0.0; override DY = 0.0;
@fragment fn shrink(s : Screen) -> @location(0) vec4f {
    let t = 2.0 / vec2f(textureDimensions(src));
    var c = vec3f(0);
    for (var y = -1.5; y < 2.0; y += 1.0) { for (var x = -1.5; x < 2.0; x += 1.0) {
        c += min(textureSampleLevel(src, smp, s.uv + vec2f(x, y) * t, 0.0).rgb, vec3f(6));
    } }
    return vec4f(c / 16.0, 1);
}
@fragment fn blur(s : Screen) -> @location(0) vec4f {
    let t = vec2f(DX, DY) / vec2f(textureDimensions(src));
    var c = vec3f(0); var w = 0.0;
    for (var i = -6; i <= 6; i++) {
        let k = exp(-f32(i * i) / 14.0);
        c += k * textureSampleLevel(src, smp, s.uv + t * f32(i), 0.0).rgb; w += k;
    }
    return vec4f(c / w, 1);
}
`;

export const SKY = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var smp : sampler;
@group(0) @binding(3) var light : texture_2d<f32>;
@group(0) @binding(4) var gas : texture_2d<f32>;
/* The planet in the middle of the rings, under their shadow */
fn planet(eye : vec3f, way : vec3f) -> vec4f {
    let along = -dot(eye, way); let off = length(eye + way * along);
    let soft = P.up.w / P.right.w;               // pixels per unit there
    let shown = sat((PLANET * 0.985 - off) * soft + 0.5);
    if (shown <= 0.0) { return vec4f(0); }
    let n = normalize(eye + way * (along - sqrt(max(PLANET * PLANET - off * off, 0.0))));
    let sun = normalize(SUN);
    let day = dot(n, sun);
    let turned = spin(n.xy, P.motion.x * 0.05);
    let wind = n.z * 11.0 + 0.55 * fbm2(vec2f(atan2(turned.y, turned.x) * 3.0, n.z * 14.0));
    let bands = 0.65 * noise2(vec2f(wind, 2.0)) + 0.35 * noise2(vec2f(wind * 3.3, 5.0));
    var c = mix(P.core.rgb * vec3f(0.72, 0.62, 0.55), P.warm.rgb * 1.1, bands);
    // Where the sun comes through the rings
    let at = n * PLANET; let k = -at.z / sun.z;
    let wide = length((at + sun * k).xy);
    let shadow = select(0.0, 0.75 * smoothstep(0.50, 0.53, wide) * smoothstep(1.18, 1.12, wide) * (0.4 + 0.6 * noise2(vec2f(wide * 26.0, 3.0))), k > 0.0);
    let rim = pow(1.0 - max(-dot(n, way), 0.0), 3.0);
    c *= smoothstep(-0.12, 0.75, day) * (1.0 - shadow) * 1.25;
    c += (P.cool.rgb * 0.8 + 0.1) * rim * smoothstep(-0.35, 0.5, day) * 0.8 + P.sky.rgb;
    return vec4f(c, shown);
}
@fragment fn sky(s : Screen) -> @location(0) vec4f {
    let ray = (s.uv - 0.5) * P.size.xy * vec2f(1.0, -1.0) / P.up.w;
    let way = normalize(P.right.xyz * ray.x + P.up.xyz * ray.y + P.ahead.xyz);
    // Far away: other galaxies, too small to be more than points
    // on the faces of a cube, so that no line of the sky is an edge of a map
    var c = P.sky.rgb * (0.35 + 1.1 * fbm2(way.xy * 2.6 + way.zx * 1.7 + 2.0));
    let a = abs(way);
    var face = vec3f(way.yz / a.x, 1.0 + step(0.0, way.x));
    if (a.y >= a.x && a.y >= a.z) { face = vec3f(way.zx / a.y, 3.0 + step(0.0, way.y)); }
    if (a.z > a.x && a.z > a.y) { face = vec3f(way.xy / a.z, 5.0 + step(0.0, way.z)); }
    let grid = face.xy * 60.0 + face.z * 200.0; let cell = floor(grid); let r = hash22(cell);
    let point_ = length((fract(grid) - 0.2 - 0.6 * r) * vec2f(1.0, 1.0));
    c += vec3f(0.7, 0.8, 1.0) * smoothstep(0.10, 0.0, point_) * pow(hash21(cell + 9.0), 14.0) * 1.3;

    // The gas is where the stars are, torn by noise that turns with them
    let eye = -P.ahead.xyz * P.right.w;
    let across = eye + way * min(abs(eye.z / (abs(way.z) + 0.05)), P.right.w * 1.5) ;
    let far = length(across.xy);
    let place = spin(across.xy, 2.6 * log(far + 0.12) + P.motion.x * 0.05);
    let torn = fbm2(place * 6.5 + fbm2(place * 2.4) * 2.2);
    let g = textureSampleLevel(gas, smp, s.uv + (torn - 0.5) * 0.012, 0.0).rgb;
    let dense = 1.0 - exp(-luma(g) * 1.3);
    let dust = P.look.y * smoothstep(0.42, 0.64, torn) * smoothstep(0.02, 0.25, dense) * smoothstep(0.05, 0.22, far);
    c *= 1.0 - 0.7 * sat(dense * 2.0);
    c += P.look.x * (g / (1.0 + 2.0 * luma(g)) * 0.7 + P.gas.rgb * dense * 0.9) * (0.25 + 1.6 * torn * torn);
    let globe = planet(eye, way);
    c = mix(c, globe.rgb, globe.a * P.gas.w);
    // Where a thousand stars share a pixel it keeps its color: an eye, not a sum
    let stars = textureSampleLevel(light, smp, s.uv, 0.0).rgb;
    let sum = luma(stars) * 1.6;
    c += stars * log2(1.0 + sum) / max(sum, 0.001);
    c *= 1.0 - dust * vec3f(0.62, 0.74, 0.84);
    for (var i = 0; i < i32(F.view.w); i++) {
        let T = F.touch[i];
        // Nothing comes out of a black hole, and what turns around it is a thread of light
        let d = length((s.uv - T.at.xy) * F.view.xy); let wide = 6.0 + 20.0 * T.flow.z;
        c *= 1.0 - T.flow.z * smoothstep(wide + 1.0, wide - 5.0, d);
        c += (P.spark.rgb * 0.6 + 0.4) * T.flow.z * (1.3 * exp(-(d - wide) * (d - wide) / 3.0) + 0.16 * exp(-abs(d - wide) / 9.0));
    }
    return vec4f(max(c * P.look.w * (1.0 + 0.35 * F.clock.z), vec3f(0)), 1);
}
`;

export const DISCS = COLOR + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read> stars : array<Star>;
struct Disc { @builtin(position) pos : vec4f, @location(0) at : vec2f, @location(1) @interpolate(flat) tint : vec3f, @location(2) @interpolate(flat) wide : f32 };
@vertex fn disc(@builtin(vertex_index) v : u32, @builtin(instance_index) n : u32) -> Disc {
    let s = stars[n * 512u];
    let e = seen(s.at);
    let wide = open(max(e.z, 0.12));
    var out : Disc;
    out.pos = vec4f(0, 0, 0, 0);
    if (e.z < 0.12 || wide <= 3.0 * P.size.w || hidden(s.at)) { return out; }
    let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
    let size = wide + 1.5;
    out.pos = vec4f((vec2f(e.x, e.y) / e.z * P.up.w + corner * size) / (P.size.xy * 0.5), 0, 1);
    out.at = corner * size; out.wide = wide;
    out.tint = min(color(s), vec3f(3)) * P.look.w * 2.6 / (12.0 + wide * wide / (P.size.w * P.size.w) * 0.10);
    return out;
}
@fragment fn disc_color(d : Disc) -> @location(0) vec4f {
    let r = length(d.at);
    return vec4f(d.tint * smoothstep(d.wide + 1.0, d.wide - 1.0, r) * (0.55 + 0.45 * smoothstep(d.wide * 0.6, d.wide, r)), 0);
}
`;
