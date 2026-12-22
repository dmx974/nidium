/* A triangle over the whole target */

export const FULLSCREEN = /* wgsl */`
struct Screen { @builtin(position) at : vec4f, @location(0) uv : vec2f };
@vertex fn screen(@builtin(vertex_index) i : u32) -> Screen {
    var o : Screen;
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    o.at = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = vec2f(p.x, 1.0 - p.y);
    return o;
}
`;
