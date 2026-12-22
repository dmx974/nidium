/* The print: vignette, light leaks, grain and borders. */
export const FINISH = `fn finish(color: vec3f, uv: vec2f) -> vec3f {
    var e = color;
    let aspect = vec2f(u.misc2.x, 1.0);
    let centered = (uv - 0.5) * aspect / max(u.misc2.x, 1.0);
    if (u.detail.z != 0.0) {
        let d = smoothstep(0.18, 0.78, length(centered * vec2f(1.0, 1.0)) * 1.25);
        let k = u.detail.z * d;
        /* Negative darkens (multiply), positive fades towards white */
        if (k < 0.0) { e *= 1.0 + k * 0.85; } else { e += (1.0 - e) * k * 0.7; }
    }

    /* Light leaks, screened over the picture */
    let leak = i32(u.misc.y);
    if (leak > 0) {
        var glow = vec3f(0.0);
        let q = uv * aspect;
        let n = sin(q.y * 7.0 + sin(q.x * 5.0)) * 0.5 + sin(q.y * 17.0 - q.x * 3.0) * 0.25;
        if (leak == 1) {
            let d = (1.0 - uv.x) + n * 0.07;
            glow = vec3f(1.0, 0.36, 0.08) * exp(-d * d * 9.0) * (0.75 + 0.25 * n) + vec3f(1.0, 0.75, 0.3) * exp(-d * d * 55.0) * 0.6;
        } else if (leak == 2) {
            let d = length((uv - vec2f(0.02, 0.02)) * vec2f(1.0, 0.85));
            glow = vec3f(1.0, 0.22, 0.1) * exp(-d * d * 3.5) * 0.85 + vec3f(1.0, 0.8, 0.5) * exp(-d * d * 22.0) * 0.55;
        } else if (leak == 3) {
            let d = length(centered);
            let bright = max(dot(textureSampleLevel(wide, smp, uv, 0.0).rgb, LUMA) - 0.15, 0.0);
            glow = vec3f(1.0, 0.28, 0.12) * bright * 1.4 + vec3f(1.0, 0.5, 0.35) * smoothstep(0.35, 0.8, d) * 0.15;
        } else {
            let t = dot(uv - vec2f(0.75, 0.2), normalize(vec2f(1.0, 0.8))) + n * 0.02;
            let band = exp(-t * t * 70.0);
            glow = clamp(vec3f(1.0) - abs(vec3f(t * 9.0) - vec3f(0.8, 0.0, -0.8)), vec3f(0.0), vec3f(1.0)) * band * 0.75;
        }
        e = 1.0 - (1.0 - clamp(e, vec3f(0.0), vec3f(1.0))) * (1.0 - glow * u.misc.z);
    }

    /* Grain: value noise on a grid tied to the picture, so preview and export have the same grain */
    if (u.detail.w > 0.0) {
        let g = uv * u.size.zw;
        let i = vec2u(g);
        let f = fract(g);
        let s = f * f * (3.0 - 2.0 * f);
        let n = mix(mix(hash(i), hash(i + vec2u(1u, 0u)), s.x), mix(hash(i + vec2u(0u, 1u)), hash(i + vec2u(1u, 1u)), s.x), s.y)
              + (hash(i * 3u + vec2u(17u, 5u)) - 0.5) * 0.5 - 0.5;
        let y = clamp(dot(e, LUMA), 0.0, 1.0);
        e += n * u.detail.w * 0.22 * (1.0 - abs(y - 0.45) * 1.2);
    }

    /* Borders, drawn inside the frame: the exported size does not change */
    let border = i32(u.misc.x);
    if (border > 0) {
        let px = uv * u.size.xy;
        let unit = min(u.size.x, u.size.y);
        let edge = min(min(px.x, u.size.x - px.x), min(px.y, u.size.y - px.y));
        let paper = vec3f(0.945, 0.93, 0.9) - hash(vec2u(px)) * 0.018;
        if (border == 1) {
            if (edge < unit * 0.045) { e = paper; }
            else if (edge < unit * 0.047) { e *= 0.8; }
        } else if (border == 2) {
            let along = select(px.x, px.y, u.size.y >= u.size.x);
            let across = select(px.y, px.x, u.size.y >= u.size.x);
            let width = select(u.size.y, u.size.x, u.size.y >= u.size.x);
            let band = unit * 0.1;
            if (across < band || across > width - band) {
                e = vec3f(0.035, 0.032, 0.03);
                let a = min(across, width - across);
                let q = vec2f(a - band * 0.45, (fract(along / (band * 0.72)) - 0.5) * band * 0.72);
                let d = length(max(abs(q) - vec2f(band * 0.2, band * 0.14), vec2f(0.0))) - band * 0.06;
                if (d < 0.0) { e = vec3f(0.86, 0.84, 0.8); }
                if (a > band * 0.82 && a < band * 0.9 && fract(along / (band * 4.3)) < 0.28) {
                    if (hash(vec2u(u32(along / (band * 0.07)), 3u)) > 0.4) { e = vec3f(0.85, 0.55, 0.18); }
                }
            } else if (edge < unit * 0.012) { e = vec3f(0.035, 0.032, 0.03); }
        } else {
            let side = unit * 0.06;
            let foot = unit * 0.2;
            if (px.x < side || px.x > u.size.x - side || px.y < side || px.y > u.size.y - foot) { e = paper; }
            else {
                let near = min(min(px.x - side, u.size.x - side - px.x), min(px.y - side, u.size.y - foot - px.y));
                e *= 0.82 + 0.18 * smoothstep(0.0, unit * 0.012, near);
            }
        }
    }

    return e;
}
`;
