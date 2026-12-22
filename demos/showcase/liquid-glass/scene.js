/*
 * The GL part of Liquid Glass, all in one WebGL context:
 *   1. the scene (raymarched iridescent metaballs over a neon grid, under a sunset) is drawn in a texture
 *   2. a full screen pass draws the texture and, over it, the glass panels: each pixel inside a panel reads
 *      the scene bent by the bevel of the glass (refraction), blurred, split by color (dispersion), tinted,
 *      with a specular rim, a sheen and a soft shadow under the panel
 *   3. the shards of shattered panels: triangles drawn with the same glass, refracting the scene
 */
"use strict";

const FULL_VS = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const SCENE_FS = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;

float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

float blobs(vec3 p) {
    float t = u_time;
    float d = 1e5;
    for (int i = 0; i < 6; i++) {
        float f = float(i);
        vec3 c = vec3(sin(t * (0.31 + f * 0.07) + f * 1.7) * 1.9,
                      0.15 + sin(t * (0.43 + f * 0.05) + f * 2.3) * 0.75,
                      cos(t * (0.27 + f * 0.06) + f * 0.9) * 1.1);
        d = smin(d, length(p - c) - (0.42 + 0.12 * sin(f * 3.1)), 0.7);
    }
    return d;
}

vec3 normalAt(vec3 p) {
    const vec2 e = vec2(0.002, -0.002);
    return normalize(e.xyy * blobs(p + e.xyy) + e.yyx * blobs(p + e.yyx) + e.yxy * blobs(p + e.yxy) + e.xxx * blobs(p + e.xxx));
}

vec3 sky(vec3 rd) {
    float y = rd.y;
    vec3 col = mix(vec3(1.0, 0.42, 0.18), vec3(0.75, 0.12, 0.45), smoothstep(-0.02, 0.18, y));
    col = mix(col, vec3(0.06, 0.02, 0.16), smoothstep(0.15, 0.7, y));
    vec3 sd = normalize(vec3(0.0, 0.1, 1.0));
    float s = max(dot(rd, sd), 0.0);
    // The sun, cut by bands
    float disc = smoothstep(0.9965, 0.998, s);
    float bands = step(0.5, fract((rd.y - 0.1) * 60.0)) + step(0.13, rd.y);
    col = mix(col, vec3(1.0, 0.85, 0.45), disc * clamp(bands, 0.0, 1.0));
    col += vec3(1.0, 0.4, 0.3) * pow(s, 30.0) * 0.6;
    return col;
}

vec3 iridescent(vec3 p, vec3 n, vec3 rd) {
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    vec3 film = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + fres * 1.3 + n.y * 0.4 + u_time * 0.04));
    vec3 l = normalize(vec3(-0.5, 0.8, -0.4));
    float diff = max(dot(n, l), 0.0);
    float spec = pow(max(dot(reflect(rd, n), l), 0.0), 60.0);
    vec3 env = sky(reflect(rd, n));
    return film * (0.15 + 0.6 * diff) + env * (0.25 + 0.75 * fres) + spec * 1.5;
}

vec3 grid(vec3 p, float dist) {
    vec2 g = abs(fract(p.xz * 0.5 + vec2(0.0, u_time * 0.15)) - 0.5);
    float line = smoothstep(0.03 + dist * 0.002, 0.0, min(g.x, g.y));
    vec3 c = mix(vec3(0.1, 0.9, 1.0), vec3(1.0, 0.2, 0.8), 0.5 + 0.5 * sin(p.x * 0.3 + u_time * 0.5));
    return c * line * exp(-dist * 0.06);
}

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
    float t = u_time;
    vec3 ro = vec3(sin(t * 0.11) * 0.8, 0.5 + sin(t * 0.17) * 0.15, -5.5);
    vec3 ta = vec3(0.0, 0.05, 0.0);
    vec3 cw = normalize(ta - ro), cu = normalize(cross(vec3(0.0, 1.0, 0.0), cw)), cv = cross(cw, cu);
    vec3 rd = normalize(uv.x * cu + uv.y * cv + 1.6 * cw);

    float tt = 0.0;
    bool hit = false;
    for (int i = 0; i < 90; i++) {
        float d = blobs(ro + rd * tt);
        if (d < 0.001) { hit = true; break; }
        tt += d;
        if (tt > 20.0) break;
    }
    float floorY = -1.25;
    float tf = rd.y < 0.0 ? (floorY - ro.y) / rd.y : 1e5;

    vec3 col;
    if (hit && tt < tf) {
        vec3 p = ro + rd * tt;
        col = iridescent(p, normalAt(p), rd);
    } else if (tf < 1e4) {
        vec3 p = ro + rd * tf;
        // The floor: dark mirror with a neon grid, reflecting the blobs
        vec3 rr = reflect(rd, vec3(0.0, 1.0, 0.0));
        vec3 refl = sky(rr);
        float t2 = 0.02;
        for (int i = 0; i < 48; i++) {
            float d = blobs(p + rr * t2);
            if (d < 0.002) { vec3 q = p + rr * t2; refl = iridescent(q, normalAt(q), rr); break; }
            t2 += d;
            if (t2 > 12.0) break;
        }
        float fres = 0.25 + 0.75 * pow(1.0 - max(-rd.y, 0.0), 4.0);
        col = refl * fres * 0.75 + grid(p, tf);
        col = mix(col, sky(vec3(rd.x, 0.02, rd.z)), smoothstep(10.0, 40.0, tf));
    } else {
        col = sky(rd);
    }

    col = col / (1.0 + col * 0.25);
    vec2 q = gl_FragCoord.xy / u_res;
    col *= 0.55 + 0.45 * pow(16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y), 0.2);
    gl_FragColor = vec4(col, 1.0);
}
`;

const PANELS = 4;

const GLASS_FS = `
precision highp float;
uniform sampler2D u_scene;
uniform vec2 u_res;      // device pixels
uniform float u_scale;   // device pixels per CSS pixel
uniform float u_time;
uniform vec4 u_rect[${PANELS}];   // x, y, w, h (CSS pixels, from the top left)
uniform vec4 u_par[${PANELS}];    // radius, visibility, velocity x, velocity y

float sdBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec3 scene(vec2 css) {
    vec2 uv = vec2(css.x * u_scale, u_res.y - css.y * u_scale) / u_res;
    return texture2D(u_scene, uv).rgb;
}

void main() {
    vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_scale;
    vec3 col = scene(p);

    for (int i = 0; i < ${PANELS}; i++) {
        vec4 r = u_rect[i];
        vec4 par = u_par[i];
        float vis = par.y;
        if (vis <= 0.001) continue;
        vec2 c = r.xy + r.zw * 0.5;
        vec2 hb = r.zw * 0.5;
        float rad = par.x;

        // Soft shadow below the panel
        float ds = sdBox(p - c - vec2(0.0, 14.0), hb, rad);
        col *= 1.0 - 0.38 * vis * exp(-max(ds, 0.0) / 22.0) * step(0.0, ds + 30.0);

        float d = sdBox(p - c, hb, rad);
        if (d * u_scale > 0.5) continue;

        // The bevel: a rounded profile over the 28 pixels of the edge
        float band = 28.0;
        float k = clamp(-d / band, 0.0, 1.0);
        float slope = (1.0 - k) / sqrt(max(1.0 - (1.0 - k) * (1.0 - k), 0.02));
        vec2 e = vec2(1.0, 0.0);
        vec2 g = normalize(vec2(sdBox(p - c + e.xy, hb, rad) - sdBox(p - c - e.xy, hb, rad),
                                sdBox(p - c + e.yx, hb, rad) - sdBox(p - c - e.yx, hb, rad)) + 1e-5);
        vec2 vel = par.zw;
        // Refraction: the edge bends strongly inwards, the face magnifies a little, motion makes it wobble
        vec2 off = -g * min(slope, 6.0) * 15.0 * (1.0 - k * 0.6);
        off += (c - p) * 0.11;
        off += vel * 0.03 * sin(p.y * 0.05 + u_time * 8.0);

        // Frosted blur with chromatic dispersion: 9 taps, each channel bent a bit more than the previous one
        vec3 acc = vec3(0.0);
        for (int j = 0; j < 9; j++) {
            float a = float(j) * 2.39996;
            float rr = sqrt(float(j) / 9.0) * 3.5;
            vec2 o = vec2(cos(a), sin(a)) * rr;
            acc.r += scene(p + off * 1.00 + o).r;
            acc.g += scene(p + off * 1.15 + o).g;
            acc.b += scene(p + off * 1.32 + o).b;
        }
        vec3 glass = acc / 9.0;

        // Tint, brightness, specular rim lit from the top left, a thin border and a moving sheen
        glass = glass * 0.92 + vec3(0.06, 0.07, 0.09);
        vec2 light = normalize(vec2(-0.6, -0.8));
        float rim = pow(max(dot(-g, light) * 0.5 + 0.5, 0.0), 6.0) * pow(1.0 - k, 3.0);
        float rimDark = pow(max(dot(g, light) * 0.5 + 0.5, 0.0), 6.0) * pow(1.0 - k, 3.0);
        glass += vec3(1.0) * rim * 0.9;
        glass *= 1.0 - rimDark * 0.25;
        glass += vec3(1.0) * exp(-abs(d + 0.8) * 1.2) * 0.35;
        float sheen = (p.x - r.x) + (p.y - r.y) * 0.6 - mod(u_time * 260.0, r.z * 3.0 + 600.0) + 300.0;
        glass += vec3(1.0) * exp(-sheen * sheen / 3000.0) * 0.06;

        float inside = clamp(0.5 - d * u_scale, 0.0, 1.0) * vis;
        col = mix(col, glass, inside);
    }

    gl_FragColor = vec4(col, 1.0);
}
`;

const SHARD_VS = `
attribute vec2 a_pos;     // CSS pixels
attribute vec3 a_glass;   // refraction direction (xy), opacity
uniform vec2 u_css;       // size of the window in CSS pixels
varying vec3 v_glass;
void main() {
    v_glass = a_glass;
    gl_Position = vec4(a_pos.x / u_css.x * 2.0 - 1.0, 1.0 - a_pos.y / u_css.y * 2.0, 0.0, 1.0);
}
`;

const SHARD_FS = `
precision highp float;
uniform sampler2D u_scene;
uniform vec2 u_res;
varying vec3 v_glass;
void main() {
    vec2 uv = gl_FragCoord.xy / u_res;
    vec2 off = v_glass.xy * 0.06;
    vec3 c = vec3(texture2D(u_scene, uv + off).r, texture2D(u_scene, uv + off * 1.15).g, texture2D(u_scene, uv + off * 1.3).b);
    c = c * 0.95 + vec3(0.05, 0.06, 0.08) + pow(max(v_glass.x, 0.0), 3.0) * 0.6;
    gl_FragColor = vec4(c, v_glass.z);
}
`;

class GlassScene {
    constructor(parent, w, h) {
        this.canvas = new Canvas(w, h);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        parent.add(this.canvas);
        const gl = this.gl = this.canvas.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });
        this.scene = this.program(FULL_VS, SCENE_FS, ["u_res", "u_time"]);
        this.glass = this.program(FULL_VS, GLASS_FS, ["u_scene", "u_res", "u_scale", "u_time", "u_rect", "u_par"]);
        this.shard = this.program(SHARD_VS, SHARD_FS, ["u_scene", "u_res", "u_css"]);
        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        this.shardBuffer = gl.createBuffer();
        this.fbo = gl.createFramebuffer();
        this.tex = null;
        this.resize(w, h);
    }

    program(vs, fs, uniforms) {
        const gl = this.gl, p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[liquid-glass] shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[liquid-glass] link: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
        return { p, u, pos: gl.getAttribLocation(p, "a_pos"), glass: gl.getAttribLocation(p, "a_glass") };
    }

    resize(w, h) {
        const gl = this.gl;
        this.canvas.width = w;
        this.canvas.height = h;
        // w and h are points, rw and rh the pixels of the drawing buffer
        this.w = w; this.h = h;
        this.rw = gl.drawingBufferWidth; this.rh = gl.drawingBufferHeight;
        // The texture of the scene, the size of the drawing buffer
        if (this.tex) gl.deleteTexture(this.tex);
        this.tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.rw, this.rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
        // nidium has no checkFramebufferStatus() yet
        if (gl.checkFramebufferStatus) {
            const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (status != gl.FRAMEBUFFER_COMPLETE) console.log("[liquid-glass] framebuffer status " + status);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    quadPass(prog) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(prog.pos);
        gl.vertexAttribPointer(prog.pos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(prog.pos);
    }

    // panels: [{x, y, w, h, radius, vis, vx, vy}], shards: Float32Array of (x, y, gx, gy, alpha) per vertex
    frame(t, panels, shards, shardCount) {
        const gl = this.gl;
        gl.disable(gl.BLEND);

        // 1. The scene, in the texture
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.viewport(0, 0, this.rw, this.rh);
        gl.useProgram(this.scene.p);
        gl.uniform2f(this.scene.u.u_res, this.rw, this.rh);
        gl.uniform1f(this.scene.u.u_time, t);
        this.quadPass(this.scene);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.rw, this.rh);

        // 2. The scene and the glass panels
        const rect = new Float32Array(PANELS * 4), par = new Float32Array(PANELS * 4);
        panels.forEach((p, i) => {
            rect.set([p.x, p.y, p.w, p.h], i * 4);
            par.set([p.radius, p.vis, p.vx, p.vy], i * 4);
        });
        gl.useProgram(this.glass.p);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        const u = this.glass.u;
        gl.uniform1i(u.u_scene, 0);
        gl.uniform2f(u.u_res, this.rw, this.rh);
        gl.uniform1f(u.u_scale, this.rw / this.w);
        gl.uniform1f(u.u_time, t);
        gl.uniform4fv(u.u_rect, rect);
        gl.uniform4fv(u.u_par, par);
        this.quadPass(this.glass);

        // 3. The shards
        if (shardCount > 0) {
            const s = this.shard;
            gl.enable(gl.BLEND);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
            gl.useProgram(s.p);
            gl.uniform1i(s.u.u_scene, 0);
            gl.uniform2f(s.u.u_res, this.rw, this.rh);
            gl.uniform2f(s.u.u_css, this.w, this.h);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.shardBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, shards.subarray(0, shardCount * 5), gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(s.pos);
            gl.enableVertexAttribArray(s.glass);
            gl.vertexAttribPointer(s.pos, 2, gl.FLOAT, false, 20, 0);
            gl.vertexAttribPointer(s.glass, 3, gl.FLOAT, false, 20, 8);
            gl.drawArrays(gl.TRIANGLES, 0, shardCount);
            gl.disableVertexAttribArray(s.pos);
            gl.disableVertexAttribArray(s.glass);
            gl.disable(gl.BLEND);
        }
    }
}
