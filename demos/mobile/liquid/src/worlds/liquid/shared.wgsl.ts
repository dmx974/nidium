/*
 * What the shaders of the liquid share. The space is a tray that lies behind the screen: x to the right, y to the top
 * of the screen, z towards the eye. Its unit is a cell of the grid, and its inside starts at LO on each axis.
 */

/** The place of each part of |Params|, in numbers. What is from MATTER on is the preset (presets.ts) */
export const PARAMS = {
    box: 0, dims: 4, gravity: 8, eye: 12, change: 16,
    matter: 20, touch: 24, absorb: 28, scatter: 32, floorA: 36, floorB: 40, key: 44, look: 48,
    count: 52
} as const;

export const SHARED = `
const LO = 2.0;
struct Params {
    box : vec4f,        // size of the inside, in cells; radius of its corners
    dims : vec4u,       // cells of the grid on each axis, particles in use
    gravity : vec4f,    // and the time step
    eye : vec4f,        // where it's seen from: x and y from the middle, distance to the glass; radius of a particle
    change : vec4f,     // the pattern the floor had, how much of the new one is there, 0, 0
    matter : vec4f,     // stiffness, density at rest, viscosity, lowest pressure (cohesion)
    more : vec4f,       // grip of the walls, damping of the swirls, radius of a finger, heat of a finger
    absorb : vec4f,     // what a cell of the liquid takes of each color, index of refraction
    scatter : vec4f,    // the color of its thickness, how much
    floorA : vec4f,     // the two colors of the floor, its pattern
    floorB : vec4f,     // how much of the stones is there
    key : vec4f,        // the color of the light, 1 for metal
    look : vec4f        // heat that glows, foam, strength of the caustics, reflections
};
/* Three stones on the floor, in the hundredths of the width of the tray: their middle, their size across */
const STONES = array(vec4f(-21, 31, 15, 0.52), vec4f(24, -8, 21, 0.44), vec4f(-17, -58, 17, 0.55));
/* Their place in cells from the middle of the tray, and their radius. P.floorB.w is how much they are there */
fn stone(i : i32) -> vec4f {
    let s = STONES[i]; let unit = P.box.x / 100.0;
    let tall = P.box.y / P.box.x / 2.174;
    let turned = select(s.xy * vec2f(1, tall), vec2f(-s.y, s.x) * vec2f(0.7, 0.45), tall < 0.5);
    return vec4f(turned * unit, s.z * min(P.box.x, P.box.y) / 100.0, s.w);
}
`;
