/*
 * Where a direction is in the maps of the sky: the clear sky (dense at the horizon, turned with the sun) and the dome of
 * the clouds.
 */
export const WGSL_SKYMAP = `
fn skyUV(d: vec3f, sun: vec3f) -> vec2f {
    let lat = asin(clamp(d.y, -1.0, 1.0));
    let a = normalize(d.xz + vec2f(1e-5, 0.0)); let b = normalize(sun.xz + vec2f(1e-5, 0.0));
    let az = acos(clamp(dot(a, b), -1.0, 1.0));
    return vec2f(az / 3.14159265, 0.5 + 0.5 * sign(lat) * sqrt(abs(lat) / 1.5707963));
}
// A night over a city: dark blue, and the glow of its lamps on the haze low in the sky
fn nightGlow(d: vec3f) -> vec3f { let g = exp(-max(d.y, 0.0) * 6.0); return vec3f(0.0055, 0.0088, 0.0185) + vec3f(0.036, 0.024, 0.017) * g; }
fn domeUV(d: vec3f) -> vec2f { return d.xz / (1.0 + max(d.y, 0.0)) * 0.4975 + 0.5; }
fn domeDir(uv: vec2f) -> vec3f { let p = (uv - 0.5) / 0.4975; let r = dot(p, p); return vec3f(2.0 * p.x, 1.0 - r, 2.0 * p.y) / (1.0 + r); }
`;
