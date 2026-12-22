/*
 * How the sea moves: the swell, the rollers that slow down, stand up and break where it gets shallow, and how far each
 * one runs up the sand. src/world/waves.ts has the same height for the game: change both.
 */
export const WGSL_WAVES_AT = `
const WATERLINE = -81.86; const ROLL = 7.0;              // where the sand meets a still sea; seconds between two rollers
// How strong a roller is along the beach, 0 to 1
fn strength(k: f32, z: f32) -> f32 { return 0.5 + 0.27 * sin(z / 19.0 + k * 2.4) + 0.23 * sin(z / 43.0 - k * 4.1 + 1.0); }
// Offshore distance to seconds: a crest goes at sqrt(g depth)
fn toShore(u: f32) -> f32 { return 8.05 * (sqrt(0.0794 * max(u, 0.0) + 0.35) - 0.592); }
fn phaseAt(u: f32, z: f32, t: f32) -> f32 { return (t + toShore(u)) / ROLL + 0.13 * sin(z / 71.0 + 0.7) + 0.05 * sin(z / 27.0 + 2.0); }
// h: its height; since: the part of a period since the last crest; steep: how much it stands up; broken: how white it is; lean: how far its top is ahead
struct Roller { h: f32, since: f32, steep: f32, broken: f32, lean: f32, top: f32 };
fn roller(x: f32, z: f32, t: f32, storm: f32) -> Roller {
    let u = WATERLINE - x; let there = smoothstep(530.0, 490.0, abs(z)) * smoothstep(72.0, 34.0, u) * smoothstep(-1.0, 2.0, u);
    if (there <= 0.0) { return Roller(0.0, 0.5, 0.0, 0.0, 0.0, 0.0); }
    let ph = phaseAt(u, z, t); let k = floor(ph); let f = ph - k; let most = 0.80 * (0.0794 * max(u, 0.0) + 0.10);
    let want = (0.30 + 0.75 * vec2f(strength(k, z), strength(k + 1.0, z))) * (1.0 + 0.8 * storm) * there; let r = want / most;
    let size = most * r / pow(1.0 + r * r * r * r, vec2f(0.25)); let steep = smoothstep(vec2f(0.35), vec2f(1.0), r); let broken = smoothstep(vec2f(0.85), vec2f(1.35), r);
    let back = size.x * exp(-pow(f / 0.13, 1.25)); let front = size.y * exp(-pow((1.0 - f) / mix(0.13, 0.030, steep.y), 1.5));
    let after = f < 0.5; let one = select(front / max(size.y, 1e-4), back / max(size.x, 1e-4), after); let s = select(steep.y, steep.x, after); let b = select(broken.y, broken.x, after);
    let h = back + front; return Roller(h - 0.07 * (size.x + size.y), f, s, b, h * one * one * s * 0.95 * (1.0 - 0.45 * b), one);
}
fn swell(p: vec2f, t: f32, storm: f32) -> f32 {
    let deep = clamp((SEA - groundHeight(p)) * 0.30, 0.04, 1.0);
    return (sin(p.x * 0.115 + p.y * 0.021 + t * 0.95) * 0.17 + sin(p.x * 0.071 - p.y * 0.05 + t * 0.71 + 1.0) * 0.14 + sin(p.x * 0.21 + p.y * 0.12 + t * 1.4) * 0.07
        + sin(p.x * 0.43 - p.y * 0.31 + t * 2.1) * 0.035 + sin(p.x * 0.27 + p.y * 0.55 + t * 2.4) * 0.03) * deep * (1.0 + 1.3 * storm);
}
// How far up the sand: x, the edge of the water now; y, the highest edge of the last waves; z, the part of the period
fn reach(k: f32, z: f32) -> f32 { return 1.6 + 5.6 * strength(k, z) + 0.55 * sin(z / 5.3 + k * 1.7) + 0.25 * sin(z / 2.1 + k * 3.1); }
fn wash(z: f32, t: f32) -> vec3f {
    let ph = phaseAt(0.0, z, t); let k = floor(ph); let f = ph - k; let now = reach(k, z); let up = sin(3.1415927 * pow(f, 0.62));
    return vec3f(now * up, max(select(now * up, now, f > 0.33), max(reach(k - 1.0, z), reach(k - 2.0, z) - 0.6)), f);
}
`;
