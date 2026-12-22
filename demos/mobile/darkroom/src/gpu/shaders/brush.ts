/* Brush strokes: round dabs, placed from the source picture to the output. */
export const BRUSH = `
struct U { m: mat3x3f, size: vec2f, pad: vec2f };
@group(0) @binding(0) var<uniform> u: U;
struct V { @builtin(position) pos: vec4f, @location(0) p: vec2f, @location(1) flow: f32 };
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) dab: vec4f) -> V {
    var corners = array<vec2f, 6>(vec2f(-1., -1.), vec2f(1., -1.), vec2f(-1., 1.), vec2f(-1., 1.), vec2f(1., -1.), vec2f(1., 1.));
    let h = u.m * vec3f(dab.xy, 1.0);
    let center = h.xy / h.z;
    let radius = dab.z * max(u.size.x, u.size.y);
    let pos = center * u.size + corners[i] * radius;
    var v: V;
    v.pos = vec4f(pos.x / u.size.x * 2.0 - 1.0, 1.0 - pos.y / u.size.y * 2.0, 0.0, 1.0);
    v.p = corners[i];
    v.flow = dab.w;
    return v;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
    let a = (1.0 - smoothstep(0.35, 1.0, length(v.p))) * v.flow;
    return vec4f(a);
}
`;
