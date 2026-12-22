/* Exposure and white balance in linear light, dehaze, highlights, shadows and clarity on the local luminance. */
export const LIGHT = `
/* Sharpening: an unsharp mask on the luminance of the neighbours */
fn sharpen(color: vec3f, p: vec2i) -> vec3f {
    if (u.detail.x <= 0.0) { return color; }
    let last = vec2i(textureDimensions(base)) - 1;
    let r = i32(u.detail.y);
    let around = textureLoad(base, clamp(p + vec2i(r, 0), vec2i(0), last), 0).rgb
               + textureLoad(base, clamp(p - vec2i(r, 0), vec2i(0), last), 0).rgb
               + textureLoad(base, clamp(p + vec2i(0, r), vec2i(0), last), 0).rgb
               + textureLoad(base, clamp(p - vec2i(0, r), vec2i(0), last), 0).rgb;
    let l = dot(color, LUMA);
    let soft = dot(around, LUMA) * 0.25;
    return color * clamp((l + u.detail.x * 2.2 * (l - soft) + 0.02) / (l + 0.02), 0.4, 2.2);
}

/* The airlight is taken from what surrounds: the less dark it is there, the more haze */
fn dehaze(color: vec3f, around: vec3f) -> vec3f {
    let amount = u.color.w;
    let air = 0.82;
    if (amount > 0.0) {
        let veil = clamp(min(around.r, min(around.g, around.b)) / air, 0.0, 1.0);
        let t = 1.0 - amount * (0.3 + 0.55 * veil);
        return max((color - air * (1.0 - t)) / max(t, 0.15), color * 0.04);
    }
    return mix(color, vec3f(air * 0.8), -amount * 0.45);
}

/* The linear part of the develop: what a camera would have done differently */
fn light(p: vec2i, uv: vec2f, local: Local) -> vec3f {
    var c = sharpen(textureLoad(base, p, 0).rgb, p);
    /* White balance, luminance kept */
    let temp = u.light2.z + local.adjust.w;
    var gains = vec3f(exp(0.45 * temp), exp(-0.3 * u.light2.w), exp(-0.45 * temp));
    gains /= dot(gains, LUMA);
    let ev = u.light.x + local.adjust.x;
    c *= gains * exp2(ev);
    let around = textureSampleLevel(wide, smp, uv, 0.0).rgb * gains * exp2(ev);
    if (u.color.w != 0.0) { c = dehaze(c, around); }

    /* Highlights and shadows work on the local luminance, so detail inside them is kept */
    let l = log2(dot(textureLoad(base, p, 0).rgb, LUMA) + 0.004);
    let ab = textureSampleLevel(guide, smp, uv, 0.0).xy;
    let tone = pow(clamp(exp2(ab.x * l + ab.y + ev), 0.0, 1.0), 1.0 / 2.2);
    if (u.light.z != 0.0 || u.light.w != 0.0) {
        let high = smoothstep(0.35, 0.95, tone);
        let low = 1.0 - smoothstep(0.05, 0.62, tone);
        c *= exp2(u.light.z * 1.5 * high + u.light.w * 1.7 * low);
    }
    /* Clarity: the difference to the neighbourhood, in the middle tones */
    if (u.color.z != 0.0) {
        let mid = dot(textureSampleLevel(wide, smp, uv, 0.0).rgb, LUMA);
        let detail = clamp(l - log2(mid + 0.004), -1.5, 1.5);
        let y = sqrt(clamp(dot(c, LUMA), 0.0, 1.0));
        c *= exp2(u.color.z * 0.65 * detail * (1.0 - abs(y - 0.5) * 1.4));
    }
    return c;
}
`;
