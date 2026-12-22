/*
 * The instruments. A note is a formula of time, so the GPU works out all its samples at once: the notes of a world
 * take it a few milliseconds, and the audio thread only has to copy them.
 */
import { NOTES } from "./tuning.ts";

export const SYNTH = `
struct Sound { shape : vec4u, more : vec4f, pitch : array<vec4f, ${NOTES + 1}> };     // samples of a note, notes, voice, samples of the pad; rate
@group(0) @binding(0) var<uniform> S : Sound;
@group(0) @binding(1) var<storage, read_write> samples : array<f32>;
/* A 32 bits float has too few digits for a phase of thousands of turns: only what is left of the last one is kept */
fn turns(f : f32, i : u32) -> f32 {
    let step = f / S.more.x;
    let high = f32(i >> 9u) * fract(step * 512.0);
    return 2.0 * PI * fract(fract(high) + f32(i & 511u) * step);
}
fn partial(f : f32, i : u32, t : f32, fade : f32) -> f32 {
    // Nothing over what the rate can say
    return select(0.0, sin(turns(f, i)) * exp(-t / fade), f < S.more.x * 0.42);
}
fn drop(f : f32, i : u32, t : f32) -> f32 {
    // A drop: its pitch climbs as the bubble closes, over a bar of glass
    let climb = 0.055 * f * 0.03 * (1.0 - exp(-t / 0.03));
    let body = sin(turns(f, i) + 2.0 * PI * climb) * exp(-t / 0.55);
    return body * 0.62 + partial(f * 2.76, i, t, 0.16) * 0.22 + partial(f * 5.4, i, t, 0.06) * 0.12 + partial(f * 2.0, i, t, 0.3) * 0.10;
}
fn felt(f : f32, i : u32, t : f32) -> f32 {
    // A string under a soft hammer: a little too stiff to be in tune with itself
    var s = 0.0;
    for (var n = 1; n <= 10; n++) {
        let k = f32(n);
        let own = f * k * sqrt(1.0 + 0.00035 * k * k);
        s += partial(own, i, t, 1.3 / (0.6 + 0.4 * k)) * (0.75 / pow(k, 1.45)) * (1.0 - 0.6 * f32(n == 7));
        s += partial(own * 1.0013, i, t, 1.5 / (0.6 + 0.4 * k)) * (0.25 / pow(k, 1.45));
    }
    return s * 0.62;
}
fn glass(f : f32, i : u32, t : f32) -> f32 {
    // A bell that never quite starts
    let rub = 1.6 * exp(-t / 0.7) * sin(turns(f * 3.5, i));
    let one = sin(turns(f, i) + rub) * exp(-t / 1.0);
    let two = sin(turns(f * 1.0035, i) + rub * 0.8 + 1.0) * exp(-t / 1.2);
    return (one + two) * 0.34 + partial(f * 4.0, i, t, 0.8) * 0.10 * (0.6 + 0.4 * sin(t * 31.0));
}
fn wood(f : f32, i : u32, t : f32) -> f32 {
    // A tongue of metal on a wooden box
    let knock = (hash11(i) - 0.5) * exp(-t / 0.004) * 0.35;
    return partial(f, i, t, 0.42) * 0.62 + partial(f * 2.0, i, t, 0.20) * 0.16 + partial(f * 5.43, i, t, 0.07) * 0.18
        + partial(f * 0.5, i, t, 0.09) * 0.25 + knock;
}
@compute @workgroup_size(64) fn play(@builtin(global_invocation_id) id : vec3u) {
    let whole = S.shape.x * S.shape.y;
    if (id.x >= whole) { return; }
    let i = id.x % S.shape.x;
    let f = S.pitch[id.x / S.shape.x].x;
    let t = f32(i) / S.more.x;
    var s : f32;
    if (S.shape.z == 0u) { s = drop(f, i, t); } else if (S.shape.z == 1u) { s = felt(f, i, t); }
    else if (S.shape.z == 2u) { s = glass(f, i, t); } else { s = wood(f, i, t); }
    // High notes are heard more; the start and the end are never a click
    let soft = select(0.002, 0.03, S.shape.z == 2u);
    let end = f32(S.shape.x) / S.more.x;
    samples[id.x] = s * smoothstep(0.0, soft, t) * smoothstep(end, end - 0.25, t) * pow(220.0 / max(f, 220.0), 0.25);
}
/* The pad under the notes: a loop. Everything in it turns a whole number of times, so that its end is its start */
@compute @workgroup_size(64) fn pad(@builtin(global_invocation_id) id : vec3u) {
    if (id.x >= S.shape.w * 2u) { return; }
    let i = id.x % S.shape.w; let side = f32(id.x / S.shape.w);
    let rate = 1.0 / f32(S.shape.w); let root = S.pitch[0].x;
    var s = 0.0;
    for (var n = 0u; n < 24u; n++) {
        // Root, fifth, octave, ninth, each as a handful of strings a little apart
        let chord = array<f32, 4>(0.5, 0.75, 1.0, 1.125 * 1.0)[n & 3u];
        let harmonic = f32((n >> 2u) % 3u) + 1.0;
        let apart = 1.0 + (hash11(n * 9u + u32(side) * 77u) - 0.5) * 0.007;
        let whole = round(root * chord * harmonic * apart * f32(S.shape.w) / S.more.x);
        // The product stays exact: whole and i are integers
        let phase = f32((u32(whole) * i) % S.shape.w) * rate;
        let slow = 0.55 + 0.45 * sin(2.0 * PI * (f32(i) * rate * (1.0 + f32(n % 3u)) + hash11(n + 50u)));
        s += sin(2.0 * PI * phase + hash11(n) * 6.0) * slow / (harmonic * harmonic * 1.1) * (1.1 - 0.12 * f32(n & 3u));
    }
    samples[S.shape.x * S.shape.y + id.x] = s * 0.075;
}
`;
