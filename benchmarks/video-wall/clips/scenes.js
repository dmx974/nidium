/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What the clips show: six places, each one five times with another light and another camera */

const COMMON = `#version 300 es
precision highp float;
uniform float time, seed;
uniform vec2 size;
out vec4 color;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s; }
vec3 hue(float h) { return 0.5 + 0.5 * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67))); }
mat2 turn(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
`;

const SCENES = [
    /* The sea at the end of the day */
    `vec3 scene(vec2 p) {
        float sun = 0.12 + 0.05 * sin(seed);
        vec3 sky = mix(vec3(1.0, 0.55, 0.25) + 0.2 * hue(seed * 0.17), vec3(0.10, 0.18, 0.42), smoothstep(0.0, 0.9, p.y));
        sky += vec3(1.0, 0.7, 0.4) * (0.02 / (0.004 + dot(p - vec2(0.2, sun), p - vec2(0.2, sun))) * 0.25);
        sky = mix(sky, vec3(1.0, 0.75, 0.65), 0.55 * smoothstep(0.45, 0.85, fbm(vec2(p.x * 2.0 + time * 0.05, p.y * 6.0) + seed)) * smoothstep(0.0, 0.2, p.y));
        if (p.y > 0.0) return sky;
        float far = 0.35 / (0.02 - p.y);
        vec2 at = vec2(p.x * far, far + time * 1.2);
        float wave = fbm(at * vec2(1.4, 2.2) + seed) + 0.5 * fbm(at * 5.0 - time);
        vec3 sea = mix(vec3(0.02, 0.10, 0.17), sky, 0.25 + 0.35 * wave);
        float path = exp(-abs(p.x - 0.2 + 0.12 * (wave - 0.7)) * (5.0 + 9.0 * -p.y));
        return sea + vec3(1.0, 0.72, 0.4) * path * smoothstep(0.62, 0.95, wave) * 1.7;
    }`,
    /* Mountains, one behind the other */
    `vec3 scene(vec2 p) {
        vec3 light = mix(vec3(0.98, 0.76, 0.62), hue(seed * 0.13), 0.35), sky = mix(light, vec3(0.30, 0.48, 0.75), clamp(p.y * 1.3 + 0.3, 0.0, 1.0));
        vec3 seen = sky;
        for (int i = 0; i < 7; i++) {
            float k = float(i) / 6.0;
            float x = p.x * (1.4 - 0.7 * k) + time * (0.03 + 0.14 * k * k) + seed * 7.0 + k * 13.0;
            float top = 0.30 - 0.62 * k + 0.45 * (fbm(vec2(x * (1.2 + k), k * 9.0)) - 0.45);
            vec3 rock = mix(sky * 0.92, vec3(0.04, 0.09, 0.11), 0.12 + 0.88 * k);
            rock += 0.10 * k * (fbm(vec2(x * 14.0, p.y * 20.0)) - 0.4);
            seen = mix(seen, rock, smoothstep(0.0, 0.006, top - p.y));
            seen = mix(seen, light, 0.35 * (1.0 - k) * smoothstep(0.25, 0.0, top - p.y) * step(p.y, top));
        }
        return seen;
    }`,
    /* A city at night, out of focus */
    `vec3 scene(vec2 p) {
        vec3 seen = mix(vec3(0.02, 0.03, 0.07), vec3(0.10, 0.05, 0.14), 0.5 - p.y);
        for (int layer = 0; layer < 4; layer++) {
            float k = float(layer);
            vec2 at = p * (2.2 + k * 1.3) + vec2(time * (0.10 + 0.07 * k) + seed * 3.0, k * 5.0);
            vec2 cell = floor(at), inside = fract(at) - 0.5;
            float who = hash(cell + k * 17.0 + seed);
            vec2 place = inside - 0.28 * vec2(hash(cell + 3.1) - 0.5, hash(cell + 7.7) - 0.5);
            float r = 0.16 + 0.16 * hash(cell + 9.2), d = length(place);
            float disc = smoothstep(r, r - 0.02, d) * (0.45 + 0.55 * smoothstep(r - 0.09, r, d));
            float blink = 0.65 + 0.35 * sin(time * (1.0 + 3.0 * who) + who * 40.0);
            seen += hue(who * 0.45 + seed * 0.1 + 0.02 * k) * disc * step(0.35, who) * blink * (0.55 - 0.08 * k);
        }
        return seen;
    }`,
    /* Balls of metal that melt into each other */
    `float field(vec3 p) {
        float d = 1e3;
        for (int i = 0; i < 5; i++) {
            float k = float(i) + seed;
            vec3 at = vec3(sin(time * 0.7 + k * 1.9), cos(time * 0.9 + k * 2.3) * 0.7, sin(time * 0.5 + k * 3.1)) * 1.05;
            float ball = length(p - at) - 0.62, h = clamp(0.5 + 0.5 * (d - ball) / 0.55, 0.0, 1.0);
            d = mix(d, ball, h) - 0.55 * h * (1.0 - h);
        }
        return d;
    }
    vec3 room(vec3 r) {
        vec3 c = mix(vec3(0.05, 0.06, 0.08), hue(seed * 0.21) * 0.8 + 0.2, smoothstep(-0.3, 1.0, r.y));
        return c + 1.6 * smoothstep(0.88, 0.94, dot(r, normalize(vec3(0.6, 0.7, 0.4)))) + 0.7 * smoothstep(0.93, 0.95, abs(r.x));
    }
    vec3 scene(vec2 p) {
        vec3 from = vec3(0, 0, 3.6), to = normalize(vec3(p, -1.45));
        float t = 1.0;
        for (int i = 0; i < 64; i++) { float d = field(from + to * t); if (d < 0.002 || t > 7.0) break; t += d * 0.8; }
        if (t > 7.0) return room(to) * 0.55;
        vec3 at = from + to * t; vec2 e = vec2(0.002, 0);
        vec3 n = normalize(vec3(field(at + e.xyy), field(at + e.yxy), field(at + e.yyx)) - field(at));
        float edge = pow(1.0 - max(0.0, dot(n, -to)), 4.0);
        return room(reflect(to, n)) * mix(hue(seed * 0.21 + 0.1) * 0.35 + 0.55, vec3(1), edge);
    }`,
    /* A tunnel of light */
    `vec3 scene(vec2 p) {
        p = turn(time * 0.15 + seed) * p;
        float a = atan(p.y, p.x), r = pow(pow(abs(p.x), 6.0) + pow(abs(p.y), 6.0), 1.0 / 6.0), z = 0.45 / r + time * 1.6;
        vec2 at = vec2(a * 3.8197, z * 2.0), cell = floor(at), inside = fract(at);
        float who = hash(vec2(mod(cell.x, 24.0), cell.y) + seed);
        float line = smoothstep(0.06, 0.0, min(min(inside.x, 1.0 - inside.x), min(inside.y, 1.0 - inside.y)));
        vec3 wall = hue(who * 0.3 + seed * 0.19) * (0.12 + 1.5 * step(0.78, who) * (0.6 + 0.4 * sin(time * 5.0 + who * 60.0)));
        wall += line * hue(seed * 0.19 + 0.3) * 0.5;
        return wall * smoothstep(0.02, 0.6, r) * 1.3 + hue(seed * 0.19 + 0.15) * 0.05 / (0.05 + r * r * 3.0);
    }`,
    /* Ink in water */
    `vec3 scene(vec2 p) {
        vec2 q = p * 1.6 + seed * 4.0;
        vec2 a = vec2(fbm(q + time * 0.12), fbm(q + vec2(5.2, 1.3) - time * 0.10));
        vec2 b = vec2(fbm(q + 3.0 * a + vec2(1.7, 9.2) + time * 0.18), fbm(q + 3.0 * a + vec2(8.3, 2.8)));
        float f = fbm(q + 3.2 * b);
        vec3 ink = mix(hue(seed * 0.23), vec3(0.97, 0.95, 0.90), smoothstep(0.25, 0.75, f));
        ink = mix(ink, hue(seed * 0.23 + 0.45) * 0.55, smoothstep(0.35, 0.85, length(b)) * 0.7);
        return ink * (0.55 + 0.75 * f);
    }`
];

const MAIN = `
void main() {
    vec2 p = (gl_FragCoord.xy * 2.0 - size) / size.y;
    vec3 seen = scene(p * 0.6);
    seen *= 1.0 - 0.18 * dot(p, p) * 0.35;
    seen = seen / (1.0 + 0.25 * seen) * 1.2;
    color = vec4(pow(clamp(seen, 0.0, 1.0), vec3(0.92)), 1.0);
}`;

export const sceneOf = (clip) => ({ source: COMMON + SCENES[clip % SCENES.length] + MAIN, seed: 1 + Math.floor(clip / SCENES.length) * 1.37 + (clip % SCENES.length) * 0.41 });
