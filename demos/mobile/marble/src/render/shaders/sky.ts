/* The noise of the clouds, the clouds and the aurora at a quarter of the size, and the sky behind the scene */

import { COMMON, noise3 } from "./common.ts";
import { FULLSCREEN } from "./fullscreen.ts";

export const NOISE = /* wgsl */`
@group(0) @binding(0) var out : texture_storage_3d<rgba8unorm, write>;

fn hash(p : vec3f) -> f32 {
    var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
}
fn value(p : vec3f, period : f32) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    var c : array<f32, 8>;
    for (var k = 0; k < 8; k++) {
        let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
        c[k] = hash((i + o) % period);
    }
    return mix(mix(mix(c[0], c[1], u.x), mix(c[2], c[3], u.x), u.y), mix(mix(c[4], c[5], u.x), mix(c[6], c[7], u.x), u.y), u.z);
}
fn fbm(p : vec3f, period : f32) -> f32 {
    var s = 0.0;
    var a = 0.55;
    var f = 1.0;
    for (var o = 0; o < 4; o++) {
        s += a * value(p * f, period * f);
        a *= 0.5;
        f *= 2.0;
    }
    return s;
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id : vec3u) {
    let p = vec3f(id) / 64.0;
    // b : one value every 4 texels, what noise3() of the solids and of the marble reads
    textureStore(out, id, vec4f(fbm(p * 4.0, 4.0), fbm(p * 12.0 + 7.0, 12.0), value(p * 16.0, 16.0), 1.0));
}
`;

/*
 * What costs, on few pixels : the clouds and the aurora, already multiplied, and how much of the sky they hide
 */
export const SKY = COMMON + noise3(1, 2) + FULLSCREEN + /* wgsl */`
fn density(p : vec3f) -> f32 {
    let top = g.fwd.w;
    let h = (p.y - (top - 16.0)) / 16.0;
    if (h < 0.0 || h > 1.0) { return 0.0; }
    let drift = vec3f(g.eye.w * 0.35, 0.0, g.eye.w * 0.15);
    let q = (p + drift) * vec3f(0.011, 0.028, 0.011);
    let base = textureSampleLevel(noiseMap, noiseSampler, q, 0.0).r;
    let fine = textureSampleLevel(noiseMap, noiseSampler, q * 2.3 + vec3f(0.3), 0.0).g;
    // billows : thicker low down, towers here and there
    let shape = base * 1.15 + (fine - 0.5) * 0.42 - h * h * 0.62;
    return clamp((shape - 0.32) * 3.2, 0.0, 1.0) * smoothstep(0.0, 0.15, h);
}

@fragment fn fragment(i : Screen) -> @location(0) vec4f {
    let ndc = vec2f(i.uv.x * 2.0 - 1.0, 1.0 - i.uv.y * 2.0);
    let far = g.invViewProj * vec4f(ndc, 1.0, 1.0);
    let d = normalize(far.xyz / far.w - g.eye.xyz);
    var col = vec3f(0.0);
    var hidden = 0.0;

    // Curtains of aurora
    if (g.horizon.w > 0.0 && d.y > -0.08) {
        let t = g.eye.w * 0.05;
        let az = atan2(d.x, -d.z);
        var a = vec3f(0.0);
        for (var k = 0; k < 3; k++) {
            let fk = f32(k);
            let wave = noise3(vec3f(az * 2.0 + fk * 5.0, t * 2.0, fk)) * 0.22;
            let base = 0.03 + fk * 0.1 + wave;
            let up = d.y - base;
            let ray = noise3(vec3f(az * 26.0 + fk * 11.0, t * 6.0, 0.0));
            let fall = exp(-max(up, 0.0) * 6.5) * smoothstep(-0.02, 0.01, up);
            let c = mix(vec3f(0.1, 1.0, 0.55), vec3f(0.45, 0.25, 1.0), clamp(up * 4.0 + fk * 0.25, 0.0, 1.0));
            a += c * fall * (0.25 + 0.75 * ray * ray);
        }
        col += a * 0.85 * g.horizon.w;
    }

    // The deck of clouds below
    let top = g.fwd.w;
    if (d.y < -0.005) {
        let t0 = (top - g.eye.y) / d.y;
        let t1 = (top - 16.0 - g.eye.y) / d.y;
        let start = max(t0, 0.0);
        let end = min(t1, start + 90.0);
        if (start < 900.0) {
            let steps = 12.0;
            let dt = (end - start) / steps;
            // Each pixel of four starts a quarter of a step after another : BACKGROUND reads the four together
            let cell = vec2u(i.at.xy) & vec2u(1u);
            let jitter = (f32((cell.x ^ cell.y) * 2u + cell.y) + 0.5) * 0.25;
            var t = start + dt * jitter;
            var acc = vec3f(0.0);
            var through = 1.0;
            for (var k = 0; k < 12; k++) {
                let p = g.eye.xyz + d * t;
                let den = density(p);
                if (den > 0.01) {
                    let toSun = density(p + normalize(disk() + vec3f(0.0, 0.5, 0.0)) * 3.0);
                    let h = clamp((p.y - (top - 16.0)) / 16.0, 0.0, 1.0);
                    let lit = clamp(1.0 - toSun * 1.1 + (den - toSun) * 0.6, 0.0, 1.0);
                    var c = mix(g.cloudDark.rgb, g.cloudLit.rgb, lit * (0.35 + 0.65 * h));
                    c += g.sunColor.rgb * pow(max(dot(d, disk()), 0.0), 10.0) * lit * 0.35;
                    let a = 1.0 - exp(-den * dt * 0.42);
                    acc += c * a * through;
                    through *= 1.0 - a;
                    if (through < 0.03) { break; }
                }
                t += dt;
            }
            // under the billows : the floor of the deck
            let rest = mix(g.cloudDark.rgb, g.cloudLit.rgb, 0.22);
            var cloud = acc + rest * through;
            let haze = 1.0 - exp(-max(start - 40.0, 0.0) * 0.006);
            cloud = mix(cloud, mix(g.horizon.rgb, g.cloudLit.rgb, 0.25) + g.sunColor.rgb * pow(max(dot(d, disk()), 0.0), 6.0) * 0.2, haze);
            hidden = smoothstep(-0.005, -0.05, d.y);
            col = mix(col, cloud, hidden);
        }
    }
    return vec4f(col, hidden);
}
`;

/* The sky behind the scene, at the far end of it : drawn after the solids, where nothing hides it */
export const BACKGROUND = COMMON + /* wgsl */`
@group(0) @binding(1) var clouds : texture_2d<f32>;
@group(0) @binding(2) var smp : sampler;

struct Out { @builtin(position) at : vec4f, @location(0) uv : vec2f, @location(1) ray : vec3f };

@vertex fn screen(@builtin(vertex_index) i : u32) -> Out {
    var o : Out;
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    o.at = vec4f(p * 2.0 - 1.0, 1.0, 1.0);
    o.uv = vec2f(p.x, 1.0 - p.y);
    let far = g.invViewProj * o.at;
    o.ray = far.xyz / far.w - g.eye.xyz;
    return o;
}

@fragment fn fragment(i : Out) -> @location(0) vec4f {
    let d = normalize(i.ray);
    var col = skyColor(d);

    // Stars, high up, at night
    if (g.zenith.w > 0.0 && d.y > -0.05) {
        let q = d * 160.0;
        let c = floor(q);
        let h = hash(c);
        if (h > 0.985) {
            let f = length(fract(q) - 0.5);
            col += vec3f(0.8, 0.85, 1.0) * smoothstep(0.4, 0.05, f) * (h - 0.985) * 80.0 * g.zenith.w * (0.7 + 0.3 * sin(g.eye.w * 3.0 + h * 500.0)) * smoothstep(-0.05, 0.3, d.y);
        }
    }
    // Four reads a texel apart : what the steps through the clouds differ by, two by two, goes
    let t = 0.5 / vec2f(textureDimensions(clouds));
    let c = (textureSampleLevel(clouds, smp, i.uv + t * vec2f(-1, -1), 0.0) + textureSampleLevel(clouds, smp, i.uv + t * vec2f(1, -1), 0.0)
        + textureSampleLevel(clouds, smp, i.uv + t * vec2f(-1, 1), 0.0) + textureSampleLevel(clouds, smp, i.uv + t * vec2f(1, 1), 0.0)) * 0.25;
    return vec4f(col * (1.0 - c.a) + c.rgb, 1000.0);
}
`;

/* ---------------------------------------------------------------- after the scene */
