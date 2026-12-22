/* What the shaders of Ink share. */

/** Where the groups of numbers of |Params| are */
export const PARAMS = { size: 0, flow: 4, touch: 8, dye: 12, paper: 16, light: 20, look: 24, colors: 28, count: 44 } as const;

export const SHARED = `
struct Params {
    size : vec4f,       // cells of the water across and down, pixels of the ink across and down
    flow : vec4f,       // seconds of a step, what the speed loses per second, how eddies are kept, how the ink rises
    touch : vec4f,      // the radius of a finger (0 to 1 of the short side), its push, its ink per second, 1 to start again, 2 with something drawn
    dye : vec4f,        // what the ink loses per second, a current across and down, how it wanders by itself
    paper : vec4f,      // the color of what is under, how it's told apart
    light : vec4f,      // where it comes from, how strong, 0
    look : vec4f,       // how much of each: paper, neon, film of oil, smoke
    colors : array<vec4f, 4>
};
fn aspect() -> vec2f { return P.size.xy / min(P.size.x, P.size.y); }
/* How close a place is to the way a finger went since the last frame, 0 to 1 */
fn stroke(uv : vec2f, t : Touch, radius : f32) -> f32 {
    let p = (uv - t.at.zw) * aspect();
    let way = (t.at.xy - t.at.zw) * aspect();
    let d = p - way * clamp(dot(p, way) / max(dot(way, way), 1e-7), 0.0, 1.0);
    return exp(-dot(d, d) / (radius * radius));
}
`;
