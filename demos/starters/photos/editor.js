/* The edit: ONE fragment shader (used by the big canvas and by each preset thumbnail), and its mirror in JS for the histogram. */
"use strict";

const EDIT_SHADER = `
precision mediump float;
uniform float u_exposure, u_contrast, u_highlights, u_shadows, u_saturation, u_temperature, u_tint;
uniform float u_vignette, u_grain, u_sharpen, u_split, u_seed;
uniform float u_zoom, u_ox, u_oy, u_rot;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// The view (zoom around a point, rotation by quarter turns, fitted) maps what is shown to the pixels of the photo
vec2 viewUV(vec2 t) {
    vec2 p = (t - 0.5) * n_Resolution;
    vec2 o = (vec2(u_ox, u_oy) - 0.5) * n_Resolution;
    p = (p - o) / u_zoom + o;
    float a = u_rot, ca = cos(a), sa = sin(a);
    float fit = abs(sa) > 0.5 ? n_Resolution.y / n_Resolution.x : 1.0;
    p = vec2(ca * p.x + sa * p.y, -sa * p.x + ca * p.y) / fit;
    return p / n_Resolution + 0.5;
}

void main() {
    vec2 uv = viewUV(n_TexCoord);
    bool inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
    vec4 src = texture2D(n_texture, uv);
    vec3 c = src.rgb;
    if (!inside) {
        gl_FragColor = vec4(0.02, 0.02, 0.03, 1.0);
    } else if (n_TexCoord.x >= u_split) {
        // Sharpen: add the difference with the neighbours (an unsharp mask)
        vec2 px = 1.0 / n_Resolution;
        vec3 blur = (texture2D(n_texture, uv + vec2(px.x, 0.0)).rgb + texture2D(n_texture, uv - vec2(px.x, 0.0)).rgb
                   + texture2D(n_texture, uv + vec2(0.0, px.y)).rgb + texture2D(n_texture, uv - vec2(0.0, px.y)).rgb) * 0.25;
        c += (c - blur) * u_sharpen * 2.5;
        c *= pow(2.0, u_exposure);
        c.r *= 1.0 + u_temperature * 0.28 + u_tint * 0.08;
        c.b *= 1.0 - u_temperature * 0.28 + u_tint * 0.08;
        c.g *= 1.0 - u_tint * 0.18;
        float l = luma(c);
        c += u_shadows * 0.3 * (1.0 - smoothstep(0.0, 0.55, l));
        c *= 1.0 + u_highlights * 0.45 * smoothstep(0.45, 1.0, l);
        c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
        c = mix(vec3(luma(c)), c, 1.0 + u_saturation);
        vec2 d = (n_TexCoord - 0.5) * vec2(1.25, 1.0);
        c *= 1.0 - u_vignette * smoothstep(0.3, 0.8, length(d));
        c += (hash(gl_FragCoord.xy + u_seed) - 0.5) * u_grain * 0.2;
        c = clamp(c, 0.0, 1.0);
        gl_FragColor = vec4(c, src.a);
    } else {
        gl_FragColor = vec4(c, src.a);
    }
    if (u_split > 0.001) {
        // The divider and its handle
        c = gl_FragColor.rgb;
        vec2 q = (n_TexCoord - vec2(u_split, 0.5)) * n_Resolution;
        float line = 1.0 - smoothstep(0.8, 1.6, abs(q.x));
        float knob = 1.0 - smoothstep(13.0, 14.5, length(q));
        c = mix(c, vec3(1.0), max(line * 0.9, knob));
        c = mix(c, vec3(0.1), (1.0 - smoothstep(4.5, 5.5, length(q))) * knob);
        gl_FragColor = vec4(c, 1.0);
    }
}
`;

/* An object with the uniform setters of a canvas that has the edit shader */
function attachEdit(ctx) {
    const u = ctx.setShader(EDIT_SHADER);
    return {
        u,
        set(p, split, v) {
            v = v || { zoom: 1, ox: 0.5, oy: 0.5, rot: 0 };
            u.u_zoom = v.zoom; u.u_ox = v.ox; u.u_oy = v.oy; u.u_rot = v.rot * Math.PI / 180;
            for (const k in NEUTRAL) u["u_" + k] = p[k] === undefined ? NEUTRAL[k] : p[k];
            u.u_split = split || 0;
        }
    };
}

/* The same maths on a pixel (without the sharpen, the vignette and the grain), for the histogram */
function editPixel(r, g, b, p) {
    const lum = (x, y, z) => 0.2126 * x + 0.7152 * y + 0.0722 * z;
    const sm = (a, b2, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b2 - a))); return t * t * (3 - 2 * t); };
    const e = Math.pow(2, p.exposure);
    r *= e; g *= e; b *= e;
    r *= 1 + p.temperature * 0.28 + p.tint * 0.08;
    b *= 1 - p.temperature * 0.28 + p.tint * 0.08;
    g *= 1 - p.tint * 0.18;
    const l = lum(r, g, b);
    const sh = p.shadows * 0.3 * (1 - sm(0, 0.55, l)), hi = 1 + p.highlights * 0.45 * sm(0.45, 1, l);
    r = (r + sh) * hi; g = (g + sh) * hi; b = (b + sh) * hi;
    const k = 1 + p.contrast;
    r = (r - 0.5) * k + 0.5; g = (g - 0.5) * k + 0.5; b = (b - 0.5) * k + 0.5;
    const y = lum(r, g, b), s = 1 + p.saturation;
    r = y + (r - y) * s; g = y + (g - y) * s; b = y + (b - y) * s;
    return [r, g, b];
}
