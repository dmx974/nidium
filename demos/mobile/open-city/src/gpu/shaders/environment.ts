/*
 * What the city mirrors, blurred as a rough surface does: each level of the cube is made of the picture around the
 * player, more blurred than the one before.
 */
export const WGSL_PREFILTER = `
struct U { face: f32, rough: f32, size: f32, source: f32 };
@group(0) @binding(0) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var src: texture_cube<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var<uniform> u: U;
fn direction(p: vec2f, face: u32) -> vec3f {
    switch (face) {
        case 0u: { return vec3f(1.0, -p.y, -p.x); }
        case 1u: { return vec3f(-1.0, -p.y, p.x); }
        case 2u: { return vec3f(p.x, 1.0, p.y); }
        case 3u: { return vec3f(p.x, -1.0, -p.y); }
        case 4u: { return vec3f(p.x, -p.y, 1.0); }
        default: { return vec3f(-p.x, -p.y, -1.0); }
    }
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    if (f32(id.x) >= u.size || f32(id.y) >= u.size) { return; }
    let n = normalize(direction((vec2f(id.xy) + 0.5) / u.size * 2.0 - 1.0, u32(u.face)));
    if (u.rough <= 0.0) {
        // What mirrors like a glass is seen from very close too: smoothed by a pixel, so that the pixels don't show
        var s = vec3f(0.0); var all = 0.0; let q = (vec2f(id.xy) + 0.5) / u.size * 2.0 - 1.0;
        for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
            let o = vec2f(f32(x), f32(y)); let k = exp(-dot(o, o) * 0.8); s += min(textureSampleLevel(src, smp, normalize(direction(q + o * 2.0 / u.size, u32(u.face))), 1.0).rgb, vec3f(60.0)) * k; all += k;
        } }
        textureStore(dst, id.xy, vec4f(s / all, 1.0)); return;
    }
    let t = normalize(cross(select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9), n)); let b = cross(n, t);
    let a = u.rough * u.rough; var c = vec3f(0.0); var w = 0.0;
    for (var k = 0; k < 24; k++) {                      // GGX, importance sampled; each sample reads a level as wide as what it stands for
        let x = (f32(k) + 0.5) / 24.0; let f = f32(k) * 2.399963;
        let ch = sqrt((1.0 - x) / (1.0 + (a * a - 1.0) * x)); let sh = sqrt(1.0 - ch * ch);
        let h = t * cos(f) * sh + b * sin(f) * sh + n * ch; let l = 2.0 * dot(n, h) * h - n; let nol = dot(n, l);
        if (nol <= 0.0) { continue; }
        let d = ch * ch * (a * a - 1.0) + 1.0; let pdf = a * a / (3.14159 * d * d) * 0.25;
        let level = 0.5 * log2(max(1.0 / (24.0 * pdf) * u.source * u.source * 6.0 / 12.566, 1.0)) + 0.5;
        c += min(textureSampleLevel(src, smp, l, level).rgb, vec3f(24.0)) * nol; w += nol;
    }
    textureStore(dst, id.xy, vec4f(c / max(w, 1e-3), 1.0));
}`;
