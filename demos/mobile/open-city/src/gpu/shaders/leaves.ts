/*
 * The leaves of a plant, from any distance. What the culling says of an instance is in the number of its draw: how much its
 * leaves have grown and how much of it is drawn, next to which one it is.
 */

/* How much leaves grow at most, as a power of two; over how much of one a leaf shrinks before it's gone */
const MOST_GROWTH = 4, SHRINKS = 0.15;
/* What the whole range of an offset from the middle of a leaf is, in meters */
export const LEAF_REACH = 0.16;

/* When the k-th leaf of a list goes, from 0 (first) to 1 (never). power: how the others make up for it (src/gpu/meshes/plants.ts) */
export function rankOf(k: number, count: number, power: number): number {
    return Math.min(1, Math.log2(count / (k + 1)) * power / MOST_GROWTH);
}

/* How much the leaves have grown when only this part of them is left, the others being gone */
export const growthAt = (part: number, power: number): number => 2 ** (Math.log2(1 / part) * power + SHRINKS);

/* The number of an instance has 16 bits; its growth 9; how much of it is drawn 6; whether another level draws the rest 1 */
export const WGSL_WHICH = `
fn packed(id: u32, growth: f32, part: f32, second: bool) -> u32 {
    return id | (u32(round(clamp(log2(max(growth, 1.0)) / ${MOST_GROWTH}.0, 0.0, 1.0) * 511.0)) << 16u) | (u32(round(clamp(part, 0.0, 1.0) * 63.0)) << 25u) | select(0u, 0x80000000u, second);
}
fn whichOf(id: u32) -> u32 { return id & 0xffffu; }
fn growthOf(id: u32) -> f32 { return f32((id >> 16u) & 511u) * ${MOST_GROWTH / 511}; }        // as a power of two
const MOST = ${MOST_GROWTH}.0; const WIDEST = 0.5;
fn widerOf(id: u32) -> f32 { return growthOf(id) / MOST * WIDEST; }       // what isn't a plant: how much is added around it, in meters
fn partOf(id: u32) -> f32 { return f32((id >> 25u) & 63u) / 63.0; }
// Where a corner of a leaf is. leaf: from its middle, and when it goes
fn grown(p: vec3f, leaf: vec4f, id: u32) -> vec3f {
    let g = growthOf(id); let left = clamp((leaf.w * ${MOST_GROWTH}.0 + ${SHRINKS} - g) / ${SHRINKS}, 0.0, 1.0);
    return p + leaf.xyz * ${LEAF_REACH} * (exp2(g) * left - 1.0);
}
`;
