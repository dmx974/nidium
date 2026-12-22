/*
 * Where the probes of the light are (src/gpu/shaders/probes.ts), for what fills them and what reads them.
 */

/* Meters: where the grid starts, its cells, and how many there are across, along, and in height */
export const PROBES = { X: -66, Z: -540, CELL: 6, ACROSS: 112, ALONG: 180, LEVELS: 8, GROUP: 4 } as const;

/* The levels are closer to each other near the ground */
export const WGSL_PROBE_SPACE = `
fn probeUV(p: vec3f) -> vec3f {
    let k = log2(max((p.y - 1.0) / 3.2, -0.3) + 1.0) / 0.696;
    return vec3f((p.x - ${PROBES.X.toFixed(1)}) / ${(PROBES.CELL * PROBES.ACROSS).toFixed(1)}, (k + 0.5) / ${PROBES.LEVELS.toFixed(1)}, (p.z - ${PROBES.Z.toFixed(1)}) / ${(PROBES.CELL * PROBES.ALONG).toFixed(1)});
}
fn probeHeight(level: f32) -> f32 { return 1.0 + 3.2 * (exp2(level * 0.696) - 1.0); }
`;
