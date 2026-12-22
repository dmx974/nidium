/*
 * Paper City: the renderer (WebGL 2).
 *
 * A frame: the shadows of the sun (a depth map of the pieces, seen from it), then the scene in a
 * multisampled HDR buffer (sky, table and book, the pieces of the city, cranes, lanterns), then the film:
 * depth of field, bloom, tone mapping, grain.
 *
 * Nothing is animated here on the CPU. Each copy of a model has the time it unfolds, and the vertex shader
 * does what a pop-up book does: a piece lies flat on the page, sheared along the direction it was pressed
 * in, and swings up around its foot (popup()). The cranes and the lanterns are where their shader says they
 * are at that time. So the frame of any time can be drawn without the ones before it.
 */
"use strict";

(() => {
    const M = Paper.M;
    const G = {
        RGBA16F: 0x881a, DEPTH_COMPONENT24: 0x81a6, TEXTURE_COMPARE_MODE: 0x884c, TEXTURE_COMPARE_FUNC: 0x884d,
        COMPARE_REF_TO_TEXTURE: 0x884e, READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, HALF_FLOAT: 0x140b
    };
    const SHADOW = 4096;

    /* What the book does, for every shader that places something on it */
    const BOOK = `
uniform float u_time, u_fold, u_page;
const float HX = 330.0;
// The city folds back from the edges of the pages towards the spine
float foldAt(float x) { float c = clamp(u_fold * 1.5 - (1.0 - abs(x) / HX) * 0.5, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
// How far a piece that unfolds at t0 stands up: 0 flat, 1 upright, a little more while it settles
float openAt(float t0, float x) {
    float u = clamp((u_time - t0) / 0.9, 0.0, 1.0);
    float o = 1.0 - exp(-7.0 * u) * cos(9.0 * u);
    return mix(o, 1.0, u * u * u) * (1.0 - foldAt(x));
}
// The pages turn around the spine when the book closes
vec3 pageRot(vec3 p, float side) { float a = u_page * side, c = cos(a), s = sin(a); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z); }
`;
    const LIGHT = `
uniform vec3 u_eye, u_sunDir, u_sunCol, u_skyCol, u_bounceCol, u_fogCol;
uniform float u_night, u_fogK, u_shadowTexel;
uniform mat4 u_shadowVp;
uniform highp sampler2DShadow u_shadow;
uniform highp sampler2D u_shadowZ;
uniform sampler2D u_height, u_paper;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
/* The shadow of the sun, soft: sharp where a thing touches what it shades, wider the further its shadow
   falls. 8 looks at the map for how far the things that hide the sun are, then 16 around the point, in a
   circle of that size. The depth compared is the one of the surface itself at each of these places (its
   slope in the map), or a slanted one would shade itself. */
float shadowAt(vec3 wp, vec3 n) {
    vec3 nl = dot(n, u_sunDir) < 0.0 ? -n : n;
    vec4 sp = u_shadowVp * vec4(wp + nl * (0.05 + u_shadowTexel * 1.6), 1.0);
    vec3 c = sp.xyz * 0.5 + 0.5;
    if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
    vec3 dx = dFdx(c), dy = dFdy(c);
    float det = dx.x * dy.y - dx.y * dy.x;
    vec2 slope = abs(det) > 1e-14 ? clamp(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det, -6.0, 6.0) : vec2(0.0);
    float rot = ign(gl_FragCoord.xy) * 6.2832;
    float reach = clamp(2.4 / u_shadowTexel, 2.0, 44.0) / ${SHADOW}.0;
    float gap = 0.0, hid = 0.0;
    for (int i = 0; i < 8; i++) {
        float a = float(i) * 2.39996 + rot;
        vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 8.0) * reach;
        float z = texture(u_shadowZ, c.xy + o).r, ref = c.z + dot(slope, o) - 0.00016;
        if (z < ref) { gap += ref - z; hid += 1.0; }
    }
    if (hid < 0.5) return 1.0;
    // (the map covers 1400 units of depth)
    float wide = clamp(gap / hid * 1400.0 * 0.05, u_shadowTexel * 1.3, 2.4) / u_shadowTexel / ${SHADOW}.0;
    float s = 0.0;
    for (int i = 0; i < 16; i++) {
        float a = float(i) * 2.39996 + rot;
        vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 16.0) * wide;
        s += texture(u_shadow, vec3(c.xy + o, c.z + dot(slope, o) - 0.00016));
    }
    return s / 16.0;
}
vec2 heightUv(vec2 xz) { return (xz + vec2(336.0, 232.0)) / vec2(672.0, 464.0); }
/* How much of the sky the city around hides: 24 looks at the map of its heights, close (where a piece touches
   the page), across the street and further. A wall only looks at what is in front of it */
float cityAO(vec3 bp, vec3 n) {
    float occ = 0.0, gone = 1.0 - foldAt(bp.x);
    bool wall = abs(n.y) < 0.5;
    vec2 f = wall ? normalize(n.xz) : vec2(1.0, 0.0), s = vec2(-f.y, f.x);
    vec2 base = bp.xz + n.xz * 0.3;
    for (int i = 0; i < 8; i++) {
        float a = wall ? (float(i) - 3.5) * 0.37 : float(i) * 0.7854 + 0.3;
        vec2 d = f * cos(a) + s * sin(a);
        for (int j = 0; j < 3; j++) {
            float r = j == 0 ? 0.8 : j == 1 ? 2.4 : 6.5;
            vec4 hg = texture(u_height, heightUv(base + d * r));
            float h = hg.r * clamp((u_time - hg.g) / 0.9, 0.0, 1.0) * gone - bp.y;
            occ += clamp(h / r, 0.0, 1.6) * (j == 0 ? 0.45 : j == 1 ? 0.6 : 1.0);
        }
    }
    return 1.0 - clamp(occ * 0.05, 0.0, 0.76);
}
/* The paper, at a place of a sheet (in units of the book): how its surface leans (xy), its tone around 1 (z:
   fibers, lighter or darker than the pulp), and how dense it is there, which shows against the light (w).
   The sheet is read twice at two sizes, or its pattern would be seen to repeat on a large wall */
vec4 paperAt(vec2 uv) {
    vec4 a = texture(u_paper, uv / 4.6), b = texture(u_paper, uv.yx / 12.7 + 0.37);
    return vec4((a.xy - 0.5) * 2.0 + (b.yx - 0.5) * 0.7, 1.0 + (a.z - 0.5) * 0.24 + (b.z - 0.5) * 0.16, 0.6 * a.w + 0.4 * b.w);
}
// A surface that leans by t along the two directions of uv
vec3 bump(vec3 n, vec3 P, vec3 Q, vec2 uv, vec2 t) {
    vec2 d1 = dFdx(uv), d2 = dFdy(uv);
    vec3 a = cross(Q, n), b = cross(n, P);
    vec3 T = a * d1.x + b * d2.x, B = a * d1.y + b * d2.y;
    return normalize(n + (T * t.x + B * t.y) * inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20)));
}
/* A tint as it is printed: a screen of dots, each as big as the tint is strong. fw is the size of a pixel on
   the sheet: when the dots are smaller than that, what they are worth together */
float screen(vec2 uv, float cov, float fw) {
    vec2 q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * uv / 0.062;
    float w = fw / 0.062, r = sqrt(cov / 3.14159);
    // (the ink spreads a little in the paper: the dots are not all of the tint)
    return mix(cov, mix(1.0 - smoothstep(r - w, r + w, length(fract(q) - 0.5)), cov, smoothstep(0.2, 0.5, w)), 0.6);
}
// A line of ink of half width w, d away; px is the size of a pixel there
float inkLine(float d, float w, float px) { return (1.0 - smoothstep(w - px, w + px, abs(d))) * min(1.0, 2.0 * w / max(px, 1e-5)); }
/* Paper in the light: it takes it on one side and lets some through from the other, warmer, where the fibers
   are few (thin, and dense for how dense the sheet is there); the sky and the room all around, less in the
   folds (ao); and the light the page sends back up when the sun is on it, on what is h over it */
vec3 lit(vec3 albedo, vec3 n, float ao, float sh, float thin, float dense, float h) {
    float nl = dot(n, u_sunDir);
    vec3 direct = u_sunCol * max(nl, 0.0) * sh;
    vec3 through = u_sunCol * vec3(1.0, 0.84, 0.62) * max(-nl, 0.0) * thin * (1.45 - 0.9 * dense) * mix(sh, 1.0, 0.2);
    vec3 amb = mix(u_bounceCol, u_skyCol, n.y * 0.5 + 0.5) * ao;
    amb += u_sunCol * vec3(0.88, 0.79, 0.66) * max(u_sunDir.y, 0.0) * 0.17 * (0.5 - 0.5 * n.y) * exp(-max(h, 0.0) / 18.0) * (0.3 + 0.7 * ao);
    return albedo * (direct + through + amb);
}
vec3 fogged(vec3 col, vec3 wp) { return mix(col, u_fogCol, 1.0 - exp(-length(wp - u_eye) * u_fogK)); }
`;
    const PIECE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_nrm;
layout(location=2) in vec4 a_uvm;
layout(location=3) in vec4 i_a;
layout(location=4) in vec4 i_b;
layout(location=5) in vec4 i_c;
layout(location=6) in vec4 a_cut;
layout(location=7) in vec4 a_fold;
uniform mat4 u_vp;
${BOOK}
// (the same place whatever the program that draws it: the scene is drawn after its depth)
invariant gl_Position;
out vec3 v_wp;
out vec3 v_bp;
out vec3 v_n;
out vec2 v_uv;
out vec2 v_tuv;
out vec4 v_cut;
out vec4 v_fold;
flat out vec4 v_face;
flat out vec4 v_misc;
void main() {
    float flags = i_c.w;
    vec3 lp = a_pos, ln = a_nrm;
    if (mod(flags, 2.0) > 0.5) { lp = lp.zyx; ln = ln.zyx; }
    vec3 sc = i_b.xyz;
    vec3 local = lp * sc;
    vec3 n = normalize(ln / sc);
    float along = abs(ln.x) > 0.5 ? sc.z : sc.x;
    // Flat on the page, lying towards d, the piece swings up around its foot
    float o = openAt(i_b.w, i_a.x);
    float th = o * 1.5708, c = cos(th), s = sin(th);
    vec2 d = i_c.xy;
    vec3 bp = vec3(i_a.x + local.x, i_a.y * (1.0 - foldAt(i_a.x)), i_a.z + local.z) + vec3(d.x * c, s, d.y * c) * local.y;
    bp.y += (0.02 + 0.012 * a_uvm.w + 0.07 * i_a.w) * (1.0 - clamp(s, 0.0, 1.0));
    vec3 nb = vec3(n.x * s, n.y - c * dot(d, n.xz), n.z * s);
    float l = length(nb);
    nb = l > 1e-4 ? nb / l : vec3(0.0, 1.0, 0.0);
    float side = sign(i_a.x);
    v_bp = bp;
    v_wp = pageRot(bp, side);
    v_n = pageRot(nb, side);
    // Along the wall and up it; then what the whole face shares (not interpolated: a hash of it would be noise)
    v_uv = vec2(a_uvm.x * along, local.y);
    // Where the point is on its sheet of paper: each piece cut from another place of it
    vec3 an = abs(ln);
    v_tuv = (an.y > 0.7 ? local.xz : an.x > an.z ? local.zy : local.xy) + vec2(i_a.w * 37.1, i_a.w * 91.7);
    v_cut = a_cut;
    v_fold = a_fold;
    v_face = vec4(a_uvm.y * along, sc.y, floor(ln.x * 2.0 + 0.5) + floor(ln.z * 2.0 + 0.5) * 3.0, length(i_a.xz));
    v_misc = vec4(a_uvm.z, i_c.z, i_a.w, floor(flags / 2.0));
    gl_Position = u_vp * vec4(v_wp, 1.0);
    // What stands on something else only exists once it unfolds
    if (i_a.y > 0.01 && u_time < i_b.w) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
    const DEPTH_FS = `#version 300 es
precision highp float;
void main() {}`;
    const PIECE_FS = `#version 300 es
precision highp float;
in vec3 v_wp;
in vec3 v_bp;
in vec3 v_n;
in vec2 v_uv;
in vec2 v_tuv;
in vec4 v_cut;
in vec4 v_fold;
flat in vec4 v_face;
flat in vec4 v_misc;
uniform float u_windows;
uniform float u_ratio;       // pixels per point: what is too small to be drawn fades at the same distance on every display
${BOOK}
${LIGHT}
out vec4 o_col;
const vec3 KEY = vec3(0.19, 0.21, 0.29);       // the dark ink of the lines
const float CARD = 0.075, FOLD = 0.12;          // how thick the card is, and how round its folds
vec3 tintOf(float t) {
    if (t < 1.5) return vec3(0.93, 0.25, 0.14);
    if (t < 2.5) return vec3(0.16, 0.66, 0.60);
    if (t < 3.5) return vec3(0.96, 0.70, 0.24);
    return vec3(0.20, 0.27, 0.52);
}
/* How far the point is from the nearest of the edges of c (see city.js), on the face, in units of the book;
   the direction that goes away from that edge, and the size of a pixel across it. P and Q are what a pixel
   to the right and a pixel up move on the face */
float edgeAt(vec4 c, vec3 P, vec3 Q, out vec3 inward, out float px) {
    float PP = dot(P, P), PQ = dot(P, Q), QQ = dot(Q, Q), det = max(PP * QQ - PQ * PQ, 1e-16);
    vec4 cx = dFdx(c), cy = dFdy(c);
    vec4 a = (cx * QQ - cy * PQ) / det, b = (cy * PP - cx * PQ) / det;
    vec4 g2 = a * a * PP + 2.0 * a * b * PQ + b * b * QQ;
    vec4 d = c * inversesqrt(max(g2, vec4(1e-10)));
    float m = min(min(d.x, d.y), min(d.z, d.w));
    vec4 pick = step(d, vec4(m));
    float k = dot(pick, vec4(1.0));
    vec3 g = (P * dot(a, pick) + Q * dot(b, pick)) / k;
    float len = length(g);
    inward = len > 1e-6 ? g / len : vec3(0.0);
    px = dot(sqrt(cx * cx + cy * cy), pick) / k / max(len, 1e-6);
    return m;
}
void main() {
    vec3 n0 = normalize(v_n), V = normalize(u_eye - v_wp);
    if (dot(n0, V) < 0.0) n0 = -n0;
    float mat = v_misc.x, tint = v_misc.y, seed = v_misc.z;
    bool wall = mat < 0.5, house = mat > 0.1 && mat < 0.5;
    vec3 P = dFdx(v_wp), Q = dFdy(v_wp), fin, cin;
    float fpx, cpx;
    float df = edgeAt(v_fold, P, Q, fin, fpx), dc = edgeAt(v_cut, P, Q, cin, cpx);
    float px = sqrt(max(dot(P, P), dot(Q, Q)));

    vec4 pp = paperAt(v_tuv);
    vec3 paper = vec3(0.89, 0.865, 0.81) * (0.93 + 0.09 * fract(seed * 13.7)) * pp.z;
    vec3 albedo = paper, glow = vec3(0.0);
    // (ink does not take the same everywhere on the sheet)
    float take = clamp(1.0 + (pp.z - 1.0) * 2.2, 0.0, 1.0), thin = 0.3, ao = 1.0;
    if (mat > 2.5) albedo = paper * 0.92;
    else if (mat > 1.5) {
        // Leaves: thin green paper, rows of darker green printed along the cut
        albedo = mix(vec3(0.33, 0.58, 0.46), vec3(0.72, 0.78, 0.48), fract(seed * 5.3)) * (0.8 + 0.25 * v_uv.y / v_face.y) * pp.z;
        albedo *= 1.0 - 0.09 * take * inkLine(fract(dc / 0.26) - 0.5, 0.16, cpx / 0.26) * (1.0 - smoothstep(0.08, 0.2, cpx * u_ratio));
        thin = 0.75;
    } else if (mat > 0.5) {
        // Roofs: a solid ink, or the paper, and lines in a darker one
        vec3 inkc = tint > 0.5 ? tintOf(tint) : vec3(0.80, 0.78, 0.75);
        albedo = mix(paper, inkc * (0.94 + 0.3 * (pp.z - 1.0)), 0.9 * take + 0.06);
        float lines = 0.0;
        if (mat > 1.3) lines = inkLine(fract(dc / 0.62) - 0.5, 0.045, cpx / 0.62) * (1.0 - smoothstep(0.2, 0.5, cpx * u_ratio));
        else if (mat > 1.1) {
            // (tiles: rows, and the joints of a row between the ones of the row under it)
            float fy = fwidth(v_uv.y), fx = fwidth(v_uv.x), row = v_uv.y / 0.34;
            lines = inkLine(fract(row) - 0.5, 0.08, fy / 0.34) * (1.0 - smoothstep(0.1, 0.24, fy * u_ratio));
            lines = max(lines, inkLine(fract(v_uv.x / 0.62 + 0.5 * floor(row + 0.5)) - 0.5, 0.045, fx / 0.62) * (1.0 - smoothstep(0.12, 0.3, max(fx, fy) * u_ratio)));
            // (and the shade each row gives the next)
            albedo *= 1.0 - 0.1 * fract(row + 0.5) * (1.0 - smoothstep(0.1, 0.24, fy * u_ratio));
        } else {
            // (a flat roof: a line around it, where its edge stands a little higher, and a light screen inside)
            lines = inkLine(df - 0.34, 0.035, fpx) * (1.0 - smoothstep(0.12, 0.3, fpx * u_ratio));
            albedo = mix(albedo, albedo * vec3(0.62, 0.64, 0.70), screen(v_tuv, 0.16, px) * step(0.34, df) * take);
        }
        albedo *= mix(vec3(1.0), tint > 0.5 ? vec3(0.50, 0.46, 0.52) : vec3(0.55, 0.57, 0.64), lines * take);
        thin = 0.22;
    } else {
        // (the walls of a house stop under its roof)
        float W = v_face.x, H = house ? v_face.y * 0.6 : v_face.y;
        float fx = fwidth(v_uv.x), fy = fwidth(v_uv.y), fw = max(fx, fy);
        if (tint > 0.5) albedo = mix(albedo, tintOf(tint) * pp.z, 0.82 * take * screen(v_tuv, 0.27, px));
        // Windows: printed on the wall in rows, a dark pane in its frame, and lit from inside at night
        float cols = floor((W - 0.5) / 1.7), rows = floor((H - 0.9) / 1.6);
        if (cols >= 1.0 && rows >= 1.0 && v_misc.w < 0.5) {
            float x0 = (W - cols * 1.7) * 0.5;
            vec2 c = vec2((v_uv.x - x0) / 1.7, (v_uv.y - 0.7) / 1.6);
            vec2 cell = floor(c), f = fract(c), fc = vec2(fx / 1.7, fy / 1.6);
            float inside = step(0.0, c.x) * step(c.x, cols) * step(0.0, c.y) * step(c.y, rows);
            // A house has a door, in the place of a window of its long sides
            float dcol = floor(cols * 0.5), door = 0.0;
            if (house && abs(abs(v_face.z) - 6.0) < 0.5 && H > 2.1) {
                vec2 dq = vec2(abs(v_uv.x - x0 - (dcol + 0.5) * 1.7), v_uv.y);
                float dd = max(dq.x - 0.46, dq.y - 1.72);
                door = 1.0 - smoothstep(-fw, fw, dd);
                vec3 dink = mix(vec3(0.58, 0.20, 0.13), vec3(0.17, 0.30, 0.40), step(0.5, fract(seed * 3.3)));
                albedo = mix(albedo, dink * pp.z, door * take * 0.92);
                // (its frame, a panel, a knob)
                float marks = max(inkLine(dd - 0.06, 0.028, fw), inkLine(max(dq.x - 0.27, abs(dq.y - 0.95) - 0.5), 0.02, fw) * door);
                marks = max(marks, 1.0 - smoothstep(0.045 - fw, 0.045 + fw, length(vec2(v_uv.x - x0 - (dcol + 0.5) * 1.7 - 0.3, v_uv.y - 0.82))));
                albedo = mix(albedo, albedo * KEY * 1.6, marks * take * (1.0 - smoothstep(0.06, 0.16, fw * u_ratio)));
                if (cell.x == dcol && cell.y == 0.0) inside = 0.0;
            }
            vec2 q = abs(f - 0.5) - vec2(0.3, 0.28);
            float dp = max(q.x * 1.7, q.y * 1.6);
            float w = 1.0 - smoothstep(-fw, fw, dp);
            // Too small to tell them apart: what they are worth together
            float far = smoothstep(0.3, 0.9, max(fc.x, fc.y) * u_ratio), near = 1.0 - smoothstep(0.05, 0.14, fw * u_ratio);
            w = mix(w, 0.34, far) * inside;
            float id = hash21(cell + vec2(floor(seed * 4096.0), v_face.z));
            float id2 = fract(id * 17.3);
            float on = mix(step(id, 0.6), 0.6, far) * smoothstep(0.0, 0.5, u_time - (u_windows + v_face.w / 130.0 + id2 * 3.0));
            // (the bars of the window are paper left without ink; its frame, a line of the dark ink)
            float bars = max(inkLine((f.x - 0.5) * 1.7, 0.032, fx), inkLine((f.y - 0.56) * 1.6, 0.032, fy)) * near;
            float frame = inkLine(dp - 0.075, 0.03, fw) * inside * near;
            albedo = mix(albedo, albedo * vec3(0.27, 0.32, 0.44), w * (1.0 - 0.7 * bars) * (0.85 + 0.15 * take));
            albedo = mix(albedo, albedo * KEY * 1.5, frame * take);
            glow = w * on * mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.85, 0.6), id2) * (1.3 + 2.6 * id2) * (1.0 - 0.45 * bars) * (1.15 - 0.3 * pp.w);
            // (the wall around a lit window is paper too: a little of the light comes through it)
            glow += (1.0 - w) * inside * on * vec3(1.0, 0.55, 0.22) * 0.055 * (1.4 - 0.8 * pp.w) * (1.0 - far);
        }
        if (!house && H > 5.0 && v_misc.w < 0.5) {
            // A line under the roof and one over the street, all around the building
            float l = max(inkLine(H - 0.36 - v_uv.y, 0.035, fy), inkLine(v_uv.y - 0.48, 0.03, fy)) * (1.0 - smoothstep(0.08, 0.2, fy * u_ratio));
            albedo = mix(albedo, albedo * KEY * 1.7, l * take * 0.8);
        }
        // Darker at the foot, where it meets the page, and under the roof of a house
        ao = mix(0.72, 1.0, smoothstep(0.0, 2.6, v_uv.y));
        if (house && v_uv.y < H + 0.01) ao *= mix(0.7, 1.0, smoothstep(0.0, 0.55, H - v_uv.y));
    }
    if (mat > 2.5) ao = mix(0.74, 1.0, smoothstep(0.0, 2.6, v_uv.y));

    // The surface: the grain of the paper, and the fold, which is round and where the paper shows a little
    float folded = (1.0 - smoothstep(0.0, FOLD, df)) * (1.0 - smoothstep(FOLD * 0.5, FOLD * 1.6, fpx * u_ratio));
    vec3 n = bump(n0, P, Q, v_tuv, pp.xy * 0.3 * (1.0 - smoothstep(0.03, 0.12, px * u_ratio)));
    n = normalize(n - fin * folded * 0.85);
    albedo = mix(albedo, paper * 1.04, 0.3 * (1.0 - smoothstep(0.012, 0.03 + fpx * u_ratio, df)) * (1.0 - smoothstep(0.02, 0.07, fpx * u_ratio)));

    ao *= cityAO(v_bp, n0);
    float sh = shadowAt(v_wp, n0);
    vec3 col = lit(albedo, n, ao, sh, thin, pp.w, v_bp.y);
    // (paper shines a little, where the light skims it)
    col += u_sunCol * pow(max(dot(n, normalize(u_sunDir + V)), 0.0), 22.0) * 0.045 * sh * step(0.0, dot(n0, u_sunDir));
    /* Where the card is cut, its thickness: a white edge that faces away from the face. It is seen from the
       side it faces, as wide as the card is thick; a hair of it from the front */
    float wide = CARD * (0.22 + clamp(max(dot(V, -cin), 0.0) / max(dot(V, n0), 0.12), 0.0, 2.6));
    float edge = (1.0 - smoothstep(wide - cpx * 0.6 - 1e-4, wide + cpx * 0.6 + 1e-4, dc)) * min(1.0, wide / max(cpx, 1e-5));
    if (edge > 0.001) col = mix(col, lit(vec3(0.93, 0.915, 0.87), -cin, ao, sh, 0.0, 0.5, v_bp.y), edge);
    o_col = vec4(fogged(col + glow, v_wp), 1.0);
}`;
    const GROUND_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_nk;
layout(location=2) in float a_side;
uniform mat4 u_vp;
${BOOK}
invariant gl_Position;
out vec3 v_wp;
out vec3 v_bp;
out vec3 v_n;
out float v_kind;
void main() {
    v_bp = a_pos;
    v_wp = pageRot(a_pos, a_side);
    v_n = pageRot(a_nk.xyz, a_side);
    v_kind = a_nk.w;
    gl_Position = u_vp * vec4(v_wp, 1.0);
}`;
    const GROUND_FS = `#version 300 es
precision highp float;
in vec3 v_wp;
in vec3 v_bp;
in vec3 v_n;
in float v_kind;
uniform float u_windows;
uniform float u_ratio;       // pixels per point: what is too small to be drawn fades at the same distance on every display
${BOOK}
${LIGHT}
out vec4 o_col;
float riverZ(float x) { return 84.0 + 16.0 * sin(x * 0.011 + 0.6) + 7.0 * sin(x * 0.031); }
void main() {
    vec3 n = normalize(v_n), V = normalize(u_eye - v_wp);
    vec3 paper = vec3(0.88, 0.86, 0.81), albedo = paper, glow = vec3(0.0);
    float ao = 1.0, sh = shadowAt(v_wp, n);
    if (v_kind < 0.5) {
        // A page: what is printed on it shows when the wave passes
        vec2 p = v_bp.xz;
        float fw = fwidth(p.x) + fwidth(p.y), side = sign(p.x);
        vec4 pp = paperAt(p);
        paper *= pp.z;
        float take = clamp(1.0 + (pp.z - 1.0) * 2.2, 0.0, 1.0);
        // (its grain; and it bends down into the fold of the book, where it is darker)
        float gut = 1.0 - smoothstep(0.0, 1.1, abs(p.x));
        n = normalize(n + pageRot(vec3(pp.x * 0.22 * (1.0 - smoothstep(0.06, 0.24, fw * u_ratio)) - side * gut * 0.5, 0.0, pp.y * 0.22 * (1.0 - smoothstep(0.06, 0.24, fw * u_ratio))), side));
        vec4 hg = texture(u_height, heightUv(p));
        float ink = smoothstep(-0.9, 0.2, u_time - hg.g);
        float ax = abs(p.x) - 4.0;
        vec2 q = abs(vec2(mod(ax, 15.0) - 7.5, mod(p.y + 225.0, 15.0) - 7.5));
        float e = max(q.x, q.y);
        float block = (1.0 - smoothstep(5.25 - fw, 5.25 + fw, e)) * step(0.0, ax);
        // (the grey of the streets is a screen of dots of a darker ink)
        vec3 street = mix(paper, vec3(0.46, 0.48, 0.57), 0.94 * take * screen(p, 0.5, fw * 0.5));
        vec3 printed = mix(street, paper, block);
        // The edge of the blocks, the dashes in the middle of the streets
        printed = mix(printed, vec3(0.46, 0.47, 0.52), (1.0 - smoothstep(0.05, 0.12 + fw * u_ratio, abs(e - 5.25))) * step(0.0, ax) * 0.7);
        float lane = (1.0 - smoothstep(0.07, 0.1 + fw * u_ratio, 7.5 - q.x)) * step(q.y, 5.25) * step(0.5, fract(p.y / 2.5)) +
                     (1.0 - smoothstep(0.07, 0.1 + fw * u_ratio, 7.5 - q.y)) * step(q.x, 5.25) * step(0.5, fract(p.x / 2.5)) * step(0.0, ax);
        lane += (1.0 - smoothstep(0.1, 0.14 + fw * u_ratio, abs(abs(p.x) - 0.22)));
        printed = mix(printed, vec3(0.95), clamp(lane, 0.0, 1.0) * (1.0 - smoothstep(0.15, 0.6, fw * u_ratio)));
        // The plaza: rings around the tower
        float r = length(p);
        float plaza = 1.0 - smoothstep(50.0 - fw, 50.0 + fw, r);
        printed = mix(printed, paper * (0.9 + 0.08 * step(0.5, fract(r / 3.4))), plaza);
        // The river: blue paper that moves, the sky and the sun in it
        float water = 1.0 - smoothstep(8.0 - fw, 8.0 + fw, abs(p.y - riverZ(p.x)));
        vec3 wn = normalize(vec3(sin(p.x * 0.9 + u_time * 1.4 + sin(p.y * 0.7 + u_time)) * 0.1 + sin(p.x * 2.3 - u_time * 2.1) * 0.05, 1.0,
                                 cos(p.y * 1.3 - u_time * 1.1 + p.x * 0.4) * 0.1));
        vec3 R = reflect(-V, wn);
        float fres = 0.08 + 0.92 * pow(1.0 - max(dot(V, wn), 0.0), 4.0);
        vec3 sea = mix(vec3(0.05, 0.22, 0.30), vec3(0.10, 0.40, 0.46), 0.5 + 0.5 * wn.x * 8.0);
        albedo = mix(paper, printed, ink);
        ao = cityAO(v_bp, vec3(0.0, 1.0, 0.0)) * (1.0 - 0.3 * gut * gut);
        if (water * ink > 0.001) {
            vec3 sky = mix(u_fogCol, u_skyCol * 1.6, clamp(R.y, 0.0, 1.0));
            vec3 wcol = lit(sea, n, ao, sh, 0.0, 0.5, 0.0) * (1.0 - fres) + sky * fres + u_sunCol * pow(max(dot(R, u_sunDir), 0.0), 220.0) * 6.0 * sh;
            // The lights of the night in it
            wcol += vec3(1.0, 0.55, 0.22) * 0.5 * u_night * smoothstep(0.0, 4.0, u_time - u_windows - 2.0) * (0.5 + 0.5 * sin(p.x * 3.1 + u_time * 2.0) * sin(p.y * 2.7 - u_time * 1.6));
            o_col = vec4(fogged(mix(lit(albedo, n, ao, sh, 0.0, 0.5, 0.0), wcol, water * ink), v_wp), 1.0);
            return;
        }
        // The streets at night: the light of the windows and of the lanterns on the page
        glow = vec3(1.0, 0.55, 0.24) * 0.05 * (1.0 - block) * ao * smoothstep(0.0, 5.0, u_time - u_windows - r / 130.0);
    } else if (v_kind < 1.5) {
        // The edge of the pages
        albedo = paper * (0.78 + 0.14 * step(0.5, fract(v_bp.y * 1.7)));
    } else if (v_kind < 2.5) {
        // The table, darker around the book
        vec2 d = max(abs(v_wp.xz) - vec2(338.0, 233.0), 0.0);
        ao = mix(0.3, 1.0, smoothstep(0.0, 70.0, length(d)));
        // (boards of walnut: each its tone, a joint between them, the grain where it is close enough to be seen)
        float bz = v_wp.z / 58.0, board = floor(bz), bx = (v_wp.x + hash21(vec2(board, 7.0)) * 900.0) / 520.0;
        float fz = fwidth(v_wp.z);
        float joint = min(min(fract(bz), 1.0 - fract(bz)) * 58.0, min(fract(bx), 1.0 - fract(bx)) * 520.0);
        float tone = 0.72 + 0.4 * hash21(vec2(board, floor(bx)));
        float grain = mix(hash21(floor(vec2(v_wp.x * 0.35, v_wp.z * 7.0))) * 0.3 + 0.85, 1.0, smoothstep(0.03, 0.2, fz * u_ratio));
        albedo = vec3(0.20, 0.115, 0.07) * tone * grain * mix(0.35, 1.0, smoothstep(0.0, 0.7 + fz * 2.0 * u_ratio, joint));
    } else {
        // The cover: red cloth, a gold frame on its outside
        albedo = vec3(0.56, 0.09, 0.06) * (0.85 + 0.15 * hash21(floor(v_bp.xz * 2.0 + v_bp.y)));
        vec2 f = vec2(HX + 8.0 - abs(v_bp.x), 233.0 - abs(v_bp.z));
        float frame = min(min(abs(f.x - 22.0), abs(f.y - 22.0)), min(abs(f.x - 28.0), abs(f.y - 28.0)));
        float inFrame = step(21.0, min(f.x, f.y));
        if (v_bp.y < -6.9) albedo = mix(albedo, vec3(0.95, 0.72, 0.30), (1.0 - smoothstep(0.7, 1.1, frame)) * inFrame);
        if (dot(n, V) < 0.0) n = -n;
    }
    o_col = vec4(fogged(lit(albedo, n, ao, sh, 0.0, 0.5, 0.0) + glow, v_wp), 1.0);
}`;
    const SCREEN_VS = `#version 300 es
out vec2 v_uv;
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    v_uv = p;
    gl_Position = vec4(p * 2.0 - 1.0, 1.0, 1.0);
}`;
    const SKY_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec3 u_fwd, u_right, u_up, u_zenith, u_horizon, u_sunDir, u_sunCol;
uniform float u_night, u_time;
out vec4 o_col;
float hash31(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 7.1) + 0.125 * vnoise(p * 4.01 + 3.7) + 0.0625 * vnoise(p * 8.07 + 1.3); }
// Clouds cut in paper: sheets stacked on each other, each one a step lighter. What it covers in a, its tone in rgb
vec4 clouds(vec3 d, float scale, float seed, float cover) {
    vec2 p = d.xz / (d.y + 0.22) * scale + vec2(u_time * 0.012 + seed, seed * 1.7);
    float n = fbm(p) - cover, w = fwidth(n) * 1.5 + 0.002;
    float sheets = smoothstep(0.0, w, n) + smoothstep(0.0, w, n - 0.07) + smoothstep(0.0, w, n - 0.15);
    // (the sheet under casts a little shadow on the sky, away from the sun)
    return vec4(vec3(0.74 + 0.087 * sheets), min(sheets, 1.0) * smoothstep(0.03, 0.14, d.y));
}
void main() {
    vec2 ndc = v_uv * 2.0 - 1.0;
    vec3 d = normalize(u_fwd + ndc.x * u_right + ndc.y * u_up);
    float h = max(d.y, 0.0);
    vec3 col = mix(u_horizon, u_zenith, pow(h, 0.45));
    float sd = max(dot(d, u_sunDir), 0.0);
    // The sun, or the moon, and the glow around it
    col += u_sunCol * (pow(sd, 10.0) * 0.10 + pow(sd, 90.0) * 0.5 + smoothstep(0.99965, 0.9998, sd) * mix(14.0, 60.0, u_night));
    // Stars
    vec3 q = d * 260.0, c = floor(q);
    float s = hash31(c);
    float star = step(0.9972, s) * smoothstep(0.75, 0.2, length(fract(q) - 0.5)) * (0.6 + 0.4 * sin(u_time * (1.0 + s * 40.0) + s * 900.0));
    col += vec3(0.8, 0.85, 1.0) * star * 2.2 * u_night * smoothstep(0.0, 0.25, d.y);
    if (d.y > 0.03) {
        vec3 light = (u_zenith + u_horizon) * 0.85 + u_sunCol * (0.16 + 0.5 * pow(sd, 6.0)) * (1.0 - u_night);
        vec4 far = clouds(d, 1.1, 3.0, 0.60), near = clouds(d, 0.55, 11.0, 0.63);
        col = mix(col, far.rgb * light * 0.9, far.a * (0.85 - 0.45 * u_night));
        col = mix(col, near.rgb * light, near.a * (0.92 - 0.5 * u_night));
    }
    o_col = vec4(col, 1.0);
}`;
    const LANTERN_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=2) in vec4 a_uvm;
layout(location=3) in vec4 i_a;
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform float u_time, u_fogK;
uniform vec3 u_fogCol;
out vec3 v_col;
out vec3 v_wp;
out vec3 v_sheet;
void main() {
    // (where the point is on the paper of its side, and which lantern it is)
    v_sheet = vec3(a_uvm.x / max(a_uvm.y, 1e-4), a_pos.y + 0.5, i_a.z);
    // x, z, a seed, the time it leaves the street
    float age = u_time - i_a.w, seed = i_a.z;
    float speed = 5.0 + 9.0 * fract(seed * 7.31);
    float y = 0.9 + speed * (age - (1.0 - exp(-age * 1.1)) / 1.1) + pow(max(u_time - 39.5, 0.0), 2.0) * (2.0 + 7.0 * fract(seed * 5.9));
    // The wind takes each one its own way
    vec3 c = vec3(i_a.x + sin(age * 0.45 + seed * 40.0) * 2.5 + age * (1.1 + (fract(seed * 13.1) - 0.5) * 5.0), y,
                  i_a.y + cos(age * 0.38 + seed * 23.0) * 2.5 + age * (0.4 + (fract(seed * 17.9) - 0.5) * 5.0));
    float size = 1.2 + 0.9 * fract(seed * 3.7);
    float a = age * 0.4 + seed * 6.28, ca = cos(a), sa = sin(a);
    vec3 lp = vec3(a_pos.x * ca - a_pos.z * sa, a_pos.y * 1.35, a_pos.x * sa + a_pos.z * ca) * size * min(1.0, age * 2.0);
    v_wp = c + lp;
    float flick = 0.82 + 0.18 * sin(u_time * 9.0 + seed * 80.0) * sin(u_time * 5.3 + seed * 33.0);
    // Paper lit from inside: brighter near the flame, at the bottom
    float g = mix(9.0, 1.8, smoothstep(-0.5, 0.45, a_pos.y)) * (a_uvm.z > 0.5 ? 0.35 : 1.0);
    v_col = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.6, 0.25), fract(seed * 11.3)) * g * flick;
    gl_Position = age > 0.0 ? u_vp * vec4(v_wp, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
    const LANTERN_FS = `#version 300 es
precision highp float;
in vec3 v_col;
in vec3 v_wp;
in vec3 v_sheet;
uniform vec3 u_eye, u_fogCol;
uniform float u_fogK;
uniform sampler2D u_paper;
out vec4 o_col;
void main() {
    // Thin paper with a flame behind it: its fibers show, and the folds between its sides are darker
    vec4 pp = texture(u_paper, v_sheet.xy * vec2(0.23, 0.29) + v_sheet.z * 7.0);
    float folds = smoothstep(0.0, 0.11, min(v_sheet.x, 1.0 - v_sheet.x)) * smoothstep(0.0, 0.07, min(v_sheet.y, 1.0 - v_sheet.y));
    vec3 col = v_col * (1.5 - pp.w) * (0.8 + 0.4 * pp.z) * mix(0.5, 1.0, folds);
    o_col = vec4(mix(col, u_fogCol, 1.0 - exp(-length(v_wp - u_eye) * u_fogK * 0.5)), 1.0);
}`;
    const CRANE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_nrm;
layout(location=2) in vec4 a_uvm;
layout(location=3) in vec4 i_a;
uniform mat4 u_vp;
uniform float u_time, u_start;
out vec3 v_wp;
out vec3 v_n;
out float v_seed;
// Up from its roof, then into the flock that turns around the tower
vec3 path(float t, float t0, float seed) {
    float age = max(t - t0, 0.0);
    float R = 52.0 + 120.0 * fract(seed * 5.1);
    float th = atan(i_a.z, i_a.x) + 0.9 + age * 24.0 / R;
    float H = 26.0 + 95.0 * fract(seed * 4.3) + 6.0 * sin(t * 0.7 + seed * 30.0) + pow(max(t - 37.0, 0.0), 2.0) * (1.0 + 3.0 * fract(seed * 8.1));
    vec3 orbit = vec3(R * cos(th), H, R * sin(th));
    vec3 launch = i_a.xyz + vec3(sin(age * 1.7 + seed * 9.0) * 3.0 * min(age, 1.0), age * 7.0 + 0.6, cos(age * 1.7 + seed * 9.0) * 3.0 * min(age, 1.0));
    return mix(launch, orbit, smoothstep(0.0, 6.5, age));
}
void main() {
    float seed = i_a.w, t0 = u_start + fract(seed * 7.3) * 4.5 + length(i_a.xz) / 200.0;
    vec3 p0 = path(u_time, t0, seed), p1 = path(u_time + 0.08, t0, seed);
    vec3 f = normalize(p1 - p0), r = normalize(cross(f, vec3(0.0, 1.0, 0.0))), up = cross(r, f);
    // The wings beat, more at the tip; now and then it glides
    float w = a_uvm.y, beat = sin(u_time * (7.0 + 3.0 * fract(seed * 3.1)) + seed * 50.0) * smoothstep(-0.3, 0.3, sin(u_time * 0.9 + seed * 20.0) + 0.5);
    float ang = (0.25 + beat * 0.7) * abs(w);
    vec3 lp = a_pos;
    if (abs(w) > 0.01) { lp.y += abs(lp.z) * sin(ang); lp.z *= cos(ang); }
    float size = (0.8 + 0.7 * fract(seed * 9.7)) * min(1.0, (u_time - t0) * 3.0);
    v_wp = p0 + (f * lp.x + up * lp.y + r * lp.z) * size;
    v_n = f * a_nrm.x + up * a_nrm.y + r * a_nrm.z;
    v_seed = seed;
    gl_Position = u_time > t0 ? u_vp * vec4(v_wp, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
    const CRANE_FS = `#version 300 es
precision highp float;
in vec3 v_wp;
in vec3 v_n;
in float v_seed;
uniform vec3 u_eye, u_sunDir, u_sunCol, u_skyCol, u_bounceCol, u_fogCol;
uniform float u_fogK;
out vec4 o_col;
void main() {
    vec3 n = normalize(v_n), V = normalize(u_eye - v_wp);
    if (dot(n, V) < 0.0) n = -n;
    vec3 albedo = fract(v_seed * 31.7) < 0.07 ? vec3(0.93, 0.25, 0.14) : vec3(0.95, 0.93, 0.89);
    float nl = dot(n, u_sunDir);
    vec3 col = albedo * (u_sunCol * (max(nl, 0.0) + max(-nl, 0.0) * 0.35) + mix(u_bounceCol, u_skyCol, n.y * 0.5 + 0.5));
    o_col = vec4(mix(col, u_fogCol, 1.0 - exp(-length(v_wp - u_eye) * u_fogK)), 1.0);
}`;
    /* ------------------------------------------------------------------------------------- The film */
    const DOWN_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_px;
uniform float u_bright;
out vec4 o_col;
void main() {
    // 13 looks at the picture twice as big: a blur that doesn't flicker
    vec3 a = texture(u_tex, v_uv + u_px * vec2(-2.0, 2.0)).rgb, b = texture(u_tex, v_uv + u_px * vec2(0.0, 2.0)).rgb, c = texture(u_tex, v_uv + u_px * vec2(2.0, 2.0)).rgb;
    vec3 d = texture(u_tex, v_uv + u_px * vec2(-2.0, 0.0)).rgb, e = texture(u_tex, v_uv).rgb, f = texture(u_tex, v_uv + u_px * vec2(2.0, 0.0)).rgb;
    vec3 g = texture(u_tex, v_uv + u_px * vec2(-2.0, -2.0)).rgb, h = texture(u_tex, v_uv + u_px * vec2(0.0, -2.0)).rgb, i = texture(u_tex, v_uv + u_px * vec2(2.0, -2.0)).rgb;
    vec3 j = texture(u_tex, v_uv + u_px * vec2(-1.0, 1.0)).rgb, k = texture(u_tex, v_uv + u_px * vec2(1.0, 1.0)).rgb;
    vec3 l = texture(u_tex, v_uv + u_px * vec2(-1.0, -1.0)).rgb, m = texture(u_tex, v_uv + u_px * vec2(1.0, -1.0)).rgb;
    vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    if (u_bright > 0.0) {
        // Only what is brighter than paper in the sun glows
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= smoothstep(u_bright, u_bright * 3.0, lum);
        col = min(col, vec3(40.0));
    }
    o_col = vec4(col, 1.0);
}`;
    // The scene at one pixel per point, for the blurs: they are then as wide on every display, and cost the same
    const POINT_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_px;
out vec4 o_col;
void main() {
    vec2 q = u_px * 0.25;
    o_col = vec4((texture(u_tex, v_uv + q).rgb + texture(u_tex, v_uv - q).rgb + texture(u_tex, v_uv + vec2(q.x, -q.y)).rgb + texture(u_tex, v_uv + vec2(-q.x, q.y)).rgb) * 0.25, 1.0);
}`;
    const UP_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex, u_add;
uniform vec2 u_px;
out vec4 o_col;
void main() {
    vec3 s = texture(u_tex, v_uv).rgb * 4.0;
    s += (texture(u_tex, v_uv + u_px * vec2(1.0, 0.0)).rgb + texture(u_tex, v_uv + u_px * vec2(-1.0, 0.0)).rgb + texture(u_tex, v_uv + u_px * vec2(0.0, 1.0)).rgb + texture(u_tex, v_uv + u_px * vec2(0.0, -1.0)).rgb) * 2.0;
    s += texture(u_tex, v_uv + u_px).rgb + texture(u_tex, v_uv - u_px).rgb + texture(u_tex, v_uv + u_px * vec2(1.0, -1.0)).rgb + texture(u_tex, v_uv + u_px * vec2(-1.0, 1.0)).rgb;
    o_col = vec4(s / 16.0 + texture(u_add, v_uv).rgb, 1.0);
}`;
    const FILM_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_scene, u_depth, u_half, u_quarter, u_bloom;
uniform float u_ratio;       // pixels per point
uniform float u_exposure, u_focus, u_aperture, u_near, u_far, u_kick, u_seed, u_fade, u_aspect, u_rays;
uniform vec2 u_sunUv;
uniform vec3 u_rayCol;
out vec4 o_col;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
    // (a grain is a point wide, whatever the pixels of the display)
    vec2 c = v_uv - 0.5, grain = floor(gl_FragCoord.xy / u_ratio) + 0.5;
    float r2 = dot(c * vec2(u_aspect, 1.0), c * vec2(u_aspect, 1.0));
    // The lens: colors part towards the corners, more for a moment after a blow
    vec2 off = c * (r2 * 0.0035 + u_kick * 0.012);
    vec3 col = vec3(texture(u_scene, v_uv + off).r, texture(u_scene, v_uv).g, texture(u_scene, v_uv - off).b);
    // What is not at the distance the lens is set to is a smaller, blurred picture
    float z = texture(u_depth, v_uv).r * 2.0 - 1.0;
    float dist = 2.0 * u_near * u_far / (u_far + u_near - z * (u_far - u_near));
    float coc = clamp(abs(1.0 / u_focus - 1.0 / dist) * u_aperture * 34.0, 0.0, 1.0);
    col = mix(col, texture(u_half, v_uv).rgb, smoothstep(0.0, 0.45, coc));
    col = mix(col, texture(u_quarter, v_uv).rgb, smoothstep(0.4, 1.0, coc));
    col += texture(u_bloom, v_uv).rgb * 0.22;
    // The air: the light of a low sun comes through what stands before it, in shafts. From each point towards
    // the sun, how much of the sky around the sun is seen
    if (u_rays > 0.0) {
        vec2 to = u_sunUv - v_uv;
        float len = length(to * vec2(u_aspect, 1.0)), acc = 0.0, j = rnd(grain + u_seed * 0.37);
        vec2 st = to * min(1.0, 1.1 / max(len, 0.0001)) / 28.0;
        for (int i = 0; i < 28; i++) {
            vec2 q = v_uv + st * (float(i) + j), e = (q - u_sunUv) * vec2(u_aspect, 1.0);
            float sky = (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) ? 1.0 : step(0.99999, texture(u_depth, q).r);
            acc += sky * exp(-dot(e, e) * 9.0);
        }
        col += u_rayCol * (acc / 28.0) * exp(-len * 1.3) * u_rays;
    }
    col = aces(col * u_exposure * (1.0 + 0.25 * u_kick));
    // The print: a little warmth in the lights, blue in the shadows
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, col * vec3(1.04, 1.0, 0.94), smoothstep(0.3, 0.9, lum));
    col = mix(col * vec3(0.93, 0.98, 1.08), col, smoothstep(0.0, 0.35, lum));
    col = pow(col, vec3(1.0 / 2.2));
    col *= 1.0 - smoothstep(0.12, 1.1, r2) * 0.55;
    col += (rnd(grain + u_seed) - 0.5) * 0.035;
    o_col = vec4(col * u_fade, 1.0);
}`;

    const R = Paper.gfx = {
        init(canvas) {
            this.canvas = canvas;
            const gl = this.gl = canvas.getContext("webgl2", { antialias: false, pixelRatio: window.devicePixelRatio || 1 });
            if (!gl) { Paper.log("no WebGL 2"); return false; }
            gl.getExtension("EXT_color_buffer_float");
            gl.getExtension("OES_texture_float_linear");
            const compile = (vs, fs, name) => {
                const p = gl.createProgram();
                for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
                    const s = gl.createShader(type);
                    gl.shaderSource(s, src); gl.compileShader(s);
                    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) Paper.log(name + (type == gl.VERTEX_SHADER ? " vertex" : " fragment") + " shader: " + gl.getShaderInfoLog(s));
                    gl.attachShader(p, s);
                }
                gl.linkProgram(p);
                if (!gl.getProgramParameter(p, gl.LINK_STATUS)) Paper.log(name + " link: " + gl.getProgramInfoLog(p));
                const locs = {};
                return { p, loc: (n) => n in locs ? locs[n] : (locs[n] = gl.getUniformLocation(p, n)) };
            };
            this.P = {
                piece: compile(PIECE_VS, PIECE_FS, "piece"), pieceDepth: compile(PIECE_VS, DEPTH_FS, "piece depth"),
                ground: compile(GROUND_VS, GROUND_FS, "ground"), groundDepth: compile(GROUND_VS, DEPTH_FS, "ground depth"),
                sky: compile(SCREEN_VS, SKY_FS, "sky"), lantern: compile(LANTERN_VS, LANTERN_FS, "lantern"), crane: compile(CRANE_VS, CRANE_FS, "crane"),
                down: compile(SCREEN_VS, DOWN_FS, "down"), point: compile(SCREEN_VS, POINT_FS, "point"), up: compile(SCREEN_VS, UP_FS, "up"), film: compile(SCREEN_VS, FILM_FS, "film")
            };

            /* The models and their copies */
            const city = this.city = Paper.buildCity();
            const buffer = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
            const batch = (model, copies, per) => {
                const vao = gl.createVertexArray();
                gl.bindVertexArray(vao);
                buffer(gl.ARRAY_BUFFER, new Float32Array(model.v));
                const stride = Paper.STRIDE * 4;
                gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
                gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
                gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
                // (where the card is cut, where it is folded)
                gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, stride, 40);
                gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 4, gl.FLOAT, false, stride, 56);
                buffer(gl.ARRAY_BUFFER, copies);
                for (let k = 0; k < per / 4; k++) {
                    gl.enableVertexAttribArray(3 + k); gl.vertexAttribPointer(3 + k, 4, gl.FLOAT, false, per * 4, k * 16);
                    gl.vertexAttribDivisor(3 + k, 1);
                }
                buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(model.i));
                gl.bindVertexArray(null);
                return { vao, count: model.i.length, copies: copies.length / per };
            };
            this.pieces = ["box", "house", "tower", "pyramid", "tree"].map((k) => batch(Paper.models[k], city[k], 12));
            const { hash } = Paper.fn, T = Paper.T;
            {
                // Lanterns leave from the streets, later far from the tower; a few early ones
                const N = 9000, d = new Float32Array(N * 4), lots = city.lots, n = lots.length / 2;
                for (let i = 0; i < N; i++) {
                    const k = Math.floor(hash(i * 1.37) * n), x = lots[k * 2] + (hash(i * 2.1) - 0.5) * 9, z = lots[k * 2 + 1] + (hash(i * 3.3) - 0.5) * 9;
                    d.set([x, z, hash(i * 0.91 + 4), T.lanterns + Math.hypot(x, z) / 110 + Math.pow(hash(i * 5.7), 1.6) * 8], i * 4);
                }
                this.lanterns = batch(Paper.models.lantern, d, 4);
            }
            {
                const N = 2200, d = new Float32Array(N * 4), roofs = city.roofs, n = roofs.length / 3;
                for (let i = 0; i < N; i++) {
                    const k = Math.floor(hash(i * 1.93 + 7) * n);
                    d.set([roofs[k * 3], roofs[k * 3 + 1], roofs[k * 3 + 2], hash(i * 0.77 + 2)], i * 4);
                }
                this.cranes = batch(Paper.models.crane, d, 4);
            }
            {
                /* The book and the table. A vertex: its place, its normal, what it is (0 a page, 1 the edge of the
                   pages, 2 the table, 3 the cover), and the page it turns with (-1, 0 for the table, 1) */
                const v = [], B = Paper.BOOK;
                const quad = (a, b, c, d, n, kind, side) => { for (const p of [a, b, c, a, c, d]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], kind, side); };
                const slab = (x0, x1, y0, y1, z0, z1, kind, side, top, bottom) => {
                    if (top >= 0) quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], top, side);
                    if (bottom >= 0) quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], bottom, side);
                    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], kind, side);
                    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], kind, side);
                    const xo = side > 0 ? x1 : x0;
                    quad([xo, y0, z1], [xo, y0, z0], [xo, y1, z0], [xo, y1, z1], [side, 0, 0], kind, side);
                };
                for (const s of [1, -1]) {
                    const x0 = s > 0 ? 0 : -B.HX, x1 = s > 0 ? B.HX : 0;
                    slab(x0, x1, -5, 0, -B.HZ, B.HZ, 1, s, 0, -1);
                    slab(s > 0 ? 0 : -B.HX - 8, s > 0 ? B.HX + 8 : 0, -7, -5, -B.HZ - 8, B.HZ + 8, 3, s, 3, 3);
                }
                quad([-6000, -7.05, 6000], [6000, -7.05, 6000], [6000, -7.05, -6000], [-6000, -7.05, -6000], [0, 1, 0], 2, 0);
                this.groundVao = gl.createVertexArray();
                gl.bindVertexArray(this.groundVao);
                buffer(gl.ARRAY_BUFFER, new Float32Array(v));
                gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
                gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 12);
                gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 28);
                gl.bindVertexArray(null);
                this.groundCount = v.length / 8;
            }
            this.emptyVao = gl.createVertexArray();

            // The map of the heights of the city
            this.heightTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, G.RGBA16F, city.MW, city.MH, 0, gl.RGBA, gl.FLOAT, city.map);
            for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
                gl.texParameteri(gl.TEXTURE_2D, k, val);

            /* The paper: one sheet of 512 texels, that repeats. Its fibers are drawn one by one (2600 strokes,
               most of them lighter than the pulp), over a grain; what leans is read from it, and how dense the
               sheet is from slower noise. Smaller copies of it are made for what is far (no grain flickers) */
            {
                const N = 512, h = new Float32Array(N * N), tone = new Float32Array(N * N), t0 = Date.now();
                let seed = 20261210;
                const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
                const at = (x, y) => ((y & (N - 1)) * N + (x & (N - 1)));
                for (let k = 0; k < 2600; k++) {
                    let x = rnd() * N, y = rnd() * N, a = rnd() * Math.PI * 2;
                    const len = 12 + 80 * rnd() * rnd(), bend = (rnd() - 0.5) * 0.07, amp = (rnd() < 0.82 ? 1 : -0.7) * (0.3 + 0.7 * rnd());
                    for (let q = 0; q < len; q += 0.5) {
                        const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, v = amp * Math.sin(Math.PI * q / len) * 0.5;
                        h[at(ix, iy)] += v * (1 - fx) * (1 - fy); h[at(ix + 1, iy)] += v * fx * (1 - fy);
                        h[at(ix, iy + 1)] += v * (1 - fx) * fy; h[at(ix + 1, iy + 1)] += v * fx * fy;
                        x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5; a += bend;
                    }
                }
                // (noise that repeats with the sheet: the values of a grid of p cells, smoothed between them)
                const lattice = (p, salt) => { const g = new Float32Array(p * p); for (let i = 0; i < p * p; i++) g[i] = hash(i * 0.731 + salt); return g; };
                const noise = (g, p, x, y) => {
                    const u = x * p / N, v = y * p / N, i = Math.floor(u), j = Math.floor(v);
                    let fu = u - i, fv = v - j; fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv);
                    const i1 = (i + 1) % p, j1 = (j + 1) % p;
                    return (g[j * p + i] * (1 - fu) + g[j * p + i1] * fu) * (1 - fv) + (g[j1 * p + i] * (1 - fu) + g[j1 * p + i1] * fu) * fv;
                };
                const g1 = lattice(96, 1.5), g2 = lattice(200, 7.3), c1 = lattice(5, 3.1), c2 = lattice(11, 9.7), c3 = lattice(23, 5.9);
                const px = new Uint8Array(N * N * 4), dense = new Float32Array(N * N);
                for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
                    const o = y * N + x;
                    // (a fiber is a little wider than a texel)
                    const f = (h[o] * 2 + h[at(x - 1, y)] + h[at(x + 1, y)] + h[at(x, y - 1)] + h[at(x, y + 1)]) / 6;
                    const grain = (noise(g1, 96, x, y) - 0.5) * 0.5 + (noise(g2, 200, x, y) - 0.5) * 0.35 + (hash(o * 0.618 + 2.2) - 0.5) * 0.2;
                    tone[o] = f * 1.7 + grain * 0.8;
                    dense[o] = 0.5 * noise(c1, 5, x, y) + 0.3 * noise(c2, 11, x, y) + 0.2 * noise(c3, 23, x, y) + f * 0.25;
                }
                for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
                    const o = y * N + x, clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
                    px[o * 4] = clamp(127.5 + (tone[at(x - 1, y)] - tone[at(x + 1, y)]) * 150);
                    px[o * 4 + 1] = clamp(127.5 + (tone[at(x, y - 1)] - tone[at(x, y + 1)]) * 150);
                    px[o * 4 + 2] = clamp(127.5 + tone[o] * 190);
                    px[o * 4 + 3] = clamp(255 * Math.max(0, Math.min(1, (dense[o] - 0.5) * 1.9 + 0.5)));
                }
                this.paperTex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, this.paperTex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
                gl.generateMipmap(gl.TEXTURE_2D);
                for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]])
                    gl.texParameteri(gl.TEXTURE_2D, k, val);
                // (sharp on what is seen at a low angle, the page from the street)
                const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
                if (aniso) gl.texParameterf(gl.TEXTURE_2D, 0x84fe, 8);
                Paper.log("paper: a sheet of " + N + " texels made in " + (Date.now() - t0) + " ms" + (aniso ? ", read 8 times along a slope" : ""));
            }

            // The shadows: one map, read in two ways (compared by the GPU, 4 texels at once; and as depths)
            this.depths = gl.createSampler();
            for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
                [G.TEXTURE_COMPARE_MODE, 0]]) gl.samplerParameteri(this.depths, k, val);
            this.shadowTex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
            gl.texStorage2D(gl.TEXTURE_2D, 1, G.DEPTH_COMPONENT24, SHADOW, SHADOW);
            for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
                [G.TEXTURE_COMPARE_MODE, G.COMPARE_REF_TO_TEXTURE], [G.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
            this.shadowFbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
            this.check("shadow");
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this.resize(canvas.width, canvas.height);
            Paper.pieceCount = city.count + this.lanterns.copies + this.cranes.copies;
            Paper.log("city: " + city.count + " pieces, " + this.lanterns.copies + " lanterns, " + this.cranes.copies + " cranes");
            return true;
        },
        check(name) {
            const gl = this.gl, s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (s != gl.FRAMEBUFFER_COMPLETE) Paper.log("framebuffer " + name + " is not complete: 0x" + s.toString(16));
        },
        /* A texture to draw in */
        target(w, h, depth) {
            const gl = this.gl, t = { w, h, fbo: gl.createFramebuffer(), tex: gl.createTexture() };
            gl.bindTexture(gl.TEXTURE_2D, t.tex);
            gl.texStorage2D(gl.TEXTURE_2D, 1, G.RGBA16F, w, h);
            for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
                gl.texParameteri(gl.TEXTURE_2D, k, val);
            gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
            if (depth) {
                t.depth = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, t.depth);
                gl.texStorage2D(gl.TEXTURE_2D, 1, G.DEPTH_COMPONENT24, w, h);
                for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
                    gl.texParameteri(gl.TEXTURE_2D, k, val);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth, 0);
            }
            this.check("target " + w + "x" + h);
            return t;
        },
        resize(w, h) {
            const gl = this.gl;
            if (!gl || (this.w == w && this.h == h)) return;
            if (this.canvas.width != w || this.canvas.height != h) { this.canvas.width = w; this.canvas.height = h; }
            for (const t of this.targets || []) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); if (t.depth) gl.deleteTexture(t.depth); }
            if (this.msaa) { gl.deleteFramebuffer(this.msaa.fbo); gl.deleteRenderbuffer(this.msaa.color); gl.deleteRenderbuffer(this.msaa.depth); }
            this.w = w; this.h = h;
            // The scene has the pixels of the display, what is blurred of it is in points
            const pw = this.pw = gl.drawingBufferWidth, ph = this.ph = gl.drawingBufferHeight;
            this.ratio = pw / w;
            const samples = Math.max(Math.min(2, Paper.samples), Math.round(Paper.samples / this.ratio));
            // The scene is drawn with 4 samples per pixel (2 when a point has several), then resolved in a texture the film reads
            const m = this.msaa = { fbo: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };
            gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
            gl.bindRenderbuffer(gl.RENDERBUFFER, m.color);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, G.RGBA16F, pw, ph);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, m.color);
            gl.bindRenderbuffer(gl.RENDERBUFFER, m.depth);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, G.DEPTH_COMPONENT24, pw, ph);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, m.depth);
            this.check("scene");
            this.scene = this.target(pw, ph, true);
            this.targets = [this.scene];
            this.points = this.scene;
            if (pw != w || ph != h) this.targets.push(this.points = this.target(w, h));
            // Half, quarter (the blurs of the depth of field), then the chain of the bloom
            let cw = w, ch = h;
            const smaller = () => { cw = Math.max(2, cw >> 1); ch = Math.max(2, ch >> 1); const t = this.target(cw, ch); this.targets.push(t); return t; };
            this.half = smaller(); this.quarter = smaller();
            cw = w; ch = h;
            this.downs = []; this.ups = [];
            for (let i = 0; i < 6; i++) this.downs.push(smaller());
            for (let i = 0; i < 5; i++) { const d = this.downs[i], t = this.target(d.w, d.h); this.targets.push(t); this.ups.push(t); }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        },

        frame(t) {
            const gl = this.gl;
            if (!gl) return;
            const S = Paper.state(t);
            // (the viewer may hold the camera, see stage.js)
            if (Paper.orbit) Paper.orbit.apply(S);
            const cam = S.cam, w = this.w, h = this.h, pw = this.pw, ph = this.ph, P = this.P;
            const sh = Paper.shake(t);
            const u3 = (p, n, a) => gl.uniform3f(p.loc(n), a[0], a[1], a[2]);
            const near = 0.4, far = 9000;
            // A blow of the piece shakes where the camera looks
            const reach = M.len(M.sub(cam.target, cam.eye)) * 0.0011;
            const view = M.lookAt(cam.eye, [cam.target[0] + sh.x * reach, cam.target[1] + sh.y * reach, cam.target[2]], [0, 1, 0]);
            const vp = M.mul(M.perspective(cam.fov * Math.PI / 180, w / h, near, far), view);

            // The sun looks at the part of the book the camera is on, from far away; its picture moves by whole texels
            const R0 = S.shadowR, c = S.shadowAt;
            const lv = M.lookAt(M.add(c, M.scale(S.sun, 1200)), c, Math.abs(S.sun[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
            const texel = 2 * R0 / SHADOW;
            lv[12] = Math.round(lv[12] / texel) * texel; lv[13] = Math.round(lv[13] / texel) * texel;
            const svp = M.mul(M.ortho(-R0, R0, -R0, R0, 500, 1900), lv);

            const book = (p) => { gl.uniform1f(p.loc("u_time"), t); gl.uniform1f(p.loc("u_fold"), S.fold); gl.uniform1f(p.loc("u_page"), S.page); };
            const drawPieces = () => {
                for (const b of this.pieces) { gl.bindVertexArray(b.vao); gl.drawElementsInstanced(gl.TRIANGLES, b.count, gl.UNSIGNED_SHORT, 0, b.copies); }
            };
            gl.disable(gl.BLEND);
            gl.disable(gl.CULL_FACE);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(true);

            /* 1. The shadows */
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
            gl.viewport(0, 0, SHADOW, SHADOW);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.colorMask(false, false, false, false);
            gl.useProgram(P.pieceDepth.p);
            gl.uniformMatrix4fv(P.pieceDepth.loc("u_vp"), false, svp);
            book(P.pieceDepth);
            drawPieces();
            gl.useProgram(P.groundDepth.p);
            gl.uniformMatrix4fv(P.groundDepth.loc("u_vp"), false, svp);
            book(P.groundDepth);
            gl.bindVertexArray(this.groundVao);
            gl.drawArrays(gl.TRIANGLES, 0, this.groundCount - 6);
            gl.colorMask(true, true, true, true);

            /* 2. The scene. First how far each pixel is (the same pieces, without color): then only what is seen
               is shaded, once, however many pieces stand behind each other */
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa.fbo);
            gl.viewport(0, 0, pw, ph);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.colorMask(false, false, false, false);
            gl.useProgram(P.groundDepth.p);
            gl.uniformMatrix4fv(P.groundDepth.loc("u_vp"), false, vp);
            gl.bindVertexArray(this.groundVao);
            gl.drawArrays(gl.TRIANGLES, 0, this.groundCount);
            gl.useProgram(P.pieceDepth.p);
            gl.uniformMatrix4fv(P.pieceDepth.loc("u_vp"), false, vp);
            drawPieces();
            gl.colorMask(true, true, true, true);
            const fogCol = [0, 1, 2].map((i) => (S.horizon[i] * 0.65 + S.zenith[i] * 0.35) * 0.75);
            const lightOf = (p) => {
                u3(p, "u_eye", cam.eye); u3(p, "u_sunDir", S.sun); u3(p, "u_sunCol", S.sunCol);
                u3(p, "u_skyCol", S.amb); u3(p, "u_bounceCol", S.bounce); u3(p, "u_fogCol", fogCol);
                gl.uniform1f(p.loc("u_night"), S.night); gl.uniform1f(p.loc("u_fogK"), S.fogK);
            };
            const world = (p) => {
                gl.useProgram(p.p);
                gl.uniformMatrix4fv(p.loc("u_vp"), false, vp);
                gl.uniformMatrix4fv(p.loc("u_shadowVp"), false, svp);
                book(p); lightOf(p);
                gl.uniform1f(p.loc("u_windows"), Paper.T.windows);
                gl.uniform1f(p.loc("u_ratio"), this.ratio);
                gl.uniform1f(p.loc("u_shadowTexel"), texel);
                gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(p.loc("u_shadow"), 0);
                gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.heightTex); gl.uniform1i(p.loc("u_height"), 1);
                gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.bindSampler(2, this.depths); gl.uniform1i(p.loc("u_shadowZ"), 2);
                gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.paperTex); gl.uniform1i(p.loc("u_paper"), 3);
            };
            // The sky, behind everything
            {
                const p = P.sky, f = M.norm(M.sub(cam.target, cam.eye)), r = M.norm(M.cross(f, [0, 1, 0])), u = M.cross(r, f);
                const ty = Math.tan(cam.fov * Math.PI / 360), tx = ty * w / h;
                gl.useProgram(p.p);
                gl.depthMask(false);
                u3(p, "u_fwd", f); u3(p, "u_right", M.scale(r, tx)); u3(p, "u_up", M.scale(u, ty));
                u3(p, "u_zenith", S.zenith); u3(p, "u_horizon", S.horizon);
                u3(p, "u_sunDir", S.sun); u3(p, "u_sunCol", S.sunCol);
                gl.uniform1f(p.loc("u_night"), S.night); gl.uniform1f(p.loc("u_time"), t);
                gl.bindVertexArray(this.emptyVao);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.depthMask(true);
            }
            world(P.ground);
            gl.bindVertexArray(this.groundVao);
            gl.drawArrays(gl.TRIANGLES, 0, this.groundCount);
            world(P.piece);
            drawPieces();
            if (t > Paper.T.cranes) {
                const p = P.crane;
                gl.useProgram(p.p);
                gl.uniformMatrix4fv(p.loc("u_vp"), false, vp);
                gl.uniform1f(p.loc("u_time"), t); gl.uniform1f(p.loc("u_start"), Paper.T.cranes);
                lightOf(p);
                gl.bindVertexArray(this.cranes.vao);
                gl.drawElementsInstanced(gl.TRIANGLES, this.cranes.count, gl.UNSIGNED_SHORT, 0, this.cranes.copies);
            }
            if (t > Paper.T.lanterns) {
                const p = P.lantern;
                gl.useProgram(p.p);
                gl.uniformMatrix4fv(p.loc("u_vp"), false, vp);
                gl.uniform1f(p.loc("u_time"), t);
                u3(p, "u_eye", cam.eye); u3(p, "u_fogCol", fogCol); gl.uniform1f(p.loc("u_fogK"), S.fogK);
                gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.paperTex); gl.uniform1i(p.loc("u_paper"), 3);
                gl.bindVertexArray(this.lanterns.vao);
                gl.drawElementsInstanced(gl.TRIANGLES, this.lanterns.count, gl.UNSIGNED_SHORT, 0, this.lanterns.copies);
            }
            gl.bindVertexArray(this.emptyVao);
            gl.bindSampler(2, null);

            /* 3. The film */
            gl.bindFramebuffer(G.READ_FRAMEBUFFER, this.msaa.fbo);
            gl.bindFramebuffer(G.DRAW_FRAMEBUFFER, this.scene.fbo);
            gl.blitFramebuffer(0, 0, pw, ph, 0, 0, pw, ph, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
            gl.disable(gl.DEPTH_TEST);
            gl.depthMask(false);
            const pass = (p, to, tex, tw, th) => {
                gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fbo : null);
                gl.viewport(0, 0, to ? to.w : pw, to ? to.h : ph);
                gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex.tex); gl.uniform1i(p.loc("u_tex"), 0);
                gl.uniform2f(p.loc("u_px"), 1 / tw, 1 / th);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            };
            if (this.points != this.scene) { gl.useProgram(P.point.p); pass(P.point, this.points, this.scene, w, h); }
            gl.useProgram(P.down.p);
            gl.uniform1f(P.down.loc("u_bright"), 0);
            pass(P.down, this.half, this.points, w, h);
            pass(P.down, this.quarter, this.half, this.half.w, this.half.h);
            gl.uniform1f(P.down.loc("u_bright"), 1.1 / S.exposure);
            pass(P.down, this.downs[0], this.points, w, h);
            gl.uniform1f(P.down.loc("u_bright"), 0);
            for (let i = 1; i < 6; i++) pass(P.down, this.downs[i], this.downs[i - 1], this.downs[i - 1].w, this.downs[i - 1].h);
            gl.useProgram(P.up.p);
            gl.uniform1i(P.up.loc("u_add"), 1);
            for (let i = 4; i >= 0; i--) {
                const from = i == 4 ? this.downs[5] : this.ups[i + 1];
                gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.downs[i].tex);
                pass(P.up, this.ups[i], from, from.w, from.h);
            }
            {
                const p = P.film;
                gl.useProgram(p.p);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.viewport(0, 0, pw, ph);
                [this.scene.tex, this.scene.depth, this.half.tex, this.quarter.tex, this.ups[0].tex].forEach((tex, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); });
                ["u_scene", "u_depth", "u_half", "u_quarter", "u_bloom"].forEach((n, i) => gl.uniform1i(p.loc(n), i));
                gl.uniform1f(p.loc("u_ratio"), this.ratio); gl.uniform1f(p.loc("u_exposure"), S.exposure); gl.uniform1f(p.loc("u_focus"), S.focus); gl.uniform1f(p.loc("u_aperture"), Paper.noDof ? 0 : S.aperture);
                gl.uniform1f(p.loc("u_near"), near); gl.uniform1f(p.loc("u_far"), far);
                gl.uniform1f(p.loc("u_kick"), sh.k); gl.uniform1f(p.loc("u_seed"), (t * 61.7) % 97);
                gl.uniform1f(p.loc("u_fade"), Paper.fn.smooth(t, 0, 1.2));
                gl.uniform1f(p.loc("u_aspect"), w / h);
                // Where the sun is in the picture, and how much its light shows in the air: when it is low, and ahead
                const sx = vp[0] * S.sun[0] + vp[4] * S.sun[1] + vp[8] * S.sun[2], sy = vp[1] * S.sun[0] + vp[5] * S.sun[1] + vp[9] * S.sun[2];
                const sw = vp[3] * S.sun[0] + vp[7] * S.sun[1] + vp[11] * S.sun[2];
                const sat = Paper.fn.sat, low = sat((S.el + 4) / 5) * (1 - sat((S.el - 6) / 14)) * (1 - S.night);
                const ahead = sw > 0.05 ? sat(2.2 - Math.max(Math.abs(sx / sw), Math.abs(sy / sw))) : 0;
                const top = Math.max(S.sunCol[0], S.sunCol[1], S.sunCol[2], 0.001);
                // (less in the evening, when the camera is high over the city)
                gl.uniform1f(p.loc("u_rays"), sw > 0.05 ? low * ahead * (t > 20 ? 0.5 : 1) : 0);
                gl.uniform2f(p.loc("u_sunUv"), sw > 0.05 ? sx / sw * 0.5 + 0.5 : 0, sw > 0.05 ? sy / sw * 0.5 + 0.5 : 0);
                gl.uniform3f(p.loc("u_rayCol"), 1.5 * S.sunCol[0] / top, 1.5 * S.sunCol[1] / top, 1.5 * S.sunCol[2] / top);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
            gl.activeTexture(gl.TEXTURE0);
            gl.depthMask(true);
        }
    };
    Paper.samples = 4;
})();
