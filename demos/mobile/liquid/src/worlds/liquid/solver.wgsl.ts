/*
 * How the liquid moves: a moving least squares material point method (MLS-MPM) in three dimensions. The particles give
 * their speed to a grid, the grid gets the forces, the particles take it back and move.
 */
import { SHARED } from "./shared.wgsl.ts";

const PARTICLES = `
struct Particle {
    at : vec4f,         // position, density
    speed : vec4f,      // speed, what it shows (foam or heat)
    a : vec4f,          // the affine speed around it, by columns
    b : vec4f,
    c : vec4f
};
`;

/* The weights of the 3x3x3 cells around a particle (quadratic B-splines) */
const WEIGHTS = `
fn weights(d : vec3f) -> array<vec3f, 3> {
    return array(0.5 * (0.5 - d) * (0.5 - d), 0.75 - d * d, 0.5 * (0.5 + d) * (0.5 + d));
}
fn cell(c : vec3i) -> i32 { return c.x + i32(P.dims.x) * (c.y + i32(P.dims.y) * c.z); }
`;

/* What the particles give to the grid. The grid has integers: only these can be added by many at once */
export const SCATTER = `${SHARED}${PARTICLES}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read> particles : array<Particle>;
@group(0) @binding(2) var<storage, read_write> grid : array<atomic<i32>>;
${WEIGHTS}
const FIXED = 524288.0;
@compute @workgroup_size(64) fn scatter(@builtin(global_invocation_id) id : vec3u) {
    if (id.x >= P.dims.w) { return; }
    let p = particles[id.x];
    let base = vec3i(floor(p.at.xyz));
    let d = p.at.xyz - vec3f(base) - 0.5;
    var w = weights(d);
    let rho = max(p.at.w, 0.3 * P.matter.y);
    let dt = P.gravity.w;
    // The pressure of a liquid that resists being compressed much more than being pulled apart
    let r = min(rho / P.matter.y, 3.0);
    let pressure = max(P.matter.x * (r * r - 1.0), P.matter.w);
    let C = mat3x3f(p.a.xyz, p.b.xyz, p.c.xyz);
    let strain = C + transpose(C);
    let A = C - (4.0 * dt / rho) * (P.matter.z * strain - pressure * mat3x3f(1, 0, 0, 0, 1, 0, 0, 0, 1));
    for (var i = 0; i < 27; i++) {
        let o = vec3i(i % 3, (i / 3) % 3, i / 9);
        let weight = w[o.x].x * w[o.y].y * w[o.z].z;
        let away = vec3f(o) - 1.0 - d;
        let m = weight * (p.speed.xyz + A * away);
        let at = 4 * cell(base + o - 1);
        atomicAdd(&grid[at], i32(m.x * FIXED));
        atomicAdd(&grid[at + 1], i32(m.y * FIXED));
        atomicAdd(&grid[at + 2], i32(m.z * FIXED));
        atomicAdd(&grid[at + 3], i32(weight * FIXED));
    }
}
`;

/* The speed of each cell: gravity, the walls, the fingers */
export const GRID = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read_write> grid : array<vec4i>;
@group(0) @binding(2) var<uniform> F : Frame;
@compute @workgroup_size(64) fn grid_step(@builtin(global_invocation_id) id : vec3u) {
    let count = P.dims.x * P.dims.y * P.dims.z;
    if (id.x >= count) { return; }
    let g = grid[id.x];
    // Too little of a particle to have a mass: what it gave would be read as a number that isn't one
    if (g.w <= 0) { grid[id.x] = vec4i(0); return; }
    let mass = f32(g.w) / 524288.0;
    var v = vec3f(g.xyz) / 524288.0 / max(mass, 1e-4);
    let dt = P.gravity.w;
    v += P.gravity.xyz * dt;

    let c = vec3u(id.x % P.dims.x, (id.x / P.dims.x) % P.dims.y, id.x / (P.dims.x * P.dims.y));
    let at = vec3f(c) + 0.5 - LO;
    let box = P.box.xyz;

    // A finger is a rod through the whole tray, that pushes what is around it and drags it along
    for (var i = 0u; i < u32(F.view.w); i++) {
        let t = F.touch[i];
        let force = t.flow.z;
        if (force <= 0.01) { continue; }
        // On the line of sight of the finger, at the height of this cell
        let depth = (P.eye.z + box.z - at.z) / P.eye.z;
        let glass = (vec2f(t.at.x, 1.0 - t.at.y) - 0.5) * box.xy;
        let rod = P.eye.xy + (glass - P.eye.xy) * depth + 0.5 * box.xy;
        let away = at.xy - rod;
        let far = length(away);
        let reach = P.more.z;
        if (far < reach) {
            let k = force * (1.0 - smoothstep(0.35 * reach, reach, far));
            // From widths of the screen per second to cells per unit of time (24 of them in a second)
            var drag = vec2f(t.flow.x, -t.flow.y) * box.xy / 24.0;
            drag *= min(1.0, 3.2 / max(length(drag), 1e-3));
            let out = away / max(far, 0.3);
            v = mix(v, vec3f(drag + out * 0.9, v.z * 0.7 + 0.25), k * 0.55);
        }
    }

    // The stones
    if (P.floorB.w > 0.02) {
        for (var i = 0; i < 3; i++) {
            let k = stone(i);
            let r = vec3f(k.z, k.z, k.z * k.w) * P.floorB.w + 0.4;
            let e = vec3f(at.xy - 0.5 * box.xy - k.xy, at.z) / r;
            if (dot(e, e) < 1.0) {
                let n = normalize(e / r);
                v -= n * min(dot(v, n), 0.0) * 1.05;
            }
        }
    }

    // The walls: nothing goes through, and a thick liquid holds on them
    let grip = P.more.x;
    if (at.x < 0.5) { v = vec3f(max(v.x, 0.0), v.yz * grip); }
    if (at.x > box.x - 0.5) { v = vec3f(min(v.x, 0.0), v.yz * grip); }
    if (at.y < 0.5) { v = vec3f(v.x * grip, max(v.y, 0.0), v.z * grip); }
    if (at.y > box.y - 0.5) { v = vec3f(v.x * grip, min(v.y, 0.0), v.z * grip); }
    if (at.z < 0.5) { v = vec3f(v.xy * grip, max(v.z, 0.0)); }
    if (at.z > box.z - 0.5) { v.z = min(v.z, 0.0); }

    let speed = length(v);
    v *= min(1.0, 3.6 / max(speed, 1e-4));     // under a cell per step, whatever happens
    grid[id.x] = bitcast<vec4i>(vec4f(v, mass));
}
`;

/* What the particles take back from the grid, then they move */
export const GATHER = `${SHARED}${PARTICLES}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read_write> particles : array<Particle>;
@group(0) @binding(2) var<storage, read> grid : array<vec4f>;
@group(0) @binding(3) var<storage, read_write> drawn : array<vec4f>;
@group(0) @binding(4) var<uniform> F : Frame;
@group(0) @binding(5) var<storage, read_write> count : array<atomic<u32>>;
${WEIGHTS}
@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) id : vec3u) {
    if (id.x >= P.dims.w) { return; }
    var p = particles[id.x];
    let base = vec3i(floor(p.at.xyz));
    let d = p.at.xyz - vec3f(base) - 0.5;
    var w = weights(d);
    var v = vec3f(0); var rho = 0.0;
    var a = vec3f(0); var b = vec3f(0); var c = vec3f(0);
    for (var i = 0; i < 27; i++) {
        let o = vec3i(i % 3, (i / 3) % 3, i / 9);
        let weight = w[o.x].x * w[o.y].y * w[o.z].z;
        let away = vec3f(o) - 1.0 - d;
        let g = grid[cell(base + o - 1)];
        let gv = g.xyz * weight;
        v += gv; rho += g.w * weight;
        a += gv * away.x; b += gv * away.y; c += gv * away.z;
    }
    let dt = P.gravity.w;
    let box = P.box.xyz;
    var x = p.at.xyz + v * dt;

    // The walls push before they stop, and the tray has round corners
    let soft = 0.35;
    let ahead = x + v * dt * 2.0 - LO;
    v += soft * (max(vec3f(0.6) - ahead, vec3f(0)) - max(ahead - (box - 0.6), vec3f(0)));
    let half = 0.5 * box.xy; let radius = P.box.w;
    let q = x.xy - LO - half;
    let e = abs(q) - (half - radius);
    if (e.x > 0.0 && e.y > 0.0) {
        let l = length(e);
        if (l > radius - 0.5) {
            let n = e / l * sign(q);
            v = vec3f(v.xy - n * max(dot(v.xy, n), 0.0), v.z);
            x = vec3f(x.xy - n * (l - radius + 0.5), x.z);
        }
    }

    // Heat (lava) or foam: what the surface shows of the last moments of the particle
    let speed = length(v);
    var shown = p.speed.w;
    if (P.look.x > 0.0) {
        var heat = 0.16 + 0.30 * sat(speed * 0.9) + 0.25 * hash11(id.x);
        for (var i = 0u; i < u32(F.view.w); i++) {
            let t = F.touch[i];
            let far = distance(x.xy - LO, vec2f(t.at.x, 1.0 - t.at.y) * box.xy);
            heat += t.flow.z * P.more.w * (1.0 - smoothstep(1.0, 1.7 * P.more.z, far));
        }
        shown += (heat - shown) * select(0.006, 0.09, heat > shown);
    } else {
        // Where it's fast and torn apart
        let foam = sat(speed * 0.7 - 0.95) * (1.0 - smoothstep(0.35, 0.75, rho / P.matter.y));
        shown = max(foam, shown * 0.975);
    }

    let fade = 1.0 - P.more.y;
    p.a = vec4f(a * 4.0 * fade, 0); p.b = vec4f(b * 4.0 * fade, 0); p.c = vec4f(c * 4.0 * fade, 0);
    // Written so that what isn't a number is caught too
    if (!(dot(v, v) < 64.0 && rho < 1e4 && dot(x, x) < 1e7)) {
        x = LO + box * vec3f(hash11(id.x), 0.2 * hash11(id.x + 7u), 0.3);
        v = vec3f(0); rho = P.matter.y; shown = 0.0;
        p.a = vec4f(0); p.b = vec4f(0); p.c = vec4f(0);
        atomicAdd(&count[1], 1u);
    }
    x = clamp(x, vec3f(LO + 0.02), LO + box - 0.02);
    // The density was the one of the cells before they moved: where they go tells the one of the next step
    p.at = vec4f(x, rho * clamp(1.0 - dt * (p.a.x + p.b.y + p.c.z), 0.6, 1.6));
    p.speed = vec4f(v, shown);
    particles[id.x] = p;
    drawn[id.x] = vec4f(x - LO, floor(min(rho / P.matter.y, 3.0) * 64.0) + min(shown, 0.98));
    if ((id.x & 63u) == 0u) { atomicAdd(&count[0], u32(speed * 256.0)); }
}
`;

/*
 * The tray changes: another size of the window, another number of particles, the phone that turns. Each particle
 * goes to the same place of the new tray, or to the place it has once the phone was turned a quarter.
 */
export const MOVE = `${SHARED}${PARTICLES}
@group(0) @binding(9) var<uniform> P : Params;    // not read here, the stones name it
struct Move { was : vec4f, to : vec4f, how : vec4u };   // sizes; particles before, after, turned (1, 2), 1 to fill
@group(0) @binding(0) var<uniform> M : Move;
@group(0) @binding(1) var<storage, read> before : array<Particle>;
@group(0) @binding(2) var<storage, read_write> after : array<Particle>;
@compute @workgroup_size(64) fn move_all(@builtin(global_invocation_id) id : vec3u) {
    let i = id.x;
    if (i >= M.how.y) { return; }
    let r = vec3f(hash11(i * 3u), hash11(i * 3u + 1u), hash11(i * 3u + 2u));
    var p : Particle;
    if (M.how.w == 1u) {
        // A column of liquid held at the top of the tray, let go
        p.at = vec4f(LO + M.to.xyz * (vec3f(0.06, 0.46, 0.05) + r * vec3f(0.88, 0.5, 0.42)), 4.0);
        p.speed = vec4f(0, 0, 0, 0);
    } else {
        p = before[i % M.how.x];
        var u = (p.at.xyz - LO) / M.was.xyz;
        var v = p.speed.xyz;
        if (M.how.z == 1u) { u = vec3f(1.0 - u.y, u.x, u.z); v = vec3f(-v.y, v.x, v.z); }
        if (M.how.z == 2u) { u = vec3f(u.y, 1.0 - u.x, u.z); v = vec3f(v.y, -v.x, v.z); }
        // Those that are added start next to the one they come from
        u += (r - 0.5) * f32(i >= M.how.x) / M.to.xyz;
        p.at = vec4f(LO + clamp(u, vec3f(0.001), vec3f(0.999)) * M.to.xyz, p.at.w);
        p.speed = vec4f(v, p.speed.w);
        if (M.how.z != 0u) { p.a = vec4f(0); p.b = vec4f(0); p.c = vec4f(0); }
    }
    after[i] = p;
}
@group(0) @binding(3) var<storage, read_write> back : array<Particle>;
@group(0) @binding(4) var<storage, read> moved : array<Particle>;
@compute @workgroup_size(64) fn move_back(@builtin(global_invocation_id) id : vec3u) {
    if (id.x < M.how.y) { back[id.x] = moved[id.x]; }
}
`;
