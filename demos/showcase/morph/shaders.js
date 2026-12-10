/*
 * The fragment shaders of Morph. Each one runs on a canvas that holds a snapshot of the window (the screen
 * that leaves, or the UI under the lens) in n_texture; the live screen is under it. A transition outputs
 * transparent pixels where the new screen shows through, so the new screen answers the mouse during the whole
 * transition (the canvas lets the mouse through).
 * n_TexCoord has its origin at the bottom left; u_res is the size of the canvas, u_t the progress (0 to 1),
 * u_rect the area of the stage (x, y, w, h from the top left, in pixels): outside it nothing is drawn.
 */
"use strict";

const SHADER_HEAD = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_t;
uniform vec2 u_res;
uniform vec4 u_rect;
uniform vec2 u_point;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
// Pixel position from the top left, and the snapshot at a position (in pixels, from the top left)
vec2 pix() { return vec2(n_TexCoord.x, 1.0 - n_TexCoord.y) * u_res; }
vec4 snap(vec2 p) { return texture2D(n_texture, vec2(p.x, u_res.y - p.y) / u_res); }
bool inRect(vec2 p) { return p.x >= u_rect.x && p.y >= u_rect.y && p.x < u_rect.x + u_rect.z && p.y < u_rect.y + u_rect.w; }
`;

const FX = {};

/* Burns away along a noise field, with a glowing edge */
FX.dissolve = SHADER_HEAD + `
void main(void) {
    vec2 p = pix();
    if (!inRect(p)) { gl_FragColor = vec4(0.0); return; }
    float n = fbm(p / 160.0) * 0.94 + hash(floor(p / 2.0)) * 0.06;
    float t = u_t * 1.15 - 0.075;
    float a = smoothstep(t - 0.01, t + 0.01, n);
    float edge = smoothstep(0.035, 0.0, abs(n - t)) * (1.0 - u_t * 0.7);
    vec4 c = snap(p);
    vec3 glow = mix(vec3(1.0, 0.35, 0.1), vec3(1.0, 0.85, 0.4), edge) * edge * 2.2;
    float alpha = max(a, edge);
    gl_FragColor = vec4(c.rgb * a + glow, alpha);
}`;

/* A ring of water from the clicked point: inside it the new screen, on it a refracting wave */
FX.ripple = SHADER_HEAD + `
void main(void) {
    vec2 p = pix();
    if (!inRect(p)) { gl_FragColor = vec4(0.0); return; }
    vec2 d = p - u_point;
    float r = length(d);
    vec2 dir = d / max(r, 1.0);
    float maxR = length(u_rect.zw) * 1.05;
    float R = u_t * maxR;
    float w = 90.0;
    float x = (r - R) / w;
    // The wave: a damped sine around the front
    float wave = exp(-x * x * 2.0) * sin(x * 9.0);
    vec2 q = p - dir * wave * 38.0 * (1.0 - u_t * 0.6);
    vec4 c = snap(q);
    float a = smoothstep(-0.6, 0.25, x);
    float spec = pow(max(0.0, wave), 3.0) * 0.9;
    gl_FragColor = vec4(c.rgb * a + vec3(0.75, 0.85, 1.0) * spec * a, a);
}`;

/* Glitch and pixel sorting: rows slide, bright pixels melt down their column, blocks drop out */
FX.glitch = SHADER_HEAD + `
void main(void) {
    vec2 p = pix();
    if (!inRect(p)) { gl_FragColor = vec4(0.0); return; }
    float t = u_t;
    float st = floor(t * 24.0);
    // Bands that slide sideways
    float band = floor(p.y / 18.0);
    float shift = (hash(vec2(band, st)) - 0.5) * 220.0 * t * t * step(0.55, hash(vec2(band * 1.7, st)));
    vec2 q = p + vec2(shift, 0.0);
    // Pixel sort: along its column, a pixel takes the brightest of the pixels above it
    float len = t * 260.0 * (0.3 + hash(vec2(floor(q.x / 2.0), 3.0)));
    vec4 best = snap(q);
    float lb = dot(best.rgb, vec3(0.3, 0.59, 0.11));
    for (int i = 1; i <= 12; i++) {
        vec4 s = snap(q - vec2(0.0, len * float(i) / 12.0));
        float l = dot(s.rgb, vec3(0.3, 0.59, 0.11));
        if (l > lb && l > 0.45) { best = s; lb = l; }
    }
    // Color channels apart
    float split = 10.0 * t;
    vec3 col = vec3(snap(q + vec2(split, 0.0)).r, best.g, snap(q - vec2(split, 0.0)).b);
    col = mix(col, best.rgb, 0.5);
    // Blocks drop out faster and faster
    vec2 block = floor(p / vec2(64.0, 24.0));
    float gone = step(hash(block + st * 0.13), t * 1.25 - 0.1);
    float scan = 0.9 + 0.1 * sin(p.y * 3.1416);
    float a = (1.0 - gone) * (1.0 - smoothstep(0.8, 1.0, t));
    gl_FragColor = vec4(col * scan * a, a);
}`;

/* The page rolls up on a cylinder from the bottom right corner; its back is paper, it casts a shadow */
FX.curl = SHADER_HEAD + `
void main(void) {
    vec2 p = pix();
    if (!inRect(p)) { gl_FragColor = vec4(0.0); return; }
    vec2 lp = p - u_rect.xy;
    vec2 size = u_rect.zw;
    vec2 dir = normalize(vec2(1.0, 0.55));          // toward the free corner (bottom right)
    float span = dot(size, dir);
    float r = 70.0 + 40.0 * u_t;
    float L = mix(span + r * 0.5, -r * 3.5, u_t);    // the line of the fold, along dir
    float d = dot(lp, dir) - L;
    vec4 col = vec4(0.0);
    if (d < 0.0) {
        col = snap(p);
        // The shadow of the roll on the flat page
        col.rgb *= 1.0 - 0.35 * smoothstep(-60.0, 0.0, d);
    } else if (d < r) {
        float th = asin(d / r);
        vec2 q1 = lp + dir * (r * (3.14159 - th) - d);   // the back of the page, on top
        vec2 q2 = lp + dir * (r * th - d);              // the front, under it
        bool in1 = q1.x >= 0.0 && q1.y >= 0.0 && q1.x < size.x && q1.y < size.y;
        bool in2 = q2.x >= 0.0 && q2.y >= 0.0 && q2.x < size.x && q2.y < size.y;
        float light = 0.55 + 0.45 * cos(th);
        if (in1) {
            vec3 paper = mix(vec3(0.93, 0.92, 0.95), snap(q1 + u_rect.xy).rgb, 0.12);
            col = vec4(paper * (0.7 + 0.3 * light), 1.0);
        } else if (in2) {
            col = vec4(snap(q2 + u_rect.xy).rgb * light, 1.0);
        } else {
            col = vec4(0.0, 0.0, 0.0, 0.35 * (1.0 - d / r));
        }
    } else {
        // The shadow of the roll on the new screen
        float s = 0.4 * (1.0 - smoothstep(r, r + 50.0, d));
        col = vec4(0.0, 0.0, 0.0, s);
    }
    gl_FragColor = col;
}`;

/* The lens: a small canvas under the pointer that reads what the window shows under it (n_backdrop, given
   by nidium just before the canvas is drawn), magnified, with a frosted, refracting rim. Live: what moves
   under it moves in it. n_TexCoord and n_Resolution are those of the canvas, in pixels of the device. */
FX.lens = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_zoom;
void main(void) {
    vec2 d = (n_TexCoord - 0.5) * n_Resolution;            // from the center, y up
    float R = min(n_Resolution.x, n_Resolution.y) * 0.5 - 2.0;
    float r = length(d);
    if (r > R + 1.5) { gl_FragColor = vec4(0.0); return; }
    vec2 px = 1.0 / n_BackdropRect.zw;
    vec2 center = n_BackdropCoord - d * px;
    float k = r / R;
    // A flat magnification, then a thin rim that bends the light back to the outside
    float rimK = smoothstep(0.78, 1.0, k);
    float m = mix(1.0 / u_zoom, 1.0, rimK * rimK);
    vec2 dir = d / max(r, 1.0);
    vec2 q = center + d * m * px;
    float ca = 0.5 + 3.0 * rimK;
    vec3 c;
    c.r = texture2D(n_backdrop, q + dir * ca * px).r;
    c.g = texture2D(n_backdrop, q).g;
    c.b = texture2D(n_backdrop, q - dir * ca * px).b;
    // The rim is frosted: a lower mipmap of the backdrop is a cheap blur
    vec3 frost = texture2D(n_backdrop, q, 3.0).rgb;
    c = mix(c, frost * 0.8 + vec3(0.14, 0.16, 0.22), rimK * 0.7);
    float hl = pow(max(0.0, 1.0 - length(d / R - vec2(-0.35, 0.45)) * 2.2), 3.0);
    c += vec3(hl) * 0.3;
    float a = 1.0 - smoothstep(R - 1.5, R + 1.5, r);
    gl_FragColor = vec4(c * a, a);
}`;
