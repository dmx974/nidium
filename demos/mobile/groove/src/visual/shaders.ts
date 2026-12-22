/*
    The hero: a horizon of light drawn by one fragment shader from the real signal. The spectrum and
    the wave of the master go to a small texture at each frame, the rest is uniforms.
*/
const BARS = 48;

    export const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";
    export const FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_time, u_kick, u_beat, u_play, u_ratio, u_free;
uniform vec3 u_a, u_b;
uniform sampler2D u_data;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float spec(float x) { return texture2D(u_data, vec2(x, 0.25)).r; }
float wave(float x) { return texture2D(u_data, vec2(x, 0.75)).r - 0.5; }

void main() {
    vec2 res = u_res / u_ratio;
    vec2 p = gl_FragCoord.xy / u_ratio;
    vec2 uv = p / res;
    /* The part of the picture nothing covers: the header lies over the top of the sky */
    float free = u_free;
    float horizon = 0.30 * free;
    float h = res.y * free;
    float y = uv.y - horizon;
    vec3 col = mix(vec3(0.012, 0.012, 0.03), vec3(0.04, 0.02, 0.09), smoothstep(0.8, -0.1, y));
    col += u_a * 0.16 * exp(-abs(y) * 9.0) * (0.7 + u_kick);

    /* Stars, still */
    vec2 cell = floor(p / 5.0);
    float star = step(0.992, hash(cell));
    col += star * smoothstep(1.5, 0.3, length(fract(p / 5.0) - 0.5) * 5.0) * 0.45 * smoothstep(0.05, 0.5, y);

    /* The sun: it swells with the kick, cut by slits toward the horizon */
    vec2 c = vec2(res.x * 0.5, res.y * horizon + h * 0.22);
    float radius = min(h * 0.27, res.x * 0.22) * (1.0 + 0.09 * u_kick);
    float d = length(p - c) - radius;
    float inside = smoothstep(1.2, -1.2, d);
    float slit = step(0.32 + 0.55 * clamp((c.y - p.y) / radius, 0.0, 1.0), fract((p.y - u_time * 4.0) / 8.0));
    float cut = p.y < c.y ? slit : 1.0;
    vec3 sun = mix(u_a, u_b, clamp((p.y - c.y + radius) / (2.0 * radius), 0.0, 1.0));
    col = mix(col, sun * 1.05, inside * cut * step(0.0, y));
    col += sun * exp(-max(d, 0.0) * 0.05) * (0.14 + 0.26 * u_kick) * (1.0 - inside);

    /* The spectrum: columns of light mirrored about the middle, standing on the horizon */
    float side = abs(uv.x - 0.5) * 2.0;
    float n = ${BARS / 2}.0;
    float k = floor(side * n);
    float f = fract(side * n);
    float level = spec(pow((k + 0.5) / n, 1.5) * 0.9 + 0.01);
    float top = (level * level * 0.5 + 0.004) * free;
    float body = smoothstep(0.08, 0.2, f) * smoothstep(0.92, 0.8, f);
    vec3 barColor = mix(u_b, u_a, clamp(side * 1.3, 0.0, 1.0));
    float yy = y;
    float mirror = 0.0;
    if (y < 0.0) {
        mirror = 1.0;
        yy = -y * 1.8 + sin(p.y * 0.55 + u_time * 2.2) * 0.006;
        yy += sin(p.x * 0.09 + p.y * 0.3 - u_time * 1.4) * 0.004;
    }
    float bar = body * smoothstep(top + 0.008, top - 0.004, yy) * step(0.0, yy);
    float cap = body * smoothstep(0.012, 0.0, abs(yy - top - 0.022 * free));
    float fade = mirror > 0.5 ? 0.36 * (1.0 + y * 2.6) : 1.0;
    col += barColor * (bar * (0.28 + 0.72 * clamp(yy / (top + 0.01), 0.0, 1.0)) + cap) * max(fade, 0.0) * step(0.01, level);
    col += barColor * exp(-max(yy - top, 0.0) * 26.0) * 0.08 * level * max(fade, 0.0);

    /* The floor: a grid that comes toward us at the tempo */
    if (y < 0.0) {
        float depth = 0.055 / (-y + 0.015);
        float gx = abs(fract((uv.x - 0.5) * depth * res.x / h * 1.7) - 0.5);
        float gz = abs(fract(depth * 0.9 + u_beat) - 0.5);
        float line = smoothstep(0.47, 0.5, gx) + smoothstep(0.44, 0.5, gz);
        col += u_b * line * 0.16 * smoothstep(0.0, -0.12, y) * (0.6 + u_kick);
    }
    col += mix(u_a, vec3(1.0), 0.6) * exp(-abs(y) * h * 0.55) * 0.8;

    /* The wave of the sound, one thin line of light */
    float w = wave(uv.x) * 0.42 * free;
    float dist = abs(uv.y - (0.70 * free + w * 0.7)) * res.y;
    float window_ = smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x);
    col += mix(vec3(1.0), u_a, 0.35) * (smoothstep(1.6, 0.2, dist) * 0.5 + exp(-dist * 0.3) * 0.08) * window_ * u_play;

    col *= 1.0 - 0.35 * pow(abs(uv.x - 0.5) * 2.0, 3.0);
    col *= smoothstep(0.0, 0.14, uv.y) * 0.75 + 0.25;
    col += (hash(p + fract(u_time)) - 0.5) / 128.0;
    gl_FragColor = vec4(col, 1.0);
}`;
