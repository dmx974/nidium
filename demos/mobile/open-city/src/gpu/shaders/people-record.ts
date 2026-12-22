/*
 * The record of a person (src/gpu/person-record.ts) for the shaders: where each number is, by the same names.
 */
import { P, PERSON_FLOATS } from "../person-record.ts";

export const WGSL_RECORD = Object.entries(P).filter(([, at]) => typeof at == "number").map(([name, at]) => `const P_${name} = ${at}u;`).join(" ")
    + `\nstruct Man { v: array<f32, ${PERSON_FLOATS}> };\n`;
