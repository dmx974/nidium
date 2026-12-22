/*
 * Neon Bay: the shaders of the scene (GLSL ES 1.00, run by WebGL 2 and 1). The lighting is LIGHT_GLSL (pbr.js);
 * every surface is lit in linear light and fogged. With HDR defined (WebGL 2), finish() only exposes it and the
 * composite tone maps; otherwise it's tone mapped where it is drawn (alpha keeps the light over white).
 */
"use strict";

const SHADERS = {};
const HEAD = "precision highp float;\n" + LIGHT_GLSL;

/* ---------------------------------------------------------------------------------------------------- Sky */
SHADERS.skyVS = `
attribute vec2 a_pos;
uniform mat4 u_invViewProj;
varying vec3 v_dir;
void main() {
    vec4 far = u_invViewProj * vec4(a_pos, 1.0, 1.0);
    vec4 near = u_invViewProj * vec4(a_pos, -1.0, 1.0);
    v_dir = far.xyz / far.w - near.xyz / near.w;
    gl_Position = vec4(a_pos, 0.9999, 1.0);
}`;
SHADERS.skyFS = HEAD + `
varying vec3 v_dir;
uniform float u_mirrored;
void main() {
    vec3 rd = normalize(v_dir);
    if (u_mirrored > 0.5) rd.y = -rd.y;
    vec3 c = envBackground(vec3(rd.x, max(rd.y, -0.02), rd.z));
    // The sun and the sky around it compressed (a soft knee from 0.35 to at most 1.3), so that a low sun leaves a
    // colored glow instead of a white half of the sky; the disk itself stays white
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    if (l > 0.35) c *= (0.35 + 0.95 * (1.0 - exp(-(l - 0.35) / 0.95))) / l;
    c += envSource(rd) * smoothstep(0.9997, 0.9999, dot(rd, u_sunDir)) * 0.02;
    // Haze on the horizon, the color of the fog; the glow of the city on the clouds at night
    c = mix(c, u_fogColor, (1.0 - smoothstep(0.0, 0.12, rd.y)) * clamp(u_fogDensity * 300.0, 0.0, 0.9));
    c += vec3(0.05, 0.03, 0.035) * u_night * (0.3 + u_rain) * (1.0 - smoothstep(-0.05, 0.5, rd.y));
    gl_FragColor = finish(c);
}`;

/* ------------------------------------------------------------------------------- City (buildings, palms) */
SHADERS.meshVS = `
attribute vec3 a_pos;
attribute vec3 a_normal;
attribute vec3 a_color;
attribute float a_style;
uniform mat4 u_viewProj;
uniform mat4 u_model;
varying vec3 v_world;
varying vec3 v_normal;
varying vec3 v_color;
varying float v_style;
void main() {
    vec4 w = u_model * vec4(a_pos, 1.0);
    v_world = w.xyz;
    v_normal = mat3(u_model) * a_normal;
    v_color = a_style < -0.5 ? a_color : pow(a_color, vec3(2.2));
    v_style = a_style;
    gl_Position = u_viewProj * w;
}`;
// The pieces of details.js: a unit mesh placed on a wall by each instance
SHADERS.detailVS = `
attribute vec3 a_pos;
attribute vec3 a_normal;
attribute vec3 i_origin;
attribute vec2 i_axis;
attribute vec3 i_size;
attribute vec3 i_color;
attribute float i_style;
uniform mat4 u_viewProj;
varying vec3 v_world;
varying vec3 v_normal;
varying vec3 v_color;
varying float v_style;
void main() {
    vec3 R = vec3(i_axis.x, 0.0, i_axis.y), N = vec3(-i_axis.y, 0.0, i_axis.x);
    vec3 w = i_origin + R * (a_pos.x * i_size.x) + vec3(0.0, a_pos.y * i_size.y, 0.0) + N * (a_pos.z * i_size.z);
    v_world = w;
    // The normal of a scaled mesh: divided by the scale
    vec3 n = a_normal / i_size;
    v_normal = normalize(R * n.x + vec3(0.0, n.y, 0.0) + N * n.z);
    v_color = pow(i_color, vec3(2.2));
    v_style = i_style;
    gl_Position = u_viewProj * vec4(w, 1.0);
}`;
SHADERS.detailShadowVS = `
attribute vec3 a_pos;
attribute vec3 i_origin;
attribute vec2 i_axis;
attribute vec3 i_size;
uniform mat4 u_viewProj;
varying float v_depth;
void main() {
    vec3 R = vec3(i_axis.x, 0.0, i_axis.y), N = vec3(-i_axis.y, 0.0, i_axis.x);
    vec3 w = i_origin + R * (a_pos.x * i_size.x) + vec3(0.0, a_pos.y * i_size.y, 0.0) + N * (a_pos.z * i_size.z);
    vec4 p = u_viewProj * vec4(w, 1.0);
    v_depth = p.z / p.w * 0.5 + 0.5;
    gl_Position = p;
}`;
SHADERS.meshFS = HEAD + `
varying vec3 v_world;
varying vec3 v_normal;
varying vec3 v_color;
varying float v_style;
uniform sampler2D u_wallD;
uniform sampler2D u_wallN;
uniform sampler2D u_wallARM;
void main() {
    if (v_style < -0.5) {
        // Emissive: neon tubes, lamps. Much brighter at night. Under -1.5, a tired sign that flickers now and then
        float on = 1.0;
        if (v_style < -9.5) {
            // A lamp of a traffic signal: Signals.state() of world.js
            float code = floor(-v_style - 10.0 + 0.5), ew = step(2.5, code), lamp = code - 3.0 * ew;
            vec2 node = floor(vec2(v_world.x, -v_world.z) / 80.0 + 0.5);
            float p = mod(u_time + mod(node.x * 7.0 + node.y * 13.0, 26.0), 26.0);
            float state = ew > 0.5 ? (p >= 0.5 && p < 10.5 ? 2.0 : (p >= 10.5 && p < 12.5 ? 1.0 : 0.0))
                                   : (p >= 13.5 && p < 23.5 ? 2.0 : (p >= 23.5 && p < 25.5 ? 1.0 : 0.0));
            on = abs(state - lamp) < 0.5 ? 1.0 : 0.006;
        } else if (v_style < -1.5) {
            float seed = fract(-v_style);
            float burst = step(0.7, hash2(vec2(floor(u_time * 0.8 + seed * 13.0), seed * 7.0)));
            on = 1.0 - burst * step(hash2(vec2(floor(u_time * 15.0), seed * 91.0)), 0.55) * 0.92;
        }
        // Not so bright that the tone mapping makes them white: the color stays, the bloom gets a share of it
        vec4 o = finish(fogged(v_color * (0.45 + 0.85 * u_night) * on, v_world));
        o.a = max(o.a, 0.1 * u_night * on * (1.0 - smoothstep(60.0, 400.0, length(v_world - u_eye))));
        gl_FragColor = o;
        return;
    }
    vec3 n = normalize(v_normal);
    vec3 V = normalize(u_eye - v_world);
    if (dot(n, V) < 0.0) n = -n;     // both faces of the fronds
    vec3 ng = n;
    Surface s;
    s.p = v_world; s.v = V; s.n = n; s.albedo = v_color; s.metal = 0.0; s.rough = 0.8; s.ao = 1.0;
    vec3 emit = vec3(0.0);
    if (v_style > 0.05 && v_style < 0.2) {
        // Metal (the mullions of details.js): dark, a bit glossy, more when wet
        s.metal = 0.8; s.rough = mix(0.38, 0.18, u_rain); s.albedo = v_color * 2.5;
    }
    if (v_style > 0.2) {
        // A wall: concrete texture in world space, tinted by the paint of the building. Over 0.5, it has windows
        float seed = floor(fract(v_style) * 64.0 + 0.5) / 64.0;
        vec2 t = abs(n.y) < 0.5 ? vec2(-n.z, n.x) : vec2(1.0, 0.0);
        float u = abs(n.y) < 0.5 ? dot(v_world.xz, t) : v_world.x;
        vec2 uv = abs(n.y) < 0.5 ? vec2(u, v_world.y) / 3.0 : v_world.xz / 3.0;
        vec3 tex = pow(texture2D(u_wallD, uv).rgb, vec3(2.2));
        vec3 arm = texture2D(u_wallARM, uv).rgb;
        vec3 tn = texture2D(u_wallN, uv).xyz * 2.0 - 1.0;
        vec3 tx = abs(n.y) < 0.5 ? vec3(t.x, 0.0, t.y) : vec3(1.0, 0.0, 0.0);
        vec3 ty = abs(n.y) < 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
        s.n = normalize(n * tn.z + tx * tn.x * 0.8 + ty * tn.y * 0.8);
        s.albedo = v_color * tex * 2.2;
        s.rough = mix(arm.g, 0.25, u_rain * 0.6);
        s.ao = arm.r;
        if (v_style > 0.5 && abs(n.y) < 0.5) {
            float colW = 2.6 + seed * 1.6, floorH = 3.6;
            vec2 cell = vec2(u / colW, (v_world.y - 0.4) / floorH);
            vec2 id = floor(cell), f = fract(cell);
            float win = step(0.14, f.x) * step(f.x, 0.86) * step(0.22, f.y) * step(f.y, 0.86) * step(1.0, id.y);
            float shop = step(v_world.y, 3.3) * step(0.4, v_world.y) * step(0.06, fract(u / 7.0));
            // Frames: a darker band around each window, the recess shadowed
            float frame = (step(0.1, f.x) * step(f.x, 0.9) * step(0.18, f.y) * step(f.y, 0.9) * step(1.0, id.y)) - win;
            s.albedo *= 1.0 - 0.55 * frame;
            float shopRnd = hash2(vec2(floor(u / 7.0), seed * 17.0));
            if (shop > 0.0 && shopRnd < 0.3) {
                // A closed shop (the same ones stay dark at night): a rolling shutter of ribbed metal, grey or
                // painted, dirtier at the bottom, its box at the top
                float rib = fract(v_world.y / 0.12), sx = fract(u / 7.0) * 7.0;
                vec3 paint = shopRnd < 0.12 ? mix(vec3(0.2, 0.32, 0.3), vec3(0.45, 0.16, 0.12), step(0.06, shopRnd)) : vec3(0.42, 0.43, 0.45);
                s.n = normalize(ng + vec3(0.0, (rib - 0.5) * 0.8, 0.0));
                s.albedo = pow(paint, vec3(2.2)) * (0.7 + 0.3 * smoothstep(0.0, 0.25, rib)) * mix(0.55, 1.0, smoothstep(0.4, 1.4, v_world.y));
                if (v_world.y > 2.95) { s.albedo = pow(vec3(0.25), vec3(2.2)); s.n = ng; }
                s.metal = 0.55; s.rough = mix(0.5, 0.22, u_rain); s.ao = 1.0;
                // A painted tag on some
                float tag = step(0.2, shopRnd) * step(abs(v_world.y - 1.3 - 0.3 * sin(sx * 2.1 + shopRnd * 40.0)), 0.18) * step(abs(sx - 3.5), 2.2);
                s.albedo = mix(s.albedo, pow(0.5 + 0.5 * cos(6.2832 * (shopRnd * 3.0 + vec3(0.0, 0.33, 0.67))), vec3(2.2)) * 0.6, tag);
            } else if (max(win, shop) > 0.0) {
                // Glass, and the room behind it (interior mapping: the ray of the eye inside a box)
                s.n = normalize(ng + vec3(hash2(id) - 0.5, 0.0, hash2(id + 3.1) - 0.5) * 0.02);
                s.albedo = vec3(0.0); s.rough = 0.03; s.metal = 0.0; s.ao = 1.0;
                vec3 T3 = vec3(t.x, 0.0, t.y), N3 = ng;
                vec3 rd = -V;
                vec3 d = vec3(dot(rd, T3), rd.y, -dot(rd, N3));            // in the room: x along the wall, y up, z inward
                float W = shop > 0.0 ? 7.0 : colW, Hh = shop > 0.0 ? 2.9 : floorH, D = shop > 0.0 ? 6.0 : 4.5;
                vec3 o = shop > 0.0 ? vec3(fract(u / 7.0) * W, v_world.y - 0.4, 0.0) : vec3(f.x * W, f.y * Hh, 0.0);
                vec3 tt = vec3((d.x > 0.0 ? W - o.x : -o.x) / d.x, (d.y > 0.0 ? Hh - o.y : -o.y) / d.y, D / max(d.z, 1e-4));
                float th = min(min(tt.x, tt.y), tt.z);
                vec3 h = o + d * th;
                vec2 rid = shop > 0.0 ? vec2(floor(u / 7.0), -1.0) : id;
                float rs = hash2(rid + seed * 31.0);
                vec3 wallC = mix(vec3(0.55, 0.5, 0.45), mix(vec3(0.5, 0.35, 0.3), vec3(0.3, 0.4, 0.5), step(0.5, rs)), step(0.3, rs));
                vec3 roomC;
                if (th == tt.y) roomC = d.y > 0.0 ? vec3(0.8) : mix(vec3(0.25, 0.17, 0.1), vec3(0.3, 0.3, 0.32), step(0.5, fract(rs * 7.0)));
                else roomC = wallC * (th == tt.z ? 1.0 : 0.8);
                // Furniture: a dark band low on the back wall, a picture
                if (th == tt.z) {
                    roomC *= 1.0 - 0.6 * step(h.y, 0.9) * step(0.2, h.x / W) * step(h.x / W, 0.8);
                    roomC = mix(roomC, vec3(0.1, 0.2, 0.3), step(abs(h.x / W - 0.5), 0.12) * step(abs(h.y - 1.7), 0.35) * step(0.6, rs));
                }
                if (shop > 0.0 && th != tt.y) {
                    // A shop: shelves on the back and side walls, and the colors of what is on them; a counter
                    float along = th == tt.z ? h.x : h.z, band = fract(h.y * 0.9);
                    roomC = vec3(0.32, 0.3, 0.28) * (0.55 + 0.45 * smoothstep(0.1, 0.2, abs(band - 0.5)));
                    float ph = hash2(vec2(floor(along / 0.36), floor(h.y * 0.9)) + rid * 1.7 + (th == tt.z ? 0.0 : 9.1));
                    float item = step(0.6, band) * step(band, 0.94) * step(0.15, ph) * step(0.12, fract(along / 0.36)) * step(h.y, 2.4);
                    roomC = mix(roomC, mix(vec3(0.45), 0.5 + 0.5 * cos(6.2832 * (ph * 2.0 + vec3(0.0, 0.33, 0.67))), 0.5) * (0.5 + 0.4 * fract(ph * 13.0)), item);
                    if (th == tt.z) roomC = mix(roomC, vec3(0.12, 0.1, 0.09), step(h.y, 1.0) * step(abs(h.x / W - 0.5), 0.3));
                }
                if (shop > 0.0 && th == tt.y && d.y > 0.0) roomC = vec3(0.35);
                float lit = step(0.55 + 0.3 * (1.0 - u_night), hash2(id + seed * 97.0)) * smoothstep(0.15, 0.7, u_night + 0.12);
                float sh = hash2(vec2(floor(u / 7.0), seed * 17.0));
                if (shop > 0.0) lit = step(0.3, sh) * u_night;
                vec3 warm = mix(vec3(1.0, 0.72, 0.45), vec3(0.75, 0.85, 1.0), step(0.7, hash2(rid.yx + seed)));
                if (shop > 0.0) warm = mix(vec3(1.0, 0.8, 0.6), vec3(0.7, 0.9, 1.0), step(0.55, sh));
                // A ceiling light in the middle of the room, and what the daylight gives through the window
                vec3 lp = vec3(W * 0.5, Hh - 0.1, D * 0.5);
                float fall = 1.0 / (1.0 + dot(h - lp, h - lp) * 0.25);
                // Some rooms only have the blue light of a screen
                float tv = step(0.85, hash2(rid + 5.1)) * (1.0 - shop) * smoothstep(0.3, 0.8, u_night) * (0.7 + 0.3 * sin(u_time * 7.0 + rs * 40.0));
                vec3 roomLight = warm * lit * (0.2 + 0.7 * fall) * (shop > 0.0 ? 1.2 : 0.6) + vec3(0.25, 0.4, 0.9) * tv * 0.3 + envDiffuse(N3) * 0.3 * (1.0 - 0.8 * smoothstep(0.0, D, h.z));
                // A curtain on some windows
                float curtain = step(0.75, hash2(rid * 3.7)) * step(f.x, 0.5) * (1.0 - shop);
                roomC = mix(roomC, warm * 0.7, curtain);
                emit += roomC * roomLight * (1.0 - 0.04 - 0.96 * pow(1.0 - max(dot(N3, V), 0.0), 5.0));
            }
            // A neon line over the shops
            float tube = step(3.35, v_world.y) * step(v_world.y, 3.5);
            vec3 neon = mix(vec3(1.0, 0.1, 0.7), vec3(0.1, 0.85, 1.0), step(0.5, fract(seed * 7.0)));
            emit += neon * tube * (0.5 + 6.0 * u_night) * step(0.3, fract(seed * 13.0));
        }
        // Darker and dirtier at the bottom
        s.ao *= mix(0.6, 1.0, smoothstep(0.0, 6.0, v_world.y));
    }
    if (u_rain > 0.01 && s.rough > 0.06) {
        // Wet: the water in the pores darkens what it covers, and runs down the walls in streaks that shine;
        // what faces the sky gets wetter
        float up = max(ng.y, 0.0);
        float wu = abs(ng.y) < 0.5 ? dot(v_world.xz, vec2(-ng.z, ng.x)) : v_world.x;
        float run = smoothstep(0.5, 0.85, noise2(vec2(wu * 2.5, v_world.y * 0.25 + u_time * 0.08))) * (1.0 - up);
        float w = u_rain * clamp(0.6 + 0.4 * up + 0.4 * run, 0.0, 1.0);
        s.albedo *= 1.0 - 0.5 * w;
        s.rough = mix(s.rough, 0.1, w * (0.45 + 0.55 * max(run, up)));
    }
    s.f0 = mix(vec3(0.04), s.albedo, s.metal);
    vec3 c = shade(s, sunShadow(v_world, ng)) + emit;
    gl_FragColor = finish(fogged(c, v_world));
}`;

/* ----------------------------------------------------------------------------------------- Ground and roads */
SHADERS.groundVS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
varying vec3 v_world;
void main() { v_world = a_pos; gl_Position = u_viewProj * vec4(a_pos, 1.0); }`;
SHADERS.groundFS = HEAD + `
varying vec3 v_world;
uniform vec4 u_cars[24];
uniform float u_carCount;
uniform sampler2D u_asphaltD;
uniform sampler2D u_asphaltN;
uniform sampler2D u_asphaltARM;
uniform sampler2D u_walkD;
uniform sampler2D u_walkARM;
uniform sampler2D u_sandD;
uniform sampler2D u_reflection;     // the scene mirrored by the ground plane
uniform vec2 u_res;
float carShadow(vec2 q) {
    float s = 0.0;
    for (int i = 0; i < 24; i++) {
        if (float(i) >= u_carCount) break;
        vec2 d = q - u_cars[i].xy, f = u_cars[i].zw;
        float along = dot(d, f), side = dot(d, vec2(f.y, -f.x));
        s = max(s, (1.0 - smoothstep(0.6, 1.4, abs(side))) * (1.0 - smoothstep(1.9, 2.9, abs(along))));
    }
    return s;
}
void main() {
    vec2 q = v_world.xz;
    float P = u_city.x, R = u_city.y, S = u_city.z, X = u_city.w;
    float gx = q.x - P * floor(q.x / P + 0.5), gz = q.y - P * floor(q.y / P + 0.5);
    float ax = abs(gx), az = abs(gz);
    bool inX = abs(q.x) <= X + R + S, inZ = q.y >= -u_rows - R - S && q.y <= R + S;
    bool roadV = ax < R && inZ && abs(q.x) <= X + R;
    bool roadH = az < R && inX && q.y >= -u_rows - R && q.y <= R;
    bool walkV = ax < R + S && inZ && abs(q.x) <= X + R + S;
    bool walkH = az < R + S && inX && q.y >= -u_rows - R - S && q.y <= R + S;
    if (abs(q.y) < R) roadH = true;
    if (abs(q.y) < R + S) walkH = true;

    Surface s;
    s.p = v_world; s.v = normalize(u_eye - v_world); s.n = vec3(0.0, 1.0, 0.0); s.metal = 0.0; s.ao = 1.0;
    float wetness = u_rain;
    vec2 uv = q / 4.0;
    vec3 tn = vec3(0.0, 0.0, 1.0);
    float isRoad = 0.0;
    if (roadV || roadH) {
        isRoad = 1.0;
        vec3 arm = texture2D(u_asphaltARM, uv).rgb;
        s.albedo = pow(texture2D(u_asphaltD, uv).rgb, vec3(2.2)) * 0.8;
        s.rough = arm.g; s.ao = arm.r;
        tn = texture2D(u_asphaltN, uv).xyz * 2.0 - 1.0;
        bool cross = roadV && roadH;
        if (!cross) {
            float d = roadV ? gx : gz, along = roadV ? q.y : q.x, adist = roadV ? az : ax;
            float yellow = step(0.08, abs(d)) * step(abs(d), 0.22);
            float dash = step(abs(abs(d) - 3.5), 0.1) * step(0.5, fract(along / 6.0));
            float zebra = step(R + 1.0, adist) * step(adist, R + 5.0) * step(0.5, fract(d / 1.2)) * step(abs(d), R - 0.4);
            if (adist < R + 0.5) { yellow = 0.0; dash = 0.0; }
            float line = max(max(yellow, dash), zebra) * (0.6 + 0.4 * texture2D(u_asphaltARM, uv * 3.0).r);
            vec3 lineCol = yellow > 0.5 ? vec3(0.85, 0.55, 0.06) : vec3(0.8);
            s.albedo = mix(s.albedo, lineCol, line);
            s.rough = mix(s.rough, 0.5, line);
            tn = mix(tn, vec3(0.0, 0.0, 1.0), line);
        }
    } else if (walkV || walkH) {
        vec3 arm = texture2D(u_walkARM, uv).rgb;
        s.albedo = pow(texture2D(u_walkD, uv).rgb, vec3(2.2)) * 0.9;
        s.rough = arm.g; s.ao = arm.r;
        // Curb: a darker band along the road
        float edge = roadV || walkV ? ax : az;
        s.albedo *= 1.0 - 0.4 * smoothstep(R + 0.35, R + 0.05, edge);
        wetness *= 0.8;
    } else if (q.y > 9.0) {
        float wetSand = smoothstep(30.0, 41.0, q.y);
        s.albedo = pow(texture2D(u_sandD, uv * 0.5).rgb, vec3(2.2)) * mix(1.0, 0.45, wetSand);
        s.rough = mix(0.9, 0.35, wetSand);
        wetness = max(wetness * 0.5, wetSand * 0.6);
    } else {
        vec2 b = floor(q / P + 0.5);
        float park = step(hash2(b), 0.35);
        s.albedo = mix(pow(texture2D(u_walkD, uv).rgb, vec3(2.2)) * 0.8, vec3(0.03, 0.08, 0.02) * (0.7 + 0.6 * noise2(q * 0.5)), park);
        s.rough = 0.9;
    }
    // Rain: darker, smoother, puddles in the hollows of the road
    float puddle = smoothstep(0.55, 0.7, noise2(q * 0.18) * 0.7 + noise2(q * 0.9) * 0.3) * isRoad;
    float wet = clamp(wetness * (0.7 + 0.6 * puddle), 0.0, 1.0);
    s.albedo *= 1.0 - 0.5 * wet;
    s.rough = mix(s.rough, mix(0.22, 0.03, puddle), wet);
    tn.xy *= 1.0 - wet * (0.5 + 0.5 * puddle);
    // Rain drops on the water: ripples where the splashes of rain.js are (rippleDrop()), a ring that grows and a
    // second one behind it, stronger on the puddles
    if (u_rain > 0.01) {
        for (int k = 0; k < 2; k++) {
            vec2 cell = floor(q * 3.0 + float(k) * 17.3), at;
            float ph = rippleDrop(cell, float(k), at);
            vec2 f = (q - at) * 3.0;
            float r = length(f), front = ph * 0.32;
            float wave = smoothstep(0.035, 0.0, abs(r - front)) - 0.5 * smoothstep(0.03, 0.0, abs(r - front + 0.07)) * step(0.07, front);
            float ring = wave * (1.0 - ph) * (1.0 - ph) * u_rain * (0.3 + 0.7 * puddle);
            tn.xy += (f / max(r, 1e-3)) * ring * 0.7;
        }
    }
    s.n = normalize(vec3(tn.x, tn.z, tn.y));
    s.f0 = vec3(0.04);
    vec3 c = shade(s, sunShadow(v_world, vec3(0.0, 1.0, 0.0)));
    // The mirrored scene: sharp on the puddles; on wet asphalt the lights stretch toward the eye in streaks
    // (the roughness spreads a reflection more across the view than along it): a few taps along the screen's y
    vec2 suv = gl_FragCoord.xy / u_res + s.n.xz * 0.06;
    float nv = max(dot(vec3(0.0, 1.0, 0.0), s.v), 0.0);
    float fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    float blur = s.rough * 4.0;
    float spread = s.rough * 0.09 * wet;
    vec4 refl = texture2D(u_reflection, suv, blur) * 0.3;
    refl += (texture2D(u_reflection, suv + vec2(0.0, spread * 0.33), blur) + texture2D(u_reflection, suv - vec2(0.0, spread * 0.33), blur)) * 0.22;
    refl += (texture2D(u_reflection, suv + vec2(0.0, spread), blur) + texture2D(u_reflection, suv - vec2(0.0, spread), blur)) * 0.13;
#ifdef HDR
    vec3 rl = refl.rgb / max(u_exposure, 0.1);
#else
    // The reflection holds tone mapped colors: back to linear, roughly
    vec3 rl = pow(refl.rgb, vec3(2.2)) / max(u_exposure, 0.1) * (1.0 + refl.a * 8.0);
#endif
    float k = fres * (1.0 - smoothstep(0.05, 0.6, s.rough)) * (0.3 + 0.7 * wet) * 1.2;
    c = mix(c, rl, clamp(k, 0.0, 1.0));
    c *= 1.0 - 0.8 * carShadow(q);
    gl_FragColor = finish(fogged(c, v_world));
}`;

/* ---------------------------------------------------------------------------------------------------- Sea */
SHADERS.seaVS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
uniform float u_level;
varying vec3 v_world;
void main() { v_world = vec3(a_pos.x, u_level, a_pos.z); gl_Position = u_viewProj * vec4(v_world, 1.0); }`;
SHADERS.seaFS = HEAD + `
varying vec3 v_world;
uniform vec3 u_beach;
void main() {
    vec2 q = v_world.xz;
    vec3 d = v_world - u_eye;
    float dist = length(d);
    vec3 V = d / dist;
    vec2 g = vec2(0.0);
    float t = u_time;
    g += vec2(0.3, 0.95) * 0.12 * cos(dot(vec2(0.3, 0.95), q) * 0.35 + t * 1.1);
    g += vec2(-0.6, 0.8) * 0.08 * cos(dot(vec2(-0.6, 0.8), q) * 0.6 + t * 1.5);
    g += vec2(0.9, 0.4) * 0.05 * cos(dot(vec2(0.9, 0.4), q) * 1.3 + t * 2.1);
    g += vec2(-0.2, 1.0) * 0.04 * cos(dot(vec2(-0.2, 1.0), q) * 2.7 + t * 2.9);
    g += vec2(0.7, -0.7) * 0.03 * cos(dot(vec2(0.7, -0.7), q) * 5.1 + t * 3.7);
    g += (vec2(noise2(q * 1.3 + t * 0.6), noise2(q.yx * 1.3 - t * 0.5)) - 0.5) * 0.12;
    g *= exp(-dist * 0.002);
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    Surface s;
    s.p = v_world; s.n = n; s.v = -V; s.albedo = vec3(0.0); s.metal = 0.0; s.rough = 0.06; s.f0 = vec3(0.02); s.ao = 1.0;
    vec3 c = shade(s, 1.0);
    // Body color: deep blue green, lighter in the shallows
    float ground = -(q.y - u_beach.x) * u_beach.y;
    float depth = u_beach.z - ground;
    float nv = max(dot(n, -V), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 body = mix(vec3(0.02, 0.09, 0.08), vec3(0.003, 0.02, 0.03), smoothstep(0.0, 2.0, depth)) * envDiffuse(vec3(0.0, 1.0, 0.0));
    c += body * (1.0 - fres);
    float roll = sin(q.y * 0.9 - t * 1.4 + noise2(q * 0.3) * 4.0);
    float foam = smoothstep(0.55, 0.0, depth) * smoothstep(0.3, 1.0, roll) * (0.5 + 0.5 * noise2(q * 3.0 + t));
    foam = max(foam, smoothstep(0.12, 0.0, depth) * 0.8);
    c = mix(c, envDiffuse(vec3(0.0, 1.0, 0.0)) * 0.8 + u_sunCol * max(u_sunDir.y, 0.0) * 0.25, foam * 0.8);
    vec4 o = finish(fogged(c, v_world));
    gl_FragColor = vec4(o.rgb, smoothstep(0.0, 0.25, depth));
}`;

/* ----------------------------------------------------------------------------------- Shadow map (sun view) */
SHADERS.shadowVS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
uniform mat4 u_model;
varying float v_depth;
void main() { vec4 p = u_viewProj * u_model * vec4(a_pos, 1.0); v_depth = p.z / p.w * 0.5 + 0.5; gl_Position = p; }`;
SHADERS.shadowFS = `
precision highp float;
varying float v_depth;
void main() {
    vec4 e = fract(vec4(1.0, 255.0, 65025.0, 16581375.0) * v_depth);
    e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
    gl_FragColor = e;
}`;

/* --------------------------------------------------------------------------------------------------- Post */
SHADERS.quadVS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;
// What is brighter than white (in alpha), at a quarter of the size
// The tone map of the composite (HDR: the scene is in exposed linear light)
const TONEMAP = `
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toneMap(vec3 c) { return pow(aces(c), vec3(1.0 / 2.2)); }
`;
SHADERS.brightFS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_texel;
` + TONEMAP + `
void main() {
    vec3 c = vec3(0.0);
    const float N = float(BRIGHT_TAPS);
    for (int i = 0; i < BRIGHT_TAPS * BRIGHT_TAPS; i++) {
        vec2 o = (vec2(mod(float(i), N), floor(float(i) / N)) - (N - 1.0) * 0.5) * u_texel * 2.0;
        vec4 s = texture2D(u_tex, v_uv + o);
#ifdef HDR
        // The same weights as WebGL 1 (below), from the light itself: what is over white blooms, with a knee
        float l = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 t = toneMap(s.rgb);
        c += t * (clamp((l - 0.9) / 12.0, 0.0, 1.0) * 6.0 + smoothstep(0.85, 1.0, dot(t, vec3(0.333))) * 0.3);
#else
        c += s.rgb * (s.a * 6.0 + smoothstep(0.85, 1.0, dot(s.rgb, vec3(0.333))) * 0.3);
#endif
    }
    gl_FragColor = vec4(c / (N * N), 1.0);
}`;
// Adds a texture (the scattered light)
SHADERS.addFS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
void main() { gl_FragColor = vec4(texture2D(u_tex, v_uv).rgb, 0.0); }`;
SHADERS.blurFS = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_step;
void main() {
    vec3 c = texture2D(u_tex, v_uv).rgb * 0.227;
    c += (texture2D(u_tex, v_uv + u_step * 1.38).rgb + texture2D(u_tex, v_uv - u_step * 1.38).rgb) * 0.316;
    c += (texture2D(u_tex, v_uv + u_step * 3.23).rgb + texture2D(u_tex, v_uv - u_step * 3.23).rgb) * 0.07;
    gl_FragColor = vec4(c, 1.0);
}`;
SHADERS.compositeFS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform sampler2D u_bloomWide;
uniform float u_blur;
uniform float u_bloomGain;
uniform float u_time;
` + TONEMAP + `
void main() {
    vec3 c = texture2D(u_scene, v_uv).rgb;
    if (u_blur > 0.001) {
        vec2 d = (v_uv - vec2(0.5, 0.45)) * u_blur;
        float k = smoothstep(0.1, 0.6, length(v_uv - vec2(0.5, 0.45)));
        vec3 s = c;
        for (int i = 1; i < 8; i++) s += texture2D(u_scene, v_uv - d * float(i) * k).rgb;
        c = s / 8.0;
    }
#ifdef HDR
    c = toneMap(c);
#endif
    vec3 b = texture2D(u_bloom, v_uv).rgb + texture2D(u_bloomWide, v_uv).rgb * 0.8;
    c += b * u_bloomGain;
    // Lens: vignette, a little grain
    float v = smoothstep(1.3, 0.35, length((v_uv - 0.5) * vec2(1.5, 1.0)));
    c *= 0.72 + 0.28 * v;
    float g = fract(sin(dot(v_uv * 1000.0 + u_time, vec2(12.9898, 78.233))) * 43758.5453);
    c += (g - 0.5) * 0.015;
    gl_FragColor = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------- Light scattered by the air (WebGL 2) */
// Ray marched from the eye to what the pixel shows (the depth of the scene), at half size: at each step, the light
// of the street lamps (cones toward the ground) and of the local lights (headlight beams, signs) that the fog and
// the rain scatter toward the eye. Henyey-Greenstein phase (a little forward), no occlusion.
SHADERS.volumeFS = HEAD + `
varying vec2 v_uv;
uniform sampler2D u_depth;
uniform mat4 u_invViewProj;
uniform float u_volume;             // density over the one of the fog
const int STEPS = 28;
float phaseHG(float c) { const float g = 0.35; return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
// A lamp of the lattice (lampAt() of LIGHT_GLSL): a cone of light under it
vec3 lampFog(vec3 p, vec3 lamp, vec3 rd) {
    vec3 d = lamp - p;
    float d2 = dot(d, d);
    vec3 l = d * inversesqrt(d2);
    float cone = smoothstep(0.35, 0.75, l.y) + 0.08;
    return vec3(1.0, 0.62, 0.32) * 110.0 * cone / (d2 + 0.6) * phaseHG(dot(rd, -l));
}
vec3 lampsFog(vec3 p, vec3 rd) {
    float P = u_city.x, R = u_city.y, S = u_city.z, X = u_city.w;
    vec3 c = vec3(0.0);
    float ix = floor(p.x / P + 0.5) * P;
    float jz = floor(p.z / 30.0 + 0.5) * 30.0;
    if (abs(ix) <= X && p.z < R + S && p.z > -u_rows - R - S) {
        for (int k = -1; k <= 1; k++) {
            float z = jz + float(k) * 30.0;
            if (abs(z - floor(z / P + 0.5) * P) < R + S + 1.0 || z > -1.0 || z < -u_rows) continue;
            c += lampFog(p, vec3(ix - (R - 0.6), 6.0, z), rd) + lampFog(p, vec3(ix + (R - 0.6), 6.0, z), rd);
        }
    }
    float jzr = floor(p.z / P + 0.5) * P;
    float ixl = floor(p.x / 30.0 + 0.5) * 30.0;
    if (jzr <= 0.5 && jzr >= -u_rows - 0.5 && abs(p.x) < X + R + S) {
        for (int k = -1; k <= 1; k++) {
            float x = ixl + float(k) * 30.0;
            if (abs(x - floor(x / P + 0.5) * P) < R + S + 1.0 || abs(x) > X) continue;
            c += lampFog(p, vec3(x, 6.0, jzr - (R - 0.6)), rd) + lampFog(p, vec3(x, 6.0, jzr + (R - 0.6)), rd);
        }
    }
    return c * u_night;
}
vec3 listFog(vec3 p, vec3 rd) {
    vec3 c = vec3(0.0);
    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
        if (float(i) >= u_lightCount) break;
        float k = u_lightDir[i].w;
        // The glows of the nearest lamps are in the list for the analytic fog: lampsFog() has them all
        if (k <= 0.0 || u_lightPos[i].w < 0.1) continue;
        vec3 d = u_lightPos[i].xyz - p;
        float d2 = dot(d, d), r2 = u_lightPos[i].w * u_lightPos[i].w;
        if (d2 > r2) continue;
        vec3 l = d * inversesqrt(d2);
        float spot = 1.0 - smoothstep(r2 * 0.3, r2, d2);
        if (u_lightCol[i].w > -1.5) spot *= smoothstep(u_lightCol[i].w - 0.04, u_lightCol[i].w + 0.1, dot(-l, u_lightDir[i].xyz));
        c += u_lightCol[i].rgb * k * spot / (d2 + 0.3) * phaseHG(dot(rd, -l));
    }
    return c;
}
void main() {
    float depth = texture2D(u_depth, v_uv).r;
    vec4 w = u_invViewProj * vec4(v_uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec3 end = w.xyz / w.w;
    vec3 rd = end - u_eye;
    float T = min(length(rd), 110.0);
    rd = normalize(rd);
    // Denser steps near the eye (t = T x^2), started at a random offset per pixel (blurred after)
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + u_time * 7.31);
    vec3 c = vec3(0.0);
    float sigma = u_fogDensity * 0.03 * u_volume;
    for (int i = 0; i < STEPS; i++) {
        float x = (float(i) + j) / float(STEPS);
        float t = T * x * x, dt = T * 2.0 * x / float(STEPS);
        vec3 p = u_eye + rd * t;
        if (p.y < -0.2) break;
        // The rain and the mist are uneven: slow drifting patches
        float dens = 0.6 + 0.8 * noise2(p.xz * 0.12 + vec2(u_time * 0.25, u_time * 0.07) + p.y * 0.2);
        c += (lampsFog(p, rd) + listFog(p, rd)) * dens * dt;
    }
    gl_FragColor = vec4(c * sigma * u_exposure, 1.0);
}`;
