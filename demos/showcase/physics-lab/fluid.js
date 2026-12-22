/*
 * 2D fluid: Stam's stable fluids on the GPU (WebGL). Advection, vorticity confinement, divergence, 24 Jacobi
 * iterations for the pressure and the projection are all fragment shader passes over small textures.
 * Velocity, curl and pressure live in float (else half float) textures when the driver can render to them; if not
 * (or with --packed) they are packed in RGBA8 textures as 16 bits per component (two channels each). Either way they are
 * read with NEAREST filtering and the velocity is interpolated by hand. The dye is a plain RGBA8 texture at twice the resolution.
 * Drag to stir the fluid and leave dye. The auto demo moves colored emitters along curves and a ball through the
 * flow; the "splash" event is fired when something is injected fast.
 */
"use strict";

(() => {
    const FULL_VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }
`;
    // 16 bit packing: value in [-R, R] to two 8 bit channels
    const HEAD = `
precision highp float;
varying vec2 v_uv;
uniform vec2 u_texel;
const float VR = 900.0;
const float CR = 600.0;
const float PR = 9000.0;
`;
    const PACKED = `
vec2 enc(float v, float R) {
    float s = floor(clamp(v / R * 0.5 + 0.5, 0.0, 1.0) * 65535.0 + 0.5);
    float hi = floor(s / 256.0);
    return vec2(hi, s - hi * 256.0) / 255.0;
}
float dec(vec2 c, float R) { return ((c.x * 255.0 * 256.0 + c.y * 255.0) / 65535.0 - 0.5) * 2.0 * R; }
vec2 decV(vec4 c) { return vec2(dec(c.rg, VR), dec(c.ba, VR)); }
vec4 encV(vec2 v) { return vec4(enc(v.x, VR), enc(v.y, VR)); }
float decS(vec4 c, float R) { return dec(c.rg, R); }
vec4 encS(float v, float R) { return vec4(enc(v, R), 0.0, 1.0); }
`;
    // Float targets: the values are stored as they are
    const FLOATS = `
vec2 decV(vec4 c) { return c.rg; }
vec4 encV(vec2 v) { return vec4(v, 0.0, 1.0); }
float decS(vec4 c, float R) { return c.r; }
vec4 encS(float v, float R) { return vec4(v, 0.0, 0.0, 1.0); }
`;
    const BILERP = `
vec2 bilerpVel(sampler2D s, vec2 uv) {
    vec2 st = uv / u_texel - 0.5;
    vec2 i = floor(st);
    vec2 f = st - i;
    vec2 a = (i + 0.5) * u_texel;
    vec2 v00 = decV(texture2D(s, a));
    vec2 v10 = decV(texture2D(s, a + vec2(u_texel.x, 0.0)));
    vec2 v01 = decV(texture2D(s, a + vec2(0.0, u_texel.y)));
    vec2 v11 = decV(texture2D(s, a + u_texel));
    return mix(mix(v00, v10, f.x), mix(v01, v11, f.x), f.y);
}
`;

    const makeFS = (COMMON) => ({
        advectVel: COMMON + `
uniform sampler2D u_vel;
uniform float u_dt;
uniform float u_damp;
void main() {
    vec2 v = decV(texture2D(u_vel, v_uv));
    vec2 p = v_uv - u_dt * v * u_texel;
    gl_FragColor = encV(bilerpVel(u_vel, p) * u_damp);
}`,
        advectDye: COMMON + `
uniform sampler2D u_vel;
uniform sampler2D u_dye;
uniform float u_dt;
uniform float u_decay;
uniform float u_sub;
void main() {
    vec2 v = bilerpVel(u_vel, v_uv);
    vec3 c = texture2D(u_dye, v_uv - u_dt * v * u_texel).rgb;
    c = max(c * u_decay - u_sub, 0.0);
    gl_FragColor = vec4(c, 1.0);
}`,
        splatVel: COMMON + `
uniform sampler2D u_vel;
uniform vec2 u_point;
uniform vec2 u_force;
uniform float u_radius;
uniform float u_aspect;
void main() {
    vec2 d = v_uv - u_point;
    d.x *= u_aspect;
    float g = exp(-dot(d, d) / u_radius);
    vec2 v = decV(texture2D(u_vel, v_uv)) + u_force * g;
    gl_FragColor = encV(v);
}`,
        splatDye: COMMON + `
uniform sampler2D u_dye;
uniform vec2 u_point;
uniform vec3 u_color;
uniform float u_radius;
uniform float u_aspect;
void main() {
    vec2 d = v_uv - u_point;
    d.x *= u_aspect;
    float g = exp(-dot(d, d) / u_radius);
    gl_FragColor = vec4(texture2D(u_dye, v_uv).rgb + u_color * g, 1.0);
}`,
        curl: COMMON + `
uniform sampler2D u_vel;
void main() {
    float L = decV(texture2D(u_vel, v_uv - vec2(u_texel.x, 0.0))).y;
    float R = decV(texture2D(u_vel, v_uv + vec2(u_texel.x, 0.0))).y;
    float T = decV(texture2D(u_vel, v_uv + vec2(0.0, u_texel.y))).x;
    float B = decV(texture2D(u_vel, v_uv - vec2(0.0, u_texel.y))).x;
    gl_FragColor = encS(0.5 * (R - L - T + B), CR);
}`,
        vorticity: COMMON + `
uniform sampler2D u_vel;
uniform sampler2D u_curl;
uniform float u_conf;
uniform float u_dt;
void main() {
    float L = decS(texture2D(u_curl, v_uv - vec2(u_texel.x, 0.0)), CR);
    float R = decS(texture2D(u_curl, v_uv + vec2(u_texel.x, 0.0)), CR);
    float T = decS(texture2D(u_curl, v_uv + vec2(0.0, u_texel.y)), CR);
    float B = decS(texture2D(u_curl, v_uv - vec2(0.0, u_texel.y)), CR);
    float C = decS(texture2D(u_curl, v_uv), CR);
    vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
    force /= length(force) + 0.0001;
    force *= u_conf * C;
    force.y *= -1.0;
    vec2 v = decV(texture2D(u_vel, v_uv)) + force * u_dt;
    gl_FragColor = encV(v);
}`,
        divergence: COMMON + `
uniform sampler2D u_vel;
void main() {
    vec2 uvL = v_uv - vec2(u_texel.x, 0.0);
    vec2 uvR = v_uv + vec2(u_texel.x, 0.0);
    vec2 uvT = v_uv + vec2(0.0, u_texel.y);
    vec2 uvB = v_uv - vec2(0.0, u_texel.y);
    vec2 C = decV(texture2D(u_vel, v_uv));
    float L = decV(texture2D(u_vel, uvL)).x;
    float R = decV(texture2D(u_vel, uvR)).x;
    float T = decV(texture2D(u_vel, uvT)).y;
    float B = decV(texture2D(u_vel, uvB)).y;
    if (uvL.x < 0.0) L = -C.x;
    if (uvR.x > 1.0) R = -C.x;
    if (uvT.y > 1.0) T = -C.y;
    if (uvB.y < 0.0) B = -C.y;
    gl_FragColor = encS(0.5 * (R - L + T - B), CR);
}`,
        pressure: COMMON + `
uniform sampler2D u_p;
uniform sampler2D u_div;
void main() {
    float L = decS(texture2D(u_p, v_uv - vec2(u_texel.x, 0.0)), PR);
    float R = decS(texture2D(u_p, v_uv + vec2(u_texel.x, 0.0)), PR);
    float T = decS(texture2D(u_p, v_uv + vec2(0.0, u_texel.y)), PR);
    float B = decS(texture2D(u_p, v_uv - vec2(0.0, u_texel.y)), PR);
    float d = decS(texture2D(u_div, v_uv), CR);
    gl_FragColor = encS((L + R + B + T - d) * 0.25, PR);
}`,
        scale: COMMON + `
uniform sampler2D u_p;
uniform float u_k;
void main() { gl_FragColor = encS(decS(texture2D(u_p, v_uv), PR) * u_k, PR); }`,
        gradient: COMMON + `
uniform sampler2D u_p;
uniform sampler2D u_vel;
uniform vec3 u_obs;
uniform vec2 u_obsVel;
uniform float u_aspect;
void main() {
    float L = decS(texture2D(u_p, v_uv - vec2(u_texel.x, 0.0)), PR);
    float R = decS(texture2D(u_p, v_uv + vec2(u_texel.x, 0.0)), PR);
    float T = decS(texture2D(u_p, v_uv + vec2(0.0, u_texel.y)), PR);
    float B = decS(texture2D(u_p, v_uv - vec2(0.0, u_texel.y)), PR);
    vec2 v = decV(texture2D(u_vel, v_uv)) - 0.5 * vec2(R - L, T - B);
    vec2 d = v_uv - u_obs.xy;
    d.x *= u_aspect;
    if (u_obs.z > 0.0 && length(d) < u_obs.z) v = u_obsVel;
    gl_FragColor = encV(v);
}`,
        render: COMMON + `
uniform sampler2D u_dye;
uniform vec2 u_res;
uniform vec3 u_obs;
uniform float u_aspect;
uniform float u_time;
float lum(vec2 uv) { vec3 c = texture2D(u_dye, uv).rgb; return dot(c, vec3(0.3, 0.55, 0.15)); }
void main() {
    vec2 uv = v_uv;
    vec2 px = 1.0 / u_res;
    vec3 d = texture2D(u_dye, uv).rgb;
    // A soft bloom: two rings of taps
    vec3 bloom = vec3(0.0);
    for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.785398;
        vec2 o = vec2(cos(a), sin(a));
        bloom += texture2D(u_dye, uv + o * px * 5.0).rgb * 0.6 + texture2D(u_dye, uv + o * px * 14.0).rgb * 0.4;
    }
    bloom /= 8.0;
    // Light from the gradient of the dye: it reads as a glossy liquid
    float l = lum(uv);
    vec2 g = vec2(lum(uv + vec2(px.x * 2.0, 0.0)) - lum(uv - vec2(px.x * 2.0, 0.0)), lum(uv + vec2(0.0, px.y * 2.0)) - lum(uv - vec2(0.0, px.y * 2.0)));
    vec3 n = normalize(vec3(-g * 5.0, 1.0));
    float spec = pow(max(dot(n, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 60.0);
    // Background: a deep gradient
    vec3 bg = mix(vec3(0.02, 0.025, 0.06), vec3(0.06, 0.04, 0.12), uv.y);
    vec3 col = bg + d * 1.35 + bloom * 0.55 + vec3(spec) * 0.5 * smoothstep(0.03, 0.3, l);
    // The ball
    vec2 od = uv - u_obs.xy;
    od.x *= u_aspect;
    float orad = u_obs.z;
    if (orad > 0.0) {
        float r = length(od);
        if (r < orad) {
            vec2 q = od / orad;
            float z = sqrt(max(1.0 - dot(q, q), 0.0));
            vec3 nn = vec3(q, z);
            float diff = max(dot(nn, normalize(vec3(-0.4, 0.5, 0.75))), 0.0);
            float sp = pow(max(dot(reflect(vec3(0.0, 0.0, -1.0), nn), normalize(vec3(-0.4, 0.5, 0.75))), 0.0), 40.0);
            col = vec3(0.12, 0.14, 0.22) + vec3(0.35, 0.45, 0.8) * diff + vec3(1.0) * sp * 0.9;
            col += bloom * 0.2;
        } else {
            col += vec3(0.3, 0.5, 1.0) * 0.5 * exp(-(r - orad) * 40.0);
        }
    }
    col = 1.0 - exp(-col * 1.25);
    // A vignette
    col *= 1.0 - 0.35 * pow(length(uv - 0.5) * 1.3, 2.0);
    gl_FragColor = vec4(col, 1.0);
}`
    });

    const st = { w: 0, h: 0, sw: 0, sh: 0, dw: 0, dh: 0, conf: 42, ball: true, iters: 24, canvas: null, gl: null, ready: false,
        px: -1, py: -1, down: false, t: 0, hue: 0, queue: [], bx: 0.5, by: 0.5, bvx: 0, bvy: 0, lastSplash: 0, frame: 0, demoPtr: null };
    let progs = {}, quad = null, vel = null, dye = null, prs = null, curlT = null, divT = null;

    function hsv(h, s, v) {
        const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
        switch (i % 6) { case 0: return [v, t, p]; case 1: return [q, v, p]; case 2: return [p, v, t]; case 3: return [p, q, v]; case 4: return [t, p, v]; default: return [v, p, q]; }
    }

    function target(gl, w, h, filter, packedField) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, packedField && st.fmt ? st.fmt : gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.viewport(0, 0, w, h);
        const z = packedField && st.fmt ? 0 : 0.5;
        gl.clearColor(z, z, z, z);   // 0.5 is a null value for the packed fields
        gl.clear(gl.COLOR_BUFFER_BIT);
        return { tex, fbo, w, h };
    }
    function pair(gl, w, h, filter, packedField) {
        const a = target(gl, w, h, filter, packedField), b = target(gl, w, h, filter, packedField);
        return { a, b, read() { return this.a; }, write() { return this.b; }, swap() { const t = this.a; this.a = this.b; this.b = t; } };
    }
    function clearTarget(gl, t, r, g, b) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.viewport(0, 0, t.w, t.h);
        gl.clearColor(r, g, b, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function program(gl, name, fs, uniforms) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, FULL_VS], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[fluid] " + name + " shader: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.bindAttribLocation(p, 0, "a_pos");
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[fluid] " + name + " link: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const n of ["u_texel", "u_res", ...uniforms]) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
    }

    function setup() {
        const gl = st.gl;
        const U = {
            advectVel: ["u_vel", "u_dt", "u_damp"], advectDye: ["u_vel", "u_dye", "u_dt", "u_decay", "u_sub"],
            splatVel: ["u_vel", "u_point", "u_force", "u_radius", "u_aspect"], splatDye: ["u_dye", "u_point", "u_color", "u_radius", "u_aspect"],
            curl: ["u_vel"], vorticity: ["u_vel", "u_curl", "u_conf", "u_dt"], divergence: ["u_vel"], pressure: ["u_p", "u_div"], scale: ["u_p", "u_k"],
            gradient: ["u_p", "u_vel", "u_obs", "u_obsVel", "u_aspect"], render: ["u_dye", "u_obs", "u_aspect", "u_time"]
        };
        progs = {};
        // Float render targets when the driver has them, else the packed RGBA8 ones
        st.mode = "packed"; st.fmt = null;
        const tryFmt = (ext, ctype, name) => {
            if (st.fmt || !gl.getExtension(ext)) return;
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, ctype, null);
            const f = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, f);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) == gl.FRAMEBUFFER_COMPLETE) { st.fmt = ctype; st.mode = name; }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(f); gl.deleteTexture(tex);
        };
        if (process.argv.indexOf("--packed") == -1) {
            if (gl.getExtension("OES_texture_float")) { gl.getExtension("WEBGL_color_buffer_float"); tryFmt("OES_texture_float", gl.FLOAT, "float32"); }
            if (!st.fmt && gl.getExtension("OES_texture_half_float")) { gl.getExtension("EXT_color_buffer_half_float"); tryFmt("OES_texture_half_float", 0x8D61, "half"); }
        }
        console.log("[fluid] targets: " + st.mode);
        const FS = makeFS(HEAD + (st.fmt ? FLOATS : PACKED) + BILERP);
        for (const k in FS) progs[k] = program(gl, k, FS[k], U[k]);
        quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.disable(gl.BLEND);
    }

    function alloc(w, h) {
        const gl = st.gl;
        st.sw = 400; st.sh = Math.max(64, Math.round(400 * h / w));
        st.dw = st.sw * 2; st.dh = st.sh * 2;
        vel = pair(gl, st.sw, st.sh, gl.NEAREST, true);
        prs = pair(gl, st.sw, st.sh, gl.NEAREST, true);
        dye = pair(gl, st.dw, st.dh, gl.LINEAR);
        curlT = target(gl, st.sw, st.sh, gl.NEAREST, true);
        divT = target(gl, st.sw, st.sh, gl.NEAREST, true);
        for (const t of [dye.a, dye.b]) clearTarget(gl, t, 0, 0, 0);
        st.ready = true;
    }

    // One pass: draw the quad into |out| with |prog|, textures in units 0.., then uniforms by |set|
    function pass(prog, out, tex, set) {
        const gl = st.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
        if (out) gl.viewport(0, 0, out.w, out.h); else gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.useProgram(prog.p);
        for (let i = 0; i < tex.length; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[i][0]); gl.uniform1i(prog.u[tex[i][1]], i); }
        gl.uniform2f(prog.u.u_texel, 1 / st.sw, 1 / st.sh);
        // (on the screen u_res is in points: the glow and the relief are as wide on every display)
        gl.uniform2f(prog.u.u_res, out ? out.w : st.w, out ? out.h : st.h);
        set && set(gl, prog.u);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function splat(x, y, fx, fy, color, radius) {
        const gl = st.gl, aspect = st.w / st.h;
        pass(progs.splatVel, vel.write(), [[vel.read().tex, "u_vel"]], (gl, u) => {
            gl.uniform2f(u.u_point, x, y); gl.uniform2f(u.u_force, fx, fy); gl.uniform1f(u.u_radius, radius); gl.uniform1f(u.u_aspect, aspect);
        });
        vel.swap();
        pass(progs.splatDye, dye.write(), [[dye.read().tex, "u_dye"]], (gl, u) => {
            gl.uniform2f(u.u_point, x, y); gl.uniform3f(u.u_color, color[0], color[1], color[2]); gl.uniform1f(u.u_radius, radius * 0.7); gl.uniform1f(u.u_aspect, aspect);
        });
        dye.swap();
    }
    // A queued splat in pixels of the view and px/s of velocity
    function inject(x, y, vx, vy, hue, power) {
        let speed = Math.hypot(vx, vy);
        st.flow = Math.max(st.flow || 0, speed);
        if (speed > 2500) { vx *= 2500 / speed; vy *= 2500 / speed; speed = 2500; }
        st.queue.push({ x: x / st.w, y: 1 - y / st.h, fx: vx * st.sw / st.w * 0.9, fy: -vy * st.sh / st.h * 0.9, c: hsv(hue, 0.85, 1).map((v) => v * 0.8 * power), r: 0.0003 * power + 0.0001 });
        if (speed > 700 && st.t - st.lastSplash > 0.12) {
            st.lastSplash = st.t;
            Lab.emit("splash", { x, y, speed, amount: Math.min(1, speed / 3000) });
        }
    }

    function sim(dt) {
        const gl = st.gl, aspect = st.w / st.h;
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        for (const s of st.queue) splat(s.x, s.y, s.fx, s.fy, s.c, s.r);
        st.queue.length = 0;
        // The ball moves through the flow
        const ov = [st.bvx * st.sw, st.bvy * st.sh];
        const obs = st.ball ? [st.bx, st.by, 0.075] : [0, 0, 0];
        // Vorticity
        pass(progs.curl, curlT, [[vel.read().tex, "u_vel"]]);
        pass(progs.vorticity, vel.write(), [[vel.read().tex, "u_vel"], [curlT.tex, "u_curl"]], (gl, u) => { gl.uniform1f(u.u_conf, st.conf); gl.uniform1f(u.u_dt, dt); });
        vel.swap();
        // Projection
        pass(progs.divergence, divT, [[vel.read().tex, "u_vel"]]);
        pass(progs.scale, prs.write(), [[prs.read().tex, "u_p"]], (gl, u) => gl.uniform1f(u.u_k, 0.8));
        prs.swap();
        for (let i = 0; i < st.iters; i++) {
            pass(progs.pressure, prs.write(), [[prs.read().tex, "u_p"], [divT.tex, "u_div"]]);
            prs.swap();
        }
        pass(progs.gradient, vel.write(), [[prs.read().tex, "u_p"], [vel.read().tex, "u_vel"]], (gl, u) => {
            gl.uniform3f(u.u_obs, obs[0], obs[1], obs[2]); gl.uniform2f(u.u_obsVel, ov[0], ov[1]); gl.uniform1f(u.u_aspect, aspect);
        });
        vel.swap();
        // Advection
        pass(progs.advectVel, vel.write(), [[vel.read().tex, "u_vel"]], (gl, u) => { gl.uniform1f(u.u_dt, dt); gl.uniform1f(u.u_damp, 0.9985); });
        vel.swap();
        const sub = st.frame % 3 == 0 ? 1.2 / 255 : 0;
        pass(progs.advectDye, dye.write(), [[vel.read().tex, "u_vel"], [dye.read().tex, "u_dye"]], (gl, u) => { gl.uniform1f(u.u_dt, dt); gl.uniform1f(u.u_decay, 0.995); gl.uniform1f(u.u_sub, sub); });
        dye.swap();
        // The picture
        pass(progs.render, null, [[dye.read().tex, "u_dye"]], (gl, u) => {
            gl.uniform3f(u.u_obs, obs[0], obs[1], obs[2]); gl.uniform1f(u.u_aspect, aspect); gl.uniform1f(u.u_time, st.t);
        });
    }

    function enter(view) {
        if (!st.canvas) {
            const c = new Canvas(800, 600);
            c.position = "relative"; c.left = 0; c.top = 0;
            st.canvas = c;
            st.gl = c.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });
            setup();
        }
        view.add(st.canvas);
    }
    function leave() { if (st.canvas && st.canvas.getParent()) st.canvas.getParent().remove(st.canvas); }
    function init(w, h) {
        st.w = w; st.h = h;
        st.canvas.width = w; st.canvas.height = h;
        st.gl.viewport(0, 0, st.gl.drawingBufferWidth, st.gl.drawingBufferHeight);
        alloc(w, h);
        st.t = 0; st.autoDone = {};
    }

    function render(dt) {
        if (!st.ready) return;
        st.frame++;
        sim(Math.min(dt, 1 / 30));
    }
    function step(dt) {
        st.t += 0;   // the physics runs once per frame in render()
    }

    // Colored emitters on Lissajous curves; every few seconds two jets collide in the middle
    function auto(t) {
        if (!st.ready) return;
        const w = st.w, h = st.h;
        const dt = 1 / 120;
        st.t = t;
        for (let k = 0; k < 3; k++) {
            const f = 0.17 + k * 0.09, ph = k * 2.1;
            const x = w * (0.5 + 0.38 * Math.sin(t * f * 2 + ph)), y = h * (0.5 + 0.34 * Math.sin(t * (f * 3.1) + ph * 1.7));
            const x2 = w * (0.5 + 0.38 * Math.sin((t + dt) * f * 2 + ph)), y2 = h * (0.5 + 0.34 * Math.sin((t + dt) * (f * 3.1) + ph * 1.7));
            const vx = (x2 - x) / dt, vy = (y2 - y) / dt;
            inject(x, y, vx, vy, (t * 0.05 + k * 0.33) % 1, 1);
            if (k == 0) st.demoPtr = { x, y };
        }
        // Jets
        const T = t % 9;
        if (T > 4 && T < 5.5) {
            inject(w * 0.08, h * 0.55, 1500, -150, 0.02, 1.7);
            inject(w * 0.92, h * 0.55, -1500, -150, 0.58, 1.7);
        }
        if (T > 7 && T < 8) inject(w * 0.5, h * 0.95, 0, -2400, 0.13, 2);
        // The ball
        const bx = 0.5 + 0.36 * Math.sin(t * 0.55), by = 0.5 + 0.2 * Math.sin(t * 0.83 + 1);
        st.bvx = (bx - st.bx) * 120 * 0.0 + (bx - st.bx) / dt * 0.0; st.bvx = (bx - st.bx) / dt; st.bvy = (by - st.by) / dt;
        st.bx = bx; st.by = by;
    }

    Lab.register({
        id: "fluid", name: "Fluid",
        enter, leave, init, step, render, auto,
        state: st,
        audio() { const m = Math.min(1, st.flow / 2500); st.flow *= 0.9; return { motion: m, flow: m }; },
        count: () => st.sw * st.sh,
        info: () => "grid " + st.sw + "x" + st.sh + ", " + st.iters + " iters",
        down(x, y) { st.down = true; st.px = x; st.py = y; },
        move(x, y) {
            if (st.px >= 0) {
                const dx = x - st.px, dy = y - st.py;
                st.hue = (st.hue + 0.004) % 1;
                // The velocity is the move of the pointer per second (at 120 Hz)
                inject(x, y, dx * 120, dy * 120, st.hue, 1);
            }
            st.px = x; st.py = y;
        },
        up() { st.down = false; st.px = -1; },
        controls(add) {
            const c = UI.create("slider", { value: st.conf / 0.6, trackWidth: 110 });
            c.on("input", (e) => { st.conf = e.value * 0.6; });
            const ball = UI.create("switch", { checked: st.ball }, "Ball");
            ball.on("input", (e) => { st.ball = e.checked; });
            const clear = UI.create("button", { variant: "secondary", size: "sm" }, "Clear");
            clear.on("press", () => { if (st.ready) { for (const t of [dye.a, dye.b]) clearTarget(st.gl, t, 0, 0, 0); } });
            [ball, c, clear].forEach(add);
        }
    });
})();
