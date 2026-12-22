/* The color mixer: eight hues, each shifted, saturated and lightened; then vibrance and saturation. */
export const MIXER = `fn rgbToHsl(c: vec3f) -> vec3f {
    let hi = max(c.r, max(c.g, c.b));
    let lo = min(c.r, min(c.g, c.b));
    let l = (hi + lo) * 0.5;
    let d = hi - lo;
    if (d < 0.00001) { return vec3f(0.0, 0.0, l); }
    let s = d / max(1.0 - abs(2.0 * l - 1.0), 0.00001);
    var h: f32;
    if (hi == c.r) { h = (c.g - c.b) / d; }
    else if (hi == c.g) { h = (c.b - c.r) / d + 2.0; }
    else { h = (c.r - c.g) / d + 4.0; }
    return vec3f(fract(h / 6.0) * 360.0, s, l);
}

fn hslToRgb(h: vec3f) -> vec3f {
    let c = (1.0 - abs(2.0 * h.z - 1.0)) * h.y;
    let k = fract(vec3f(h.x / 360.0) + vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0;
    let rgb = clamp(abs(k - 3.0) - 1.0, vec3f(0.0), vec3f(1.0));
    return (rgb - 0.5) * c + h.z;
}

fn mixHues(e: vec3f) -> vec3f {
    let hsl = rgbToHsl(clamp(e, vec3f(0.0), vec3f(1.0)));
    var shift = vec3f(0.0);
    var centers = array<f32, 9>(0.0, 30.0, 58.0, 120.0, 180.0, 225.0, 275.0, 320.0, 360.0);
    for (var i = 0; i < 8; i++) {
        if (hsl.x >= centers[i] && hsl.x <= centers[i + 1]) {
            let t = smoothstep(0.0, 1.0, (hsl.x - centers[i]) / (centers[i + 1] - centers[i]));
            shift = mix(u.mixer[i].xyz, u.mixer[(i + 1) % 8].xyz, t);
            break;
        }
    }
    let strength = smoothstep(0.02, 0.25, hsl.y);
    let c = hslToRgb(vec3f(fract((hsl.x + shift.x * 35.0 * strength) / 360.0) * 360.0,
                           clamp(hsl.y * (1.0 + shift.y * strength), 0.0, 1.0), hsl.z));
    return c * exp2(shift.z * 0.9 * strength);
}

/* Vibrance: more for what has little color, less for skin-like oranges */
fn saturate3(e: vec3f, saturation: f32, vibrance: f32) -> vec3f {
    let y = dot(e, LUMA);
    let chroma = max(e.r, max(e.g, e.b)) - min(e.r, min(e.g, e.b));
    let skin = smoothstep(0.0, 0.3, e.r - e.b) * step(e.b, e.g);
    let vib = vibrance * (1.0 - clamp(chroma * 1.5, 0.0, 1.0)) * (1.0 - 0.4 * skin);
    return vec3f(y) + (e - vec3f(y)) * max(0.0, (1.0 + saturation) * (1.0 + vib));
}
`;
