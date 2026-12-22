/* From the light a world gives to the window: its glow, then the film, the grain and the wave between two worlds. */

export const GLOW = `
@group(0) @binding(0) var src : texture_2d<f32>;
@group(0) @binding(1) var smp : sampler;
@group(0) @binding(2) var bigger : texture_2d<f32>;
fn at(uv : vec2f) -> vec3f { return min(textureSampleLevel(src, smp, uv, 0.0).rgb, vec3f(60)); }
fn wide(uv : vec2f, t : vec2f) -> vec3f {
    // 13 reads (Jimenez): nothing flickers when something small moves
    let a = at(uv + t * vec2f(-2, -2)); let b = at(uv + t * vec2f(0, -2)); let c = at(uv + t * vec2f(2, -2));
    let d = at(uv + t * vec2f(-2, 0)); let e = at(uv); let f = at(uv + t * vec2f(2, 0));
    let g = at(uv + t * vec2f(-2, 2)); let h = at(uv + t * vec2f(0, 2)); let i = at(uv + t * vec2f(2, 2));
    let j = at(uv + t * vec2f(-1, -1)); let k = at(uv + t * vec2f(1, -1)); let l = at(uv + t * vec2f(-1, 1)); let m = at(uv + t);
    return e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
}
@fragment fn glow_first(s : Screen) -> @location(0) vec4f {
    let c = wide(s.uv, 0.25 / vec2f(textureDimensions(bigger)));
    let l = luma(c);
    return vec4f(c * smoothstep(0.7, 1.9, l) / (1.0 + 0.10 * l), 1);
}
@fragment fn glow_down(s : Screen) -> @location(0) vec4f { return vec4f(wide(s.uv, 1.0 / vec2f(textureDimensions(src))), 1); }
@fragment fn glow_up(s : Screen) -> @location(0) vec4f {
    let t = 1.0 / vec2f(textureDimensions(src));
    var c = at(s.uv) * 4.0;
    c += (at(s.uv + vec2f(t.x, 0)) + at(s.uv - vec2f(t.x, 0)) + at(s.uv + vec2f(0, t.y)) + at(s.uv - vec2f(0, t.y))) * 2.0;
    c += at(s.uv + t) + at(s.uv - t) + at(s.uv + vec2f(t.x, -t.y)) + at(s.uv - vec2f(t.x, -t.y));
    return vec4f(c / 16.0, 1);
}
`;

export const GRADE = `
struct Look {
    light : vec4f,      // exposure, glow, saturation, 1 for colors that are already the ones of the window
    lens : vec4f,       // vignette, grain, sharpness, fade to black
    wave : vec4f,       // how far the wave is (0 to 1), its side (1 or -1), 1 while there is one, 0
};
@group(0) @binding(0) var<uniform> F : Frame;
@group(0) @binding(1) var<uniform> L : Look;
@group(0) @binding(2) var smp : sampler;
@group(0) @binding(3) var scene : texture_2d<f32>;
@group(0) @binding(4) var glow : texture_2d<f32>;
@group(0) @binding(5) var still : texture_2d<f32>;

fn film(x : vec3f) -> vec3f {
    // The curve of ACES (the fit of Stephen Hill)
    let a = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * x;
    let b = (a * (a + 0.0245786) - 0.000090537) / (a * (0.983729 * a + 0.4329510) + 0.238081);
    return clamp(mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * b, vec3f(0), vec3f(1));
}
fn encode(c : vec3f) -> vec3f {
    return select(1.055 * pow(max(c, vec3f(0.0031308)), vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}
fn graded(uv : vec2f, split : vec2f) -> vec3f {
    var c = textureSampleLevel(scene, smp, uv, 0.0).rgb;
    if (L.lens.z > 0.0) {
        let t = 1.0 / vec2f(textureDimensions(scene));
        let around = 0.25 * (textureSampleLevel(scene, smp, uv + vec2f(t.x, 0), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(t.x, 0), 0.0).rgb
            + textureSampleLevel(scene, smp, uv + vec2f(0, t.y), 0.0).rgb + textureSampleLevel(scene, smp, uv - vec2f(0, t.y), 0.0).rgb);
        // Not more than what is around: no dark or bright line along an edge
        c = max(c + (c - around) * L.lens.z / (1.0 + luma(c)), min(c, around) * 0.6);
    }
    if (dot(split, split) > 0.0) {
        c.r = textureSampleLevel(scene, smp, uv + split, 0.0).r;
        c.b = textureSampleLevel(scene, smp, uv - split, 0.0).b;
    }
    c = max(c + textureSampleLevel(glow, smp, uv, 0.0).rgb * L.light.y, vec3f(0)) * L.light.x;
    c = max(mix(vec3f(luma(c)), c, L.light.z), vec3f(0));
    c = encode(mix(film(c * 1.35), clamp(c, vec3f(0), vec3f(1)), L.light.w));
    let q = (uv - 0.5) * vec2f(min(F.view.z, 1.0), min(1.0 / F.view.z, 1.0));
    return c * (1.0 - L.lens.x * smoothstep(0.10, 0.62, dot(q, q) * 2.0));
}
@fragment fn grade_still(s : Screen) -> @location(0) vec4f { return vec4f(graded(s.uv, vec2f(0)), 1); }

@fragment fn grade(s : Screen) -> @location(0) vec4f {
    var c : vec3f;
    if (L.wave.z > 0.5) {
        // The front of the wave crosses the window. What it touches is seen through a lens that moves with it
        let ratio = F.view.x / F.view.y;
        let across = select(s.uv.x, 1.0 - s.uv.x, L.wave.y > 0.0);
        let p = s.uv * vec2f(ratio, 1.0) * 3.0;
        let bend = (fbm2(p + vec2f(0, F.clock.x * 0.5)) - 0.5) * 0.30 + 0.05 * sin(s.uv.y * 9.0 + F.clock.x * 1.7);
        let front = L.wave.x * 1.7 - 0.35;
        let d = across + bend - front;                      // under 0: the new world
        let lens = exp(-d * d * 46.0);
        let push = vec2f(-L.wave.y, 0.35 * bend) * lens;
        let new_ = graded(clamp(s.uv + push * 0.16 * sign(d + 0.0001) * -1.0, vec2f(0.001), vec2f(0.999)), vec2f(0.012, 0) * lens);
        let u = clamp(s.uv - push * 0.20, vec2f(0.001), vec2f(0.999));
        let k = vec2f(0.014, 0) * lens;
        let old = vec3f(textureSampleLevel(still, smp, u + k, 0.0).r, textureSampleLevel(still, smp, u, 0.0).g, textureSampleLevel(still, smp, u - k, 0.0).b);
        c = mix(new_, old * (1.0 - 0.5 * sat(1.0 - d * 2.0) * L.wave.x), smoothstep(-0.035, 0.035, d));
        let line = exp(-d * d * 2600.0) + 0.22 * exp(-abs(d) * 16.0);
        c += line * mix(new_, vec3f(1), 0.35) * 0.55 * smoothstep(0.0, 0.1, L.wave.x) * smoothstep(1.0, 0.9, L.wave.x);
    } else {
        c = graded(s.uv, vec2f(0));
    }
    // Grain has the size of the points, whatever the display. It also hides the steps of the gradients
    let grain = hash21(floor(s.uv * F.view.xy * 1.5) + F.more.x * 91.7) - 0.5;
    c += grain * L.lens.y;
    return vec4f(c * (1.0 - L.lens.w), 1);
}
`;
