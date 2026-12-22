/*
 * A million agents that smell the trail they leave: each one turns towards where it's the strongest, moves, and
 * leaves some more (Jones, 2010). Two families like their own trail and avoid the other one. What lasts of the
 * trails is a relief, which shade.wgsl.ts lights.
 */

import { TOUCHES } from "../../gpu/common.wgsl.ts";

/** Where the groups of numbers of |Params| are */
export const PARAMS = { size: 0, sense: 4, trail: 8, touch: 12, light: 16, ground: 20, first: 24, second: 28, tip: 32, relief: 36, count: 40 } as const;

export const SHARED = `
struct Params {
    size : vec4f,       // cells across and down, agents, what one leaves
    sense : vec4f,      // how far they smell (cells), the angle between their noses, how they turn, how they move
    trail : vec4f,      // how it spreads, what stays of it, how much a family avoids the other, how the relief grows
    touch : vec4f,      // agents a finger calls per step, its radius (cells), a random number, 1 to start again
    light : vec4f,      // where it comes from, how strong
    ground : vec4f,     // color, how rough
    first : vec4f,      // the color of a family, how much it's metal
    second : vec4f,     // the color of the other one, how much light goes through
    tip : vec4f,        // what grows now, how much it shines
    relief : vec4f,     // how high, how fine, the pattern of the ground, a quarter the phone was turned (1, 2)
};
struct Agent { at : vec2f, dir : f32, kind : f32 };
`;

export const AGENTS = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var<storage, read_write> agents : array<Agent>;
@group(0) @binding(3) var trail : texture_2d<f32>;
@group(0) @binding(4) var<storage, read_write> left : array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> counted : array<atomic<u32>>;

fn smell(p : vec2f, dir : f32, kind : f32) -> f32 {
    let q = p + vec2f(cos(dir), sin(dir)) * P.sense.x;
    let t = textureLoad(trail, clamp(vec2i(q), vec2i(0), vec2i(P.size.xy) - 1), 0).xy;
    // Too much of a trail isn't better: colonies stay veins, they don't end as one lump
    let own = min(select(t.x, t.y, kind > 0.5), 6.0);
    return own - P.trail.z * select(t.y, t.x, kind > 0.5);
}
@compute @workgroup_size(64) fn walk(@builtin(global_invocation_id) id : vec3u) {
    let i = id.x;
    if (i >= u32(P.size.z)) { return; }
    var a = agents[i];
    if (P.relief.w > 0.5) {
        a.at = select(vec2f(1.0 - a.at.y, a.at.x), vec2f(a.at.y, 1.0 - a.at.x), P.relief.w < 1.5);
        a.dir += select(0.5, -0.5, P.relief.w < 1.5) * PI;
    }
    let seed = i * 7u + u32(P.touch.z * 4294967.0);
    let r = vec4f(hash11(seed), hash11(seed + 1u), hash11(seed + 2u), hash11(seed + 3u));
    let small = min(P.size.x, P.size.y);

    if (P.touch.w > 0.5) {
        // Spores: a few discs from which everything grows
        let spore = floor(r.x * 7.0);
        let place = vec2f(0.5) + (hash22(vec2f(spore, P.touch.z * 91.0) + 3.7) - 0.5) * vec2f(0.72, 0.62);
        a.dir = r.y * 2.0 * PI;
        a.at = place + vec2f(cos(a.dir), sin(a.dir)) * sqrt(r.z) * small * 0.07 / P.size.xy;
        a.kind = f32(spore % 2.0 > 0.5);
    } else {
        var p = a.at * P.size.xy;
        let ahead = smell(p, a.dir, a.kind);
        let one = smell(p, a.dir - P.sense.y, a.kind);
        let two = smell(p, a.dir + P.sense.y, a.kind);
        let turn = P.sense.z * (0.6 + 0.8 * r.x);
        if (ahead < one && ahead < two) { a.dir += turn * sign(r.y - 0.5); }
        else if (one > two && one > ahead) { a.dir -= turn; }
        else if (two > one && two > ahead) { a.dir += turn; }
        a.dir += (r.z - 0.5) * 0.25;
        p += vec2f(cos(a.dir), sin(a.dir)) * P.sense.w * (0.7 + 0.6 * hash11(i));
        // The edges send them back
        if (p.x < 1.0 || p.x > P.size.x - 1.0) { a.dir = PI - a.dir; }
        if (p.y < 1.0 || p.y > P.size.y - 1.0) { a.dir = -a.dir; }
        a.at = clamp(p, vec2f(1.0), P.size.xy - 1.0) / P.size.xy;

        // A finger calls some of them, all along the way it went
        let t = F.touch[u32(r.w * f32(${TOUCHES})) % ${TOUCHES}u];
        if (hash11(seed + 4u) < P.touch.x * t.flow.z) {
            let q = hash11(seed + 5u) * 2.0 * PI;
            a.at = clamp(mix(t.at.zw, t.at.xy, r.x) + vec2f(cos(q), sin(q)) * sqrt(r.y) * P.touch.y / P.size.xy, vec2f(0.002), vec2f(0.998));
            a.dir = q;
            a.kind = step(0.5, t.flow.w);
        }
    }
    if (!(dot(a.at, a.at) < 4.0) || !(abs(a.dir) < 1e6)) {
        a = Agent(vec2f(0.5), 0.0, a.kind);
        atomicAdd(&counted[1], 1u);
    }
    a.dir = a.dir - floor(a.dir / (2.0 * PI)) * 2.0 * PI;
    agents[i] = a;
    let c = vec2u(a.at * P.size.xy);
    // Two counts in a number: a family each
    atomicAdd(&left[c.x + c.y * u32(P.size.x)], select(1u, 65536u, a.kind > 0.5));
}
`;

export const TRAIL = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var before : texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> left : array<atomic<u32>>;
@group(0) @binding(3) var after : texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<storage, read_write> counted : array<atomic<u32>>;
@compute @workgroup_size(8, 8) fn spread(@builtin(global_invocation_id) id : vec3u) {
    let size = vec2i(P.size.xy);
    let c = vec2i(id.xy);
    if (any(c >= size)) { return; }
    var mean = vec2f(0);
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
        mean += textureLoad(before, clamp(c + vec2i(x, y), vec2i(0), size - 1), 0).xy;
    } }
    let was = textureLoad(before, c, 0);
    let n = atomicExchange(&left[id.x + id.y * u32(P.size.x)], 0u);
    let added = vec2f(f32(n & 65535u), f32(n >> 16u)) * P.size.w;
    let trail = min(mix(was.xy, mean / 9.0, P.trail.x) * P.trail.y + added, vec2f(40));
    // The relief follows slowly, and goes away more slowly than it came
    let goal = 1.0 - exp(-(trail.x + trail.y) * 0.55);
    let height = was.z + (goal - was.z) * select(P.trail.w * 0.35, P.trail.w, goal > was.z);
    let grown = max(height - was.z, 0.0);
    let fresh = min(was.w * 0.965 + grown * 6.0, 4.0);
    textureStore(after, c, select(vec4f(trail, height, fresh), vec4f(0), P.touch.w > 0.5));
    if ((id.x & 7u) == 0u && (id.y & 7u) == 0u) { atomicAdd(&counted[0], u32(fresh * 64.0)); }
}
`;
