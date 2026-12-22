/*
 * The plan of the island (src/world/plan.ts) for the shaders: the same numbers and functions, change both.
 */

export const PLAN_WGSL = `
const PX = 92.0; const PZ = 84.0; const NX = 6.0; const NZ = 12.0; const Z0 = -504.0; const RW = 7.5;
const X1 = 566.0; const Z1 = 518.0; const SEA = -1.2; const SHORE = -20.0; const CURB = 0.15; const CORNER = 5.0;
fn groundHeight(p: vec2f) -> f32 {
    let t = SHORE - p.x;
    var h = 0.0;
    if (t > 0.0) { h -= t * 0.0194 + clamp((t - 62.0) * 0.06, 0.0, 14.0); }
    let o = max(p.x - X1, abs(p.y) - Z1);
    return h - clamp((o - 5.0) * 0.35, 0.0, 10.0);
}
fn standHeight(p: vec2f) -> f32 {
    if (p.x <= SHORE || p.x >= X1 || abs(p.y) >= Z1) { return groundHeight(p); }
    let d = abs(vec2f(p.x - round(p.x / PX) * PX, p.y - Z0 - round((p.y - Z0) / PZ) * PZ));
    if (p.x > -RW && p.x < NX * PX + RW && abs(p.y) < -Z0 + RW && min(d.x, d.y) < RW) { return 0.0; }
    // The corners of the blocks are round
    let i = RW + CORNER - d; let off = p.x > 0.0 && p.x < NX * PX && abs(p.y) < -Z0 && min(i.x, i.y) > 0.0 && dot(i, i) > CORNER * CORNER;
    return select(CURB, 0.0, off);
}
fn signalState(node: vec2f, axis: f32, time: f32) -> f32 {
    let t = (time + ((node.x * 7.0 + node.y * 5.0) % 8.0) * 3.0 + axis * 12.0) % 24.0;
    return select(select(2.0, 1.0, t < 11.5), 0.0, t < 9.5);
}
`;
