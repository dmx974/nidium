/*
 * The map of what never moves, as the start of a map of the shadows: the same size, pixel for pixel.
 */
import { WGSL_QUAD } from "./screen.ts";

export const WGSL_KEPT = WGSL_QUAD + `
@group(0) @binding(0) var kept: texture_depth_2d;
@fragment fn fs(i: QOut) -> @builtin(frag_depth) f32 { return textureLoad(kept, vec2i(i.pos.xy), 0); }
`;
