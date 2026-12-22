/* What every generated picture shares: the noise, the uniforms, the sampling and the resolve pass. */

export const HEAD = `
struct U { res: vec2f, index: f32, aspect: f32 };
@group(0) @binding(0) var<uniform> u: U;
var<private> seed: u32;
fn rnd() -> f32 {
    seed = seed * 747796405u + 2891336453u;
    let w = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
    return f32((w >> 22u) ^ w) / 4294967295.0;
}
fn h2(p: vec2f) -> f32 {
    var q = bitcast<vec2u>(vec2i(floor(p)));
    var h = (q.x * 1597334673u) ^ (q.y * 3812015801u);
    h = (h ^ (h >> 15u)) * 2246822519u;
    h = (h ^ (h >> 13u)) * 3266489917u;
    return f32(h ^ (h >> 16u)) / 4294967295.0;
}
fn noise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = p - i;
    let s = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2f(1.0, 0.0)), s.x), mix(h2(i + vec2f(0.0, 1.0)), h2(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn fbm(p: vec2f, octaves: i32) -> f32 {
    var sum = 0.0;
    var amp = 0.5;
    var q = p;
    for (var i = 0; i < octaves; i++) {
        sum += noise(q) * amp;
        q = vec2f(q.x * 1.6 - q.y * 1.2, q.x * 1.2 + q.y * 1.6) + 3.7;
        amp *= 0.5;
    }
    return sum;
}
fn sm(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
fn rot(a: f32) -> mat2x2f { return mat2x2f(cos(a), sin(a), -sin(a), cos(a)); }
`;

export const TAIL = `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    seed = u32(pos.x) * 1973u + u32(pos.y) * 9277u + u32(u.index) * 26699u + 7u;
    rnd();
    let at = pos.xy - 0.5 + vec2f(rnd(), rnd());
    return vec4f(min(scene(at / u.res), vec3f(12.0)), 1.0);
}
`;

export const RESOLVE: string = HEAD + `
@group(0) @binding(1) var acc: texture_2d<f32>;
@group(0) @binding(2) var<uniform> look: vec4f;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let a = textureLoad(acc, vec2i(pos.xy), 0);
    var c = a.rgb / max(a.a, 1.0) * look.x;
    let uv = pos.xy / u.res;
    c *= 1.0 - look.y * pow(length((uv - 0.5) * vec2f(1.0, 0.9)) * 1.35, 3.0);
    c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
    let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = max(mix(vec3f(y), c, look.z), vec3f(0.0));
    var e = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
    seed = u32(pos.x) * 7919u + u32(pos.y) * 6151u + 99u;
    rnd();
    e += (rnd() + rnd() - 1.0) * 0.012 * (1.0 - y * 0.6);
    return vec4f(e, 1.0);
}
`;
