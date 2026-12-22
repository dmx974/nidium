/* The shaders. Distances are in points of the window, |v_at| goes from 0 to 1 over the page, down */

/* A quad placed in a box of the window: x, y, width, height */
export const PAGE_VERTEX = `#version 300 es
in vec2 a_corner;
uniform vec4 u_page;
uniform vec2 u_window;
out vec2 v_at;
void main() {
    v_at = a_corner;
    vec2 p = (u_page.xy + a_corner * u_page.zw) / u_window;
    gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;

/*
    A page: a picture in its frame, which melts in a blurred version of itself; or, without a picture, a
    globe of meridians that turns, in the color of the source.
*/
export const PAGE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
out vec4 color;
uniform vec4 u_page;
uniform vec4 u_frame;
uniform vec4 u_crop;
uniform vec4 u_motion;   /* drift 0..1, tilt x, tilt y, picture 0..1 */
uniform vec4 u_shade;    /* how far the picture melts (points), dark at the top, at the bottom, at the left */
uniform vec3 u_tint;
uniform sampler2D u_picture;
uniform sampler2D u_blur;

float noise(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

/* The small blurred picture, smooth however large it's shown (a cubic filter in four reads) */
vec3 blurred(vec2 uv) {
    vec2 p = uv * 64.0 - 0.5, f = fract(p);
    p -= f;
    vec2 a = f * f * f / 6.0, d = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
    vec2 b = (3.0 * f * f * f - 6.0 * f * f + 4.0) / 6.0;
    vec2 low = d + b, high = 1.0 - low;
    vec2 u0 = (p - 0.5 + b / low) / 64.0, u1 = (p + 1.5 + a / high) / 64.0;
    return low.y * (low.x * texture(u_blur, u0).rgb + high.x * texture(u_blur, vec2(u1.x, u0.y)).rgb)
        + high.y * (low.x * texture(u_blur, vec2(u0.x, u1.y)).rgb + high.x * texture(u_blur, u1).rgb);
}

vec3 globe(vec2 at) {
    vec2 size = u_page.zw, p = at * size;
    float radius = min(size.x, size.y) * (size.x > size.y ? 0.62 : 0.66);
    vec2 center = size.x > size.y ? vec2(size.x * 0.72, size.y * 0.5) : vec2(size.x * 0.62, size.y * 0.34);
    vec2 q = (p - center) / radius;
    float r = dot(q, q);
    vec3 deep = u_tint * 0.10 + vec3(0.012, 0.014, 0.022);
    vec3 base = mix(deep * 1.7, deep * 0.55, smoothstep(0.0, 1.0, at.y));
    base += u_tint * 0.26 * exp(-max(sqrt(r) - 1.0, 0.0) * 5.0) * step(1.0, r) * 0.55;
    if (r < 1.0) {
        float z = sqrt(1.0 - r);
        /* Leans, and turns */
        vec3 n = vec3(q.x, q.y * 0.92 - z * 0.39, z * 0.92 + q.y * 0.39);
        float turn = u_motion.x * 2.4 + u_motion.y * 9.0;
        float longitude = (atan(n.x, n.z) + turn) * 3.8197, latitude = asin(clamp(n.y, -1.0, 1.0)) * 5.7296;
        vec2 grid = vec2(longitude, latitude);
        vec2 near = abs(fract(grid - 0.5) - 0.5) / max(fwidth(vec2(atan(n.x, n.z) * 3.8197, latitude)), 1e-4);
        near.x = mix(near.x, 9.0, step(0.985, abs(n.y)));
        float lines = 1.0 - smoothstep(0.4, 1.5, min(near.x, near.y));
        float light = pow(max(dot(vec3(q, z), normalize(vec3(-0.55, -0.6, 0.62))), 0.0), 1.4);
        base = mix(base, u_tint * (0.10 + 0.34 * light), 0.85);
        base += (u_tint * 0.6 + 0.25) * lines * (0.10 + 0.55 * light) * smoothstep(0.0, 0.30, z);
        base += (u_tint * 0.6 + 0.4) * pow(1.0 - z, 5.0) * 0.32;
    }
    return base;
}

void main() {
    vec3 back = globe(v_at);
    vec2 p = v_at * u_page.zw;

    if (u_motion.w > 0.0) {
        vec2 q = (p - u_frame.xy) / u_frame.zw;
        vec3 soft = blurred(vec2(0.12) + v_at * 0.76);
        vec3 fill = mix(vec3(dot(soft, vec3(0.3, 0.6, 0.1))), soft, 1.25) * mix(0.62, 0.30, v_at.y);

        /* What is bright, and what is near the middle, passes for closer: it moves more */
        vec2 uv = u_crop.xy + clamp(q, 0.0, 1.0) * u_crop.zw;
        float depth = dot(blurred(uv), vec3(0.33)) * 0.7 + 0.45 - distance(q, vec2(0.5)) * 0.5;
        vec3 sharp = texture(u_picture, clamp(uv + u_motion.yz * depth, 0.002, 0.998)).rgb;

        vec2 edge = min(p - u_frame.xy, u_frame.xy + u_frame.zw - p);
        float inside = smoothstep(-0.5, 0.5, edge.x) * smoothstep(-0.5, 0.5, edge.y);
        float melt = u_shade.x > 0.0 ? smoothstep(0.0, u_shade.x, u_frame.y + u_frame.w - p.y) : 1.0;
        back = mix(back, mix(fill, sharp, inside * melt), u_motion.w);
    }

    float under = 1.0 - v_at.y;
    back *= 1.0 - u_shade.y * (1.0 - smoothstep(0.0, 0.20, v_at.y));
    back *= 1.0 - u_shade.z * (1.0 - smoothstep(0.02, 0.56, under));
    back *= 1.0 - u_shade.w * (1.0 - smoothstep(0.05, 0.72, v_at.x));
    back += (noise(p * 1.7) - 0.5) * 0.022;
    color = vec4(back, 1.0);
}`;

/* The whole of a target */
export const FULL_VERTEX = `#version 300 es
in vec2 a_corner;
out vec2 v_at;
void main() {
    v_at = a_corner;
    gl_Position = vec4(a_corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/* A picture made very small: a wide blur, from a small level of its mipmaps */
export const BLUR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
out vec4 color;
uniform sampler2D u_picture;
uniform vec4 u_part;
void main() {
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int y = -3; y <= 3; y++) {
        for (int x = -3; x <= 3; x++) {
            float weight = exp(-float(x * x + y * y) / 6.0);
            vec2 at = clamp(v_at + vec2(x, y) * 0.035, 0.0, 1.0);
            sum += textureLod(u_picture, u_part.xy + at * u_part.zw, 5.0).rgb * weight;
            total += weight;
        }
    }
    color = vec4(sum / total, 1.0);
}`;

export const COPY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
out vec4 color;
uniform sampler2D u_picture;
void main() {
    color = vec4(texture(u_picture, v_at).rgb, 1.0);
}`;

/* {{{ Hearts: each instance has where it starts, when, its size, its color and a number of its own */
export const HEART_VERTEX = `#version 300 es
in vec2 a_corner;
layout(location = 1) in vec4 a_start;    /* x, y, time, size */
layout(location = 2) in vec4 a_kind;     /* angle, speed, hue, how long it lasts */
uniform vec2 u_window;
uniform float u_time;
out vec2 v_at;
out vec2 v_life;
void main() {
    float age = (u_time - a_start.z) / a_kind.w;
    v_life = vec2(age, a_kind.z);
    v_at = a_corner * 2.4 - 1.2;
    if (age < 0.0 || age > 1.0) {
        gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
        return;
    }
    float seconds = age * a_kind.w, slow = 1.0 - exp(-seconds * 4.0);
    float grown = a_kind.y == 0.0
        /* The large one of the tap: springs, then goes up */
        ? 1.0 - exp(-seconds * 9.0) * cos(seconds * 17.0) + smoothstep(0.7, 1.0, age) * 0.5
        : smoothstep(0.0, 0.12, age) * (1.0 - age * 0.35);
    vec2 center = a_start.xy + vec2(sin(a_kind.x), -cos(a_kind.x)) * a_kind.y * slow;
    center.y += a_kind.y == 0.0 ? -60.0 * smoothstep(0.6, 1.0, age) : 220.0 * seconds * seconds;
    center.x += sin(seconds * 5.0 + a_kind.z * 9.0) * 7.0 * step(0.1, a_kind.y);
    float turn = a_kind.y == 0.0 ? a_kind.x : sin(a_kind.x * 3.0 + seconds * 4.0) * 0.5;
    vec2 p = v_at * a_start.w * grown;
    p = vec2(p.x * cos(turn) - p.y * sin(turn), p.x * sin(turn) + p.y * cos(turn));
    vec2 at = (center + p) / u_window;
    gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
}`;

export const HEART_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
in vec2 v_life;
out vec4 color;
float square(vec2 v) { return dot(v, v); }
/* The distance to a heart (Inigo Quilez, MIT) */
float heart(vec2 p) {
    p.x = abs(p.x);
    if (p.y + p.x > 1.0) return sqrt(square(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    return sqrt(min(square(p - vec2(0.0, 1.0)), square(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
void main() {
    vec2 p = vec2(v_at.x, -v_at.y) * 0.62 + vec2(0.0, 0.52);
    float d = heart(p), soft = fwidth(d);
    float inside = 1.0 - smoothstep(-soft, soft, d);
    float glow = exp(-max(d, 0.0) * 9.0) * 0.35;
    float fade = 1.0 - smoothstep(0.72, 1.0, v_life.x);
    vec3 red = mix(vec3(1.0, 0.16, 0.30), vec3(1.0, 0.62, 0.22), v_life.y);
    vec3 body = red * (0.78 + 0.5 * p.y) + vec3(0.55) * smoothstep(0.24, 0.0, distance(p, vec2(-0.24, 0.80)));
    float alpha = (inside + glow * (1.0 - inside)) * fade;
    color = vec4(mix(red, body, inside) * alpha, alpha);
}`;
/* }}} */
