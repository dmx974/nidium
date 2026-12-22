/*
 * The WGSL every shader starts with: what a frame tells them, noise, colors. |Frame| is written once per frame by
 * engine/frame.ts, in the same order.
 */

/** Touches given to the shaders at once: the fingers, and the invisible ones that play while nobody does */
export const TOUCHES = 6;

/** Numbers of |Frame|: 16, then 8 per touch */
export const FRAME_FLOATS = 16 + TOUCHES * 8;

export const COMMON = `
struct Touch {
    at : vec4f,     // x, y now, then where it was a frame ago (0 to 1 from the top left corner)
    flow : vec4f    // speed in x and y (per second), force (0 to 1, eased), color (0 to 1)
};
struct Frame {
    view : vec4f,   // width and height in points, width / height, touches in use
    clock : vec4f,  // time, seconds since the last frame, level of the sound (0 to 1), its attacks (0 to 1)
    safe : vec4f,   // top, right, bottom, left in points
    more : vec4f,   // a random number, the light of the interface, 0, 0
    touch : array<Touch, ${TOUCHES}>
};
const PI = 3.14159265;
fn sat(x : f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn hash11(n : u32) -> f32 {
    var x = n * 747796405u + 2891336453u;
    x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
    return f32((x >> 22u) ^ x) * 2.3283064e-10;
}
fn hash21(p : vec2f) -> f32 {
    var q = fract(vec3f(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
fn hash22(p : vec2f) -> vec2f {
    var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy);
}
fn noise2(p : vec2f) -> f32 {
    let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2f(1, 0)), u.x), mix(hash21(i + vec2f(0, 1)), hash21(i + vec2f(1, 1)), u.x), u.y);
}
fn fbm2(p0 : vec2f) -> f32 {
    var p = p0; var a = 0.5; var s = 0.0;
    for (var i = 0; i < 4; i++) { s += a * noise2(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
    return s;
}
fn luma(c : vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
`;

/** A triangle that covers the picture, for the passes over every pixel */
export const FULLSCREEN = `
struct Screen { @builtin(position) pos : vec4f, @location(0) uv : vec2f };
@vertex fn screen(@builtin(vertex_index) i : u32) -> Screen {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return Screen(vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0, 1), p);
}
`;
