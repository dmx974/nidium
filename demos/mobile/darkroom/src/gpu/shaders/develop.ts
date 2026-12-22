/* Everything a finger changes, in one pass: each stage lives in the file of its effect. */
import { COMMON, VERTEX } from "./common.ts";
import { FINISH } from "./finish.ts";
import { GRADING } from "./grading.ts";
import { LIGHT } from "./light.ts";
import { LOOK } from "./look.ts";
import { MASKS } from "./masks.ts";
import { MIXER } from "./mixer.ts";
import { TONE } from "./tone.ts";

const INPUTS = `
struct U {
    size: vec4f, light: vec4f, light2: vec4f, color: vec4f, detail: vec4f, misc: vec4f, misc2: vec4f,
    mixer: array<vec4f, 8>, grade: array<vec4f, 3>, split: array<vec4f, 2>, look: array<vec4f, 6>,
    masks: array<vec4f, 16>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var base: texture_2d<f32>;
@group(0) @binding(3) var guide: texture_2d<f32>;
@group(0) @binding(4) var wide: texture_2d<f32>;
@group(0) @binding(5) var brush: texture_2d<f32>;
@group(0) @binding(6) var<storage, read> curves: array<vec4f, 256>;
`;

const MAIN = `
@fragment fn fs(v: V) -> @location(0) vec4f {
    let p = vec2i(v.pos.xy);
    let local = localAt(v.uv, textureSampleLevel(brush, smp, v.uv, 0.0));
    var e = tone(toSrgb(light(p, v.uv, local)), local.adjust.y);
    if (u.misc2.y > 0.5) { e = mixHues(e); }
    let saturation = u.color.y + local.adjust.z;
    if (u.color.x != 0.0 || saturation != 0.0) { e = saturate3(e, saturation, u.color.x); }
    e = gradeColor(e);
    if (u.misc.w > 0.0) { e = mix(e, filmLook(clamp(e, vec3f(0.0), vec3f(1.0))), u.misc.w); }
    e = finish(e, v.uv);
    return vec4f(clamp(e, vec3f(0.0), vec3f(1.0)), local.shown);
}
`;

export const DEVELOP: string = VERTEX + COMMON + INPUTS + MASKS + LIGHT + TONE + MIXER + GRADING + LOOK + FINISH + MAIN;
