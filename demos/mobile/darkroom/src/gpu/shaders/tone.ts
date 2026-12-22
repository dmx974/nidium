/* The encoded part: whites, blacks, contrast and the tone curves. */
export const TONE = `fn curveAt(x: f32, channel: u32) -> f32 {
    let p = clamp(x, 0.0, 1.0) * 255.0;
    let i = u32(p);
    return mix(curves[i][channel], curves[min(i + 1u, 255u)][channel], fract(p));
}

fn tone(color: vec3f, localContrast: f32) -> vec3f {
    var e = color;
    /* Whites and blacks move the two ends */
    if (u.light2.x != 0.0 || u.light2.y != 0.0) {
        let x = clamp(e, vec3f(0.0), vec3f(1.0));
        e += u.light2.x * 0.24 * x * x * x + u.light2.y * 0.2 * pow(1.0 - x, vec3f(3.0));
    }

    let contrast = u.light.y + localContrast;
    if (contrast != 0.0) {
        let x = clamp(e, vec3f(0.0), vec3f(1.0));
        if (contrast > 0.0) {
            let s = x * x * (3.0 - 2.0 * x);
            e = mix(x, s, contrast * 0.9);
        } else {
            e = mix(x, (x - 0.5) * 0.45 + 0.5, -contrast);
        }
    }

    /* Tone curves: the master, then each channel */
    if (u.misc2.z > 0.5) {
        e = vec3f(curveAt(curveAt(e.r, 0u), 1u), curveAt(curveAt(e.g, 0u), 2u), curveAt(curveAt(e.b, 0u), 3u));
    }

    return e;
}
`;
