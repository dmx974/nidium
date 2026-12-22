/* Source to working picture through the homography, mipmaps and copies, and the untouched "before". */
import { COMMON, VERTEX } from "./common.ts";

export const GEOMETRY: string = VERTEX + `
@group(0) @binding(0) var<uniform> m: mat3x3f;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f {
    let h = m * vec3f(v.uv, 1.0);
    return vec4f(textureSample(src, smp, h.xy / h.z).rgb, 1.0);
}
`;

export const COPY: string = VERTEX + `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(textureSample(src, smp, v.uv).rgb, 1.0); }
`;

export const ENCODE: string = VERTEX + COMMON + `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(toSrgb(textureSample(src, smp, v.uv).rgb), 1.0); }
`;
