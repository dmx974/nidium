/*
 * Neon Bay: image based lighting from a Radiance .hdr (RGBE) equirectangular map, for WebGL 1 (no float textures).
 * The source stays RGBE (nearest filtering, decoded in the shaders); a chain of prefiltered maps (each blurrier,
 * for a rougher surface) is rendered by the GPU in RGBM (range 64), with linear filtering.
 *
 * GLSL given to the shaders that use it (ENV_GLSL): envSample(dir, roughness) and envBackground(dir).
 */
"use strict";

const HDR = {
    // Parses a .hdr file: {width, height, data: Uint8Array RGBE}
    parse(buffer) {
        const bytes = new Uint8Array(buffer);
        let pos = 0;
        const line = () => { let s = ""; while (pos < bytes.length && bytes[pos] != 10) s += String.fromCharCode(bytes[pos++]); pos++; return s; };
        if (!line().startsWith("#?")) throw new Error("not a Radiance file");
        for (let l = line(); l.length; l = line()) { /* FORMAT=32-bit_rle_rgbe, EXPOSURE... */ }
        const res = line().split(" ");          // -Y h +X w
        const height = parseInt(res[1]), width = parseInt(res[3]);
        const data = new Uint8Array(width * height * 4);
        const scan = new Uint8Array(width * 4);
        for (let y = 0; y < height; y++) {
            if (bytes[pos] != 2 || bytes[pos + 1] != 2 || (bytes[pos + 2] << 8 | bytes[pos + 3]) != width) {
                // Flat (old) format
                data.set(bytes.subarray(pos, pos + width * 4), y * width * 4); pos += width * 4; continue;
            }
            pos += 4;
            for (let c = 0; c < 4; c++) {
                let x = 0;
                while (x < width) {
                    let n = bytes[pos++];
                    if (n > 128) { n -= 128; const v = bytes[pos++]; for (let k = 0; k < n; k++) scan[(x++) * 4 + c] = v; }
                    else for (let k = 0; k < n; k++) scan[(x++) * 4 + c] = bytes[pos++];
                }
            }
            data.set(scan, y * width * 4);
        }
        return { width, height, data };
    }
};

const ENV_GLSL = `
uniform sampler2D u_envSrc;          // RGBE, nearest
uniform vec2 u_envSrcSize;
uniform sampler2D u_env1;            // RGBM 64, prefiltered: roughness 0.15, 0.35, 0.6, 1.0 (diffuse)
uniform sampler2D u_env2;
uniform sampler2D u_env3;
uniform sampler2D u_env4;
uniform float u_envYaw;              // rotation of the map around y
uniform float u_envGain;
const float PI = 3.14159265;
vec2 envUV(vec3 d) {
    float c = cos(u_envYaw), s = sin(u_envYaw);
    d = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
    return vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
vec3 rgbe(vec4 t) { return t.rgb * exp2(t.a * 255.0 - 128.0); }   // texel/255 * 2^(e-128): the 1/256 of Radiance, to 0.4 %
vec3 rgbm(vec4 t) { return t.rgb * t.a * 64.0; }
// The source, filtered by hand (RGBE can't be interpolated by the hardware)
vec3 envSource(vec3 d) {
    vec2 p = envUV(d) * u_envSrcSize - 0.5, f = fract(p), b = (floor(p) + 0.5) / u_envSrcSize, e = 1.0 / u_envSrcSize;
    vec3 a = rgbe(texture2D(u_envSrc, b)), bb = rgbe(texture2D(u_envSrc, b + vec2(e.x, 0.0)));
    vec3 c = rgbe(texture2D(u_envSrc, b + vec2(0.0, e.y))), dd = rgbe(texture2D(u_envSrc, b + e));
    return mix(mix(a, bb, f.x), mix(c, dd, f.x), f.y) * u_envGain;
}
vec3 envBackground(vec3 d) { return envSource(d); }
vec3 envSample(vec3 d, float roughness) {
    vec2 uv = envUV(d);
    float r = clamp(roughness, 0.0, 1.0);
    if (r < 0.15) return mix(envSource(d), rgbm(texture2D(u_env1, uv)) * u_envGain, r / 0.15);
    if (r < 0.35) return mix(rgbm(texture2D(u_env1, uv)), rgbm(texture2D(u_env2, uv)), (r - 0.15) / 0.2) * u_envGain;
    if (r < 0.6) return mix(rgbm(texture2D(u_env2, uv)), rgbm(texture2D(u_env3, uv)), (r - 0.35) / 0.25) * u_envGain;
    return mix(rgbm(texture2D(u_env3, uv)), rgbm(texture2D(u_env4, uv)), (r - 0.6) / 0.4) * u_envGain;
}
vec3 envDiffuse(vec3 n) { return rgbm(texture2D(u_env4, envUV(n))) * u_envGain; }
`;

// Blurs an equirectangular map (RGBE or RGBM) into a smaller RGBM one: samples in a cone around each direction
const ENV_FILTER_FS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_srcSize;
uniform float u_rgbe;
uniform float u_spread;              // half angle of the cone, radians
const float PI = 3.14159265;
vec3 dirOf(vec2 uv) {
    float phi = (uv.x - 0.5) * 2.0 * PI, th = uv.y * PI;
    return vec3(sin(th) * sin(phi), cos(th), -sin(th) * cos(phi));
}
vec2 uvOf(vec3 d) { return vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI); }
vec3 fetch(vec3 d) {
    vec4 t = texture2D(u_src, uvOf(d));
    return u_rgbe > 0.5 ? t.rgb * exp2(t.a * 255.0 - 128.0) : t.rgb * t.a * 64.0;
}
void main() {
    vec3 n = dirOf(v_uv);
    vec3 up = abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t = normalize(cross(up, n)), b = cross(n, t);
    vec3 sum = vec3(0.0); float w = 0.0;
    // A golden angle spiral over the cone, weighted like a gaussian
    for (int i = 0; i < 96; i++) {
        float k = (float(i) + 0.5) / 96.0;
        float a = sqrt(k) * u_spread, ph = float(i) * 2.39996;
        vec3 d = normalize(n * cos(a) + (t * cos(ph) + b * sin(ph)) * sin(a));
        float g = exp(-2.0 * k);
        sum += min(fetch(d), vec3(2000.0)) * g; w += g;
    }
    vec3 c = sum / w;
    // RGBM, range 64
    float m = clamp(max(max(c.r, c.g), max(c.b, 1e-6)) / 64.0, 0.0, 1.0);
    m = ceil(m * 255.0) / 255.0;
    gl_FragColor = vec4(c / (m * 64.0), m);
}`;

class Environment {
    // plain: the sky drawn when the file is missing ({ zenith, horizon, ground: [r, g, b], sun: elevation in degrees or null })
    constructor(gl, path, plain) {
        const t0 = Date.now();
        let hdr;
        // (asked first: reading a file that isn't there is an error in the log, and the notice already said it)
        try { if (!File.statSync(path)) throw new Error("missing"); hdr = HDR.parse(File.readSync(path)); } catch (e) {
            console.log("[city] " + path + " missing (install.bat or sh install.sh): a plain sky instead");
            hdr = Environment.plainSky(plain || {});
        }
        const t1 = Date.now();
        this.gl = gl;
        this.path = path;
        this.width = hdr.width; this.height = hdr.height;
        this.src = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.src);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, hdr.width, hdr.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, hdr.data);
        Environment.params(gl, gl.NEAREST, gl.REPEAT, gl.CLAMP_TO_EDGE);
        // The sun: the brightest texel (for the direction of the light and of the shadows)
        let best = -1, bi = 0;
        for (let i = 0; i < hdr.data.length; i += 4) {
            const e = hdr.data[i + 3], v = (hdr.data[i] + hdr.data[i + 1] + hdr.data[i + 2]) * Math.pow(2, e - 136);
            if (v > best) { best = v; bi = i / 4; }
        }
        // Mean luminance of the sky (upper half, without the sun), to set the gains of the skies
        let sum = 0, n = 0;
        for (let y = 0; y < hdr.height / 2; y += 8) for (let x = 0; x < hdr.width; x += 8) {
            const i = (y * hdr.width + x) * 4, f = Math.pow(2, hdr.data[i + 3] - 136);
            sum += Math.min(50, (0.2126 * hdr.data[i] + 0.7152 * hdr.data[i + 1] + 0.0722 * hdr.data[i + 2]) * f); n++;
        }
        this.mean = sum / n;
        const sx = (bi % hdr.width + 0.5) / hdr.width, sy = (Math.floor(bi / hdr.width) + 0.5) / hdr.height;
        const phi = (sx - 0.5) * 2 * Math.PI, th = sy * Math.PI;
        this.sunDir = [Math.sin(th) * Math.sin(phi), Math.cos(th), -Math.sin(th) * Math.cos(phi)];
        this.sunValue = best / 3;
        this.prefilter();
        console.log("[city] environment " + path.split("/").pop() + ": " + hdr.width + "x" + hdr.height + ", parsed in " +
            (t1 - t0) + " ms, prefiltered in " + (Date.now() - t1) + " ms, sun elevation " +
            (Math.asin(this.sunDir[1]) * 180 / Math.PI).toFixed(1) + " deg, mean " + this.mean.toFixed(3));
    }
    // A gradient sky with a sun, as the RGBE texels of an equirectangular image (256x128)
    static plainSky(o) {
        const W = 256, H = 128, data = new Uint8Array(W * H * 4);
        const zen = o.zenith || [0.25, 0.45, 0.9], hor = o.horizon || [0.9, 0.85, 0.8], gnd = o.ground || [0.15, 0.13, 0.12];
        const sun = o.sun === undefined || o.sun === null ? null : o.sun * Math.PI / 180;
        const sd = sun === null ? null : [0, Math.sin(sun), -Math.cos(sun)];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const phi = ((x + 0.5) / W - 0.5) * 2 * Math.PI, th = (y + 0.5) / H * Math.PI;
            const d = [Math.sin(th) * Math.sin(phi), Math.cos(th), -Math.sin(th) * Math.cos(phi)];
            const k = Math.pow(Math.max(d[1], 0), 0.5);
            let c = d[1] >= 0 ? hor.map((h, i) => h + (zen[i] - h) * k) : gnd.slice();
            if (sd) {
                const cs = d[0] * sd[0] + d[1] * sd[1] + d[2] * sd[2];
                const glow = Math.pow(Math.max(cs, 0), 32) * 3 + (cs > 0.9995 ? 4000 : 0);
                c = c.map((v, i) => v + glow * [1, 0.85, 0.6][i]);
            }
            const m = Math.max(c[0], c[1], c[2], 1e-6), e = Math.ceil(Math.log2(m) + 1e-6), f = 255 / Math.pow(2, e), i = (y * W + x) * 4;
            data[i] = c[0] * f; data[i + 1] = c[1] * f; data[i + 2] = c[2] * f; data[i + 3] = e + 128;
        }
        return { width: W, height: H, data };
    }
    static params(gl, filter, wrapS, wrapT) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
    }
    prefilter() {
        const gl = this.gl;
        const prog = GLU.program(gl, SHADERS.quadVS, ENV_FILTER_FS, "env filter");
        const quad = GLU.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        // Each level from the previous one: sizes and cone angles (the cones add up)
        const levels = [[512, 256, 0.05, true], [256, 128, 0.16, false], [128, 64, 0.38, false], [64, 32, 0.9, false]];
        let src = this.src, srcW = this.width, srcH = this.height;
        this.levels = [];
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
        for (const [w, h, spread, rgbe] of levels) {
            const t = GLU.target(gl, w, h, false);
            gl.bindTexture(gl.TEXTURE_2D, t.tex);
            Environment.params(gl, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
            gl.viewport(0, 0, w, h);
            gl.useProgram(prog.p);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, src);
            gl.uniform1i(prog.u.u_src, 0);
            gl.uniform2f(prog.u.u_srcSize, srcW, srcH);
            gl.uniform1f(prog.u.u_rgbe, rgbe ? 1 : 0);
            gl.uniform1f(prog.u.u_spread, spread);
            gl.bindBuffer(gl.ARRAY_BUFFER, quad);
            gl.enableVertexAttribArray(prog.a.a_pos);
            gl.vertexAttribPointer(prog.a.a_pos, 2, gl.FLOAT, false, 0, 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.disableVertexAttribArray(prog.a.a_pos);
            this.levels.push(t);
            src = t.tex; srcW = w; srcH = h;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // Binds the maps on units first..first+4 and sets the uniforms of a program using ENV_GLSL
    bind(p, first, yaw, gain) {
        const gl = this.gl, u = p.u;
        for (let i = 0; i < 5; i++) {
            const name = Environment.UNITS[i];
            if (!u[name]) continue;
            gl.activeTexture(gl.TEXTURE0 + first + i);
            gl.bindTexture(gl.TEXTURE_2D, i == 0 ? this.src : this.levels[i - 1].tex);
            gl.uniform1i(u[name], first + i);
        }
        gl.activeTexture(gl.TEXTURE0);
        if (u.u_envSrcSize) gl.uniform2f(u.u_envSrcSize, this.width, this.height);
        if (u.u_envYaw) gl.uniform1f(u.u_envYaw, yaw || 0);
        if (u.u_envGain) gl.uniform1f(u.u_envGain, gain === undefined ? 1 : gain);
    }
}

Environment.UNITS = ["u_envSrc", "u_env1", "u_env2", "u_env3", "u_env4"];

/* Two environments mixed into a third (same sizes): the day goes from one HDRI to the next */
const ENV_MIX_FS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform float u_t;
uniform float u_rgbe;
uniform vec2 u_gain;
uniform vec2 u_off;                  // rotation of each map around y, as a shift of u
vec3 dec(vec4 t) { return u_rgbe > 0.5 ? t.rgb * exp2(t.a * 255.0 - 128.0) : t.rgb * t.a * 64.0; }
void main() {
    vec3 c = mix(dec(texture2D(u_a, v_uv + vec2(u_off.x, 0.0))) * u_gain.x, dec(texture2D(u_b, v_uv + vec2(u_off.y, 0.0))) * u_gain.y, u_t);
    float m = max(max(c.r, c.g), max(c.b, 1e-9));
    if (u_rgbe > 0.5) {
        float e = ceil(log2(m) + 1e-4);
        gl_FragColor = vec4(c / exp2(e), (e + 128.0) / 255.0);
    } else {
        float k = clamp(m / 64.0, 0.0, 1.0);
        k = ceil(k * 255.0) / 255.0;
        gl_FragColor = vec4(c / (k * 64.0), k);
    }
}`;

class EnvMixer {
    constructor(gl, a) {
        this.gl = gl;
        this.width = a.width; this.height = a.height;
        this.prog = GLU.program(gl, SHADERS.quadVS, ENV_MIX_FS, "env mix");
        this.quad = GLU.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        const make = (w, h, filter) => { const t = GLU.target(gl, w, h, false); gl.bindTexture(gl.TEXTURE_2D, t.tex); Environment.params(gl, filter, gl.REPEAT, gl.CLAMP_TO_EDGE); return t; };
        this.srcT = make(a.width, a.height, gl.NEAREST);
        this.src = this.srcT.tex;
        this.levels = a.levels.map((l) => make(l.w, l.h, gl.LINEAR));
    }
    // Mixes a (rotated by yawA, times ga) and b: the result is in the space of the world (yaw 0)
    mix(a, b, t, ga, gb, yawA, yawB) {
        // Only when something changed (compared without building a string: no allocation)
        const k = this.last || (this.last = { a: null, b: null, t: 0, ga: 0, gb: 0, yawA: 0, yawB: 0 });
        const d = Math.max(Math.abs(k.t - t), Math.abs(k.ga - ga), Math.abs(k.gb - gb), Math.abs(k.yawA - yawA), Math.abs(k.yawB - yawB));
        if (k.a === a && k.b === b && d < 5e-4) return;
        k.a = a; k.b = b; k.t = t; k.ga = ga; k.gb = gb; k.yawA = yawA; k.yawB = yawB;
        const gl = this.gl, p = this.prog;
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
        gl.useProgram(p.p);
        gl.uniform1i(p.u.u_a, 0); gl.uniform1i(p.u.u_b, 1);
        gl.uniform1f(p.u.u_t, t);
        gl.uniform2f(p.u.u_gain, ga, gb);
        gl.uniform2f(p.u.u_off, yawA / (2 * Math.PI), yawB / (2 * Math.PI));
        this.pass(this.srcT, a.src, b.src, true);
        for (let i = 0; i < this.levels.length; i++) this.pass(this.levels[i], a.levels[i].tex, b.levels[i].tex, false);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    pass(dst, ta, tb, rgbe) {
        const gl = this.gl, p = this.prog;
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tb);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ta);
        gl.uniform1f(p.u.u_rgbe, rgbe ? 1 : 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(p.a.a_pos);
        gl.vertexAttribPointer(p.a.a_pos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(p.a.a_pos);
    }
}
EnvMixer.prototype.bind = Environment.prototype.bind;
