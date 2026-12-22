/*
 * After the scene: the ambient occlusion with the light of what is close, the reflections, the light in the air, all at a
 * part of its size, then given to its light with the smallest shadows.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_LIGHT } from "./light.ts";

export const WGSL_QUAD = `
struct QOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn quad(@builtin(vertex_index) i: u32) -> QOut { let p = vec2f(f32((i << 1) & 2), f32(i & 2)); return QOut(vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p); }
`;

export const WGSL_GBUF = `
@group(1) @binding(0) var depthTex: texture_depth_2d;
@group(1) @binding(1) var normTex: texture_2d<f32>;
@group(1) @binding(2) var colTex: texture_2d<f32>;
fn octDecode(e: vec2f) -> vec3f { let f = e * 2.0 - 1.0; var n = vec3f(f, 1.0 - abs(f.x) - abs(f.y)); let t = max(-n.z, 0.0); n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0); return normalize(n); }
fn depthAt(uv: vec2f) -> f32 { return textureLoad(depthTex, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * fr.size.xy), 0); }
fn worldAt(uv: vec2f, d: f32) -> vec3f { let q = fr.invViewProj * vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), max(d, 1e-7), 1.0); return q.xyz / q.w; }
`;

/* How open each place is, and the light of what is next to it: horizons found on both sides of a few lines (after "Practical
 * Real-Time Strategies for Accurate Indirect Occlusion", J. Jimenez, 2016). Color: what bounces there; alpha: how open */
export const WGSL_AO = WGSL_FRAME + WGSL_QUAD + WGSL_GBUF + `
fn acosFast(x: f32) -> f32 { let a = abs(x); let r = (1.5707963 - 0.156583 * a) * sqrt(max(1.0 - a, 0.0)); return select(3.14159265 - r, r, x >= 0.0); }
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let px = floor(i.uv * fr.size.xy); let uv = (px + 0.5) * fr.size.zw; let d = textureLoad(depthTex, vec2i(px), 0);
    let z = 0.12 / max(d, 1e-7); if (z > 240.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    let p = worldAt(uv, d); let v = normalize(fr.cam.xyz - p); let n = octDecode(textureLoad(normTex, vec2i(px), 0).xy);
    let slices = select(select(3, 2, fr.detail.x < 1.5), 1, fr.detail.x < 0.5); let steps = select(6, 4, fr.detail.x < 0.5);
    let radius = clamp(1.2 + z * 0.05, 1.2, 6.0); let reach = clamp(radius / z * 0.6, 0.01, 0.28); let asp = vec2f(fr.size.y * fr.size.z, 1.0);
    let cell = vec2u(i.pos.xy) % 4u; let turn = fr.wind.z % 8.0;
    let rnd = fract((f32((cell.x * 5u + cell.y * 9u) % 16u) + 0.5) / 16.0 + turn * 0.375); let jit = fract((f32((cell.x * 11u + cell.y * 7u) % 16u) + 0.5) / 16.0 + turn * 0.618034);
    let right = normalize(cross(vec3f(0.0, 1.0, 0.0), v)); let up = cross(v, right); var open = 0.0; var light = vec3f(0.0);
    for (var k = 0; k < slices; k++) {
        let a = (f32(k) + rnd) / f32(slices) * 3.14159265; let w = vec2f(cos(a), sin(a)); let dir = right * w.x + up * w.y;
        // The normal, in the plane of the slice
        let axis = normalize(cross(dir, v)); let pn = n - axis * dot(n, axis); let pl = max(length(pn), 1e-4); let g = sign(dot(pn, dir)) * acosFast(clamp(dot(pn, v) / pl, -1.0, 1.0));
        var h = array<f32, 2>(max(g - 1.5707963, -1.5707963), min(g + 1.5707963, 1.5707963));
        for (var side = 0; side < 2; side++) {
            let sg = f32(side) * 2.0 - 1.0; var hc = h[side];
            for (var q = 0; q < steps; q++) {
                let r = (f32(q) + jit) / f32(steps); let at = uv + vec2f(w.x, -w.y) * sg * (r * r * reach + 1.2 * fr.size.w) * asp;
                if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { break; }
                let e = worldAt(at, depthAt(at)) - p; let l = length(e); let fade = clamp(1.0 - l / radius, 0.0, 1.0); if (fade <= 0.0 || l < 1e-4) { continue; }
                let angle = sg * acosFast(clamp(dot(e / l, v), -1.0, 1.0)); let nearer = select((angle < hc), (angle > hc), side == 0);
                if (nearer) {
                    let to = mix(hc, angle, min(fade * 1.6, 1.0)); let arc = abs(sin(to - g) - sin(hc - g)) * 0.5;
                    let c = textureLoad(colTex, vec2i(clamp(at, vec2f(0.0), vec2f(0.9999)) * fr.size.xy), 0).rgb;
                    light += c / (1.0 + lum(c) * 0.05) * (arc * pl); hc = to;
                }
            }
            h[side] = hc;
        }
        let c0 = cos(g); let s0 = sin(g);
        open += pl * 0.25 * ((-cos(2.0 * h[0] - g) + c0 + 2.0 * h[0] * s0) + (-cos(2.0 * h[1] - g) + c0 + 2.0 * h[1] * s0));
    }
    let k = smoothstep(240.0, 160.0, z); return vec4f(light / f32(slices) * k, mix(1.0, clamp(open / f32(slices), 0.0, 1.0), k));
}`;

/* The light in the air: the sun between what hides it, and the lamps at night. A quarter of the size, few steps, each
 * frame aside of the one before */
export const WGSL_AIR = WGSL_LIGHT + WGSL_QUAD + `
@group(1) @binding(0) var depthTex: texture_depth_2d;
fn phase(c: f32, g: f32) -> f32 { return 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let px = floor(i.uv * fr.size.xy); let d = textureLoad(depthTex, vec2i(px), 0); let q = fr.invViewProj * vec4f(i.uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), max(d, 1e-5), 1.0);
    let whole = q.xyz / q.w - fr.cam.xyz; let dist = length(whole); let dir = whole / dist; let far = min(dist, 110.0);
    let steps = select(select(20, 12, fr.detail.x < 1.5), 8, fr.detail.x < 0.5); let rnd = ign(i.pos.xy);
    let thick = fr.more.w * (1.0 + 2.5 * fr.env.z) + 0.00012; let toSun = dot(dir, fr.key.xyz); let sun = light.key.rgb * (phase(toSun, 0.72) * 0.8 + phase(toSun, 0.1) * 0.2);
    var c = vec3f(0.0); var before = 0.0;
    for (var k = 0; k < steps; k++) {
        let f = (f32(k) + rnd) / f32(steps); let t = f * f * far; let len = 2.0 * f * far / f32(steps); let p = fr.cam.xyz + dir * t; before = t;
        if (light.key.w > 0.0 && lum(sun) > 0.02) {
            let r = distance(p, fr.player.xyz); let n = select(1, 0, r < fr.split.x * 0.95);
            if (r < fr.split.y * 0.95) { let s = fr.shadow[n] * vec4f(p, 1.0); c += sun * (textureSampleCompareLevel(shadowTex, smpS, s.xy * vec2f(0.5, -0.5) + 0.5, n, s.z) * len * thick); }
            else { c += sun * (0.6 * len * thick); }
        }
        if (fr.more.z > 0.0 || spots.count.x > 0.0) {
            var g = lightsAt(p); while (nextLight(&g)) { c += g.e * (phase(dot(dir, g.l), 0.45) * len * thick * 2.6); }
        }
    }
    return vec4f(min(c, vec3f(40.0)), dist);
}`;

export const WGSL_SSR = WGSL_LIGHT + WGSL_QUAD + WGSL_GBUF + `
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let px = floor(i.uv * fr.size.xy); let g = textureLoad(normTex, vec2i(px), 0); if (g.w < 0.04) { return vec4f(0.0); }
    let uv0 = (px + 0.5) * fr.size.zw; let d0 = textureLoad(depthTex, vec2i(px), 0); let p = worldAt(uv0, d0); let v = normalize(fr.cam.xyz - p);
    let r1 = ign(i.pos.xy); let r2 = fract(r1 * 7.31 + 0.37); var n = octDecode(g.xy);
    n = normalize(n + (vec3f(r1, 0.5, r2) - 0.5) * g.z * g.z * 1.1);
    var r = reflect(-v, n); if (r.y < 0.01) { r.y = 0.01; r = normalize(r); }
    let z0 = 0.12 / d0; var t = 0.05 + z0 * 0.02; var prev = 0.0; var hitUV = vec2f(-1.0); var step = 0.10 + z0 * 0.022; t += step * r1;
    for (var k = 0; k < 26; k++) {
        let c = fr.viewProj * vec4f(p + r * t, 1.0); if (c.w < 0.1) { break; }
        let uv = c.xy / c.w * vec2f(0.5, -0.5) + 0.5; if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { break; }
        let z = 0.12 / max(depthAt(uv), 1e-7);
        if (c.w > z && c.w - z < step * 1.8 + 0.25) {
            var lo = prev; var hi = t;
            for (var b = 0; b < 4; b++) { let m = (lo + hi) * 0.5; let e = fr.viewProj * vec4f(p + r * m, 1.0); if (e.w > 0.12 / max(depthAt(e.xy / e.w * vec2f(0.5, -0.5) + 0.5), 1e-7)) { hi = m; } else { lo = m; } }
            let e = fr.viewProj * vec4f(p + r * hi, 1.0); hitUV = e.xy / e.w * vec2f(0.5, -0.5) + 0.5; break;
        }
        prev = t; step *= 1.21; t += step;
    }
    if (hitUV.x < 0.0) { return vec4f(0.0); }
    let hit = min(textureSampleLevel(colTex, smpC, hitUV, 0.0).rgb, vec3f(30.0)); let edge = smoothstep(vec2f(0.0), vec2f(0.12), hitUV) * smoothstep(vec2f(1.0), vec2f(0.88), hitUV);
    let far = select(0.0, 1.0, g.w > 0.0 && p.y < -0.9);
    let was = mirrored(r, g.z, far); let f = envBRDF(vec3f(0.035), g.z, max(dot(octDecode(g.xy), v), 0.02));
    // What is mirrored, and how bright what it takes the place of was
    return vec4f(hit * f, lum(was * f)) * (edge.x * edge.y * g.w);
}`;

export const WGSL_COMBINE = WGSL_FRAME + WGSL_QUAD + WGSL_GBUF + `
@group(1) @binding(3) var aoTex: texture_2d<f32>;
@group(1) @binding(4) var ssrTex: texture_2d<f32>;
@group(1) @binding(5) var airTex: texture_2d<f32>;
@group(1) @binding(6) var baseTex: texture_2d<f32>;
@group(1) @binding(7) var smp: sampler;
// What is too small for the shadow maps: a few steps toward the sun, in what the picture shows
fn contact(p: vec3f, n: vec3f, z: f32, px: vec2f) -> f32 {
    let count = select(select(12, 8, fr.detail.x < 1.5), 5, fr.detail.x < 0.5); let far = 0.10 + z * 0.022; let o = p + n * (0.004 + z * 0.0012); let rnd = ign(px);
    for (var k = 0; k < count; k++) {
        let t = (f32(k) + 0.3 + 0.7 * rnd) / f32(count); let q = fr.viewProj * vec4f(o + fr.key.xyz * (t * far), 1.0); let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
        if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
        let e = q.w - 0.12 / max(depthAt(uv), 1e-7); if (e > 0.003 + z * 0.0012 && e < far * 0.6 + 0.02) { return smoothstep(0.55, 1.0, t) * 0.8; }
    }
    return 1.0;
}
@fragment fn fs(i: QOut) -> @location(0) vec4f {
    let at = vec2i(i.pos.xy); let c = textureLoad(colTex, at, 0); let base = textureLoad(baseTex, at, 0); let g = textureLoad(normTex, at, 0);
    let d = textureLoad(depthTex, at, 0); let z = 0.12 / max(d, 1e-7); var o = c.rgb;
    if (d > 0.0) {
        // The occlusion was found at half the size: from its closest neighbors, the ones that are on the same surface
        let s = vec2f(textureDimensions(aoTex)); let b = vec2i(floor(i.uv * s - 0.5)); var a = vec4f(0.0); var w = 0.0;
        for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
            let q = clamp(b + vec2i(x, y), vec2i(0), vec2i(s) - 1); let e = 0.12 / max(textureLoad(depthTex, vec2i((vec2f(q) + 0.5) / s * fr.size.xy), 0), 1e-7);
            let k = 1.0 / (0.03 + abs(e - z) / z * 14.0); a += textureLoad(aoTex, q, 0) * k; w += k;
        } }
        a /= w; let albedo = base.rgb * base.rgb;
        // Bright walls send some of it back (J. Jimenez)
        let open = max(vec3f(a.a), ((a.a * (2.0404 * albedo - 0.3324) - (4.7951 * albedo - 0.6417)) * a.a + (2.7552 * albedo + 0.6903)) * a.a);
        o *= 1.0 - (1.0 - open) * c.a;
        if (base.a > 0.03 && z < 70.0) { let n = octDecode(g.xy); o *= 1.0 - base.a * (1.0 - contact(worldAt((vec2f(at) + 0.5) * fr.size.zw, d), n, z, i.pos.xy)) * smoothstep(70.0, 45.0, z); }
        o += albedo * a.rgb;
        // Reflections: blurred as much as what mirrors them is rough
        if (g.w > 0.04) {
            let t = vec2f(textureDimensions(ssrTex)); let flat = smoothstep(0.6, 0.95, abs(octDecode(g.xy).y)); let turn = ign(i.pos.xy) * 6.2831853;
            // On the ground a reflection is drawn out toward who looks; what is very bright counts less, so that it doesn't leave dots
            let r = (1.6 + 30.0 * g.z * g.z) * mix(vec2f(1.0), vec2f(0.8, 2.6), flat) / t; var m = vec4f(0.0); var mw = 0.0;
            for (var k = 0; k < 9; k++) {
                let an = turn + f32(k) * 2.399963; let q = i.uv + vec2f(cos(an), sin(an)) * sqrt(f32(k) / 9.0) * r; let e = textureSampleLevel(ssrTex, smp, q, 0.0);
                let k2 = step(0.04, textureSampleLevel(normTex, smp, q, 0.0).w) / (1.0 + lum(e.rgb) * 1.5); m += e * k2; mw += k2;
            }
            // It takes the place of what the surroundings gave, by how bright that was: taken away color by color, a blue
            // sign over a puddle left a red stain where there had been less blue than it thought
            m /= max(mw, 1e-4); o = o * max(1.0 - m.a / max(lum(o), 1e-4), mix(0.75, 0.4, smoothstep(0.2, 0.05, g.z))) + m.rgb;
        }
    }
    // The air, at a quarter of the size
    let s = vec2f(textureDimensions(airTex)); let q = i.uv * s - 0.5 + (ign(i.pos.xy) - 0.5) * 0.7; let b = vec2i(floor(q)); let f = fract(q); var air = vec3f(0.0); var w = 0.0; let zz = min(z, 400.0);
    for (var y = 0; y < 2; y++) { for (var x = 0; x < 2; x++) {
        let t = textureLoad(airTex, clamp(b + vec2i(x, y), vec2i(0), vec2i(s) - 1), 0); let k = mix(1.0 - f.x, f.x, f32(x)) * mix(1.0 - f.y, f.y, f32(y)) / (0.05 + abs(min(t.a, 400.0) - zz) / zz) + 1e-4; air += t.rgb * k; w += k;
    } }
    return vec4f(max(o + air / w, vec3f(0.0)), 1.0);
}`;
