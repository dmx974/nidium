/* Local adjustments: the weight of each mask at a place. */
export const MASKS = `/* The weight of a local adjustment at a place: linear gradient, ellipse or painted */
fn maskWeight(i: u32, uv: vec2f, painted: vec4f) -> f32 {
    let g0 = u.masks[i * 4u];
    let g1 = u.masks[i * 4u + 1u];
    let flags = u.masks[i * 4u + 3u];
    let kind = i32(flags.x);
    let aspect = vec2f(u.misc2.x, 1.0);
    var w = 0.0;
    if (kind == 1) {
        let a = g0.xy * aspect;
        let d = g0.zw * aspect - a;
        w = 1.0 - smoothstep(0.0, 1.0, dot(uv * aspect - a, d) / max(dot(d, d), 0.000001));
    } else if (kind == 2) {
        let d = (uv - g0.xy) * aspect / max(g0.zw, vec2f(0.001));
        w = 1.0 - smoothstep(1.0 - g1.x, 1.0 + g1.x * 0.35, length(d));
    } else if (kind == 3) {
        w = painted[i];
    } else {
        return 0.0;
    }
    if (flags.y > 0.5) { w = 1.0 - w; }
    return w;
}

struct Local { adjust: vec4f, shown: f32 };

fn localAt(uv: vec2f, painted: vec4f) -> Local {
    var out: Local;
    for (var i = 0u; i < 4u; i++) {
        let w = maskWeight(i, uv, painted);
        out.adjust += u.masks[i * 4u + 2u] * w;
        if (u.misc2.w == f32(i)) { out.shown = w; }
    }
    return out;
}
`;
