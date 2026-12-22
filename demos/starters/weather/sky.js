/*
 * The sky: a full window WebGL canvas drawn by one fragment shader.
 * What it shows comes from a few numbers, eased every frame (so a change of city or of condition is a transition):
 *   tod (time of day, 0..1: the sun and moon arcs, sky colors, twilight, stars), cloud, rain, snow, storm (dark clouds
 *   and lightning), fog. A lightning flash (u_flash) is scheduled here when the storm is on.
 */
"use strict";

const SKY_CONDITIONS = {
    clear:  { cloud: 0.08, rain: 0, snow: 0, storm: 0, fog: 0 },
    partly: { cloud: 0.42, rain: 0, snow: 0, storm: 0, fog: 0 },
    cloudy: { cloud: 0.85, rain: 0, snow: 0, storm: 0, fog: 0 },
    rain:   { cloud: 0.92, rain: 0.9, snow: 0, storm: 0.25, fog: 0 },
    storm:  { cloud: 1.0, rain: 1.0, snow: 0, storm: 1.0, fog: 0 },
    snow:   { cloud: 0.8, rain: 0, snow: 1.0, storm: 0, fog: 0.15 },
    fog:    { cloud: 0.55, rain: 0, snow: 0, storm: 0, fog: 0.85 }
};

const SKY_VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const SKY_FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_ratio;      // pixels per point
uniform float u_time, u_tod, u_cloud, u_rain, u_snow, u_storm, u_fog, u_flash, u_boltX;

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(11.7, 3.1); a *= 0.5; }
    return v;
}
// Falling streaks
float rain(vec2 uv, float scale, float speed, float seed) {
    vec2 p = vec2(uv.x * scale + uv.y * scale * 0.12, uv.y * scale * 0.06);
    p.y += u_time * speed + hash(vec2(floor(p.x), seed)) * 9.0;
    float h = hash(vec2(floor(p.x), seed + 3.0));
    float line = smoothstep(0.09, 0.0, abs(fract(p.x) - 0.5));
    float fy = fract(p.y);
    float streak = smoothstep(0.0, 0.5, fy) * smoothstep(0.6, 0.5, fy);
    return line * streak * step(0.5, h);
}
// Flakes drifting down
float snow(vec2 uv, float scale, float speed, float seed) {
    vec2 p = uv * scale;
    p.y += u_time * speed;
    p.x += sin(u_time * 0.5 + p.y * 0.6 + seed) * 0.5;
    vec2 id = floor(p), f = fract(p) - 0.5;
    float h = hash(id + seed);
    vec2 off = (vec2(hash(id + seed + 1.7), hash(id + seed + 3.1)) - 0.5) * 0.5;
    return smoothstep(0.13, 0.02, length(f - off)) * step(0.45, h);
}

void main() {
    vec2 uv = gl_FragCoord.xy / u_res;
    float asp = u_res.x / u_res.y;
    vec2 p = vec2(uv.x * asp, uv.y);

    // The sun climbs from the left at 6h, tops at noon, sets on the right; the moon is on the other side
    float a = (u_tod - 0.25) * 6.2831853;
    float sunH = sin(a);
    vec2 sunPos = vec2(0.5 - 0.42 * cos(a), 0.10 + 0.72 * sunH);
    vec2 moonPos = vec2(0.5 + 0.42 * cos(a), 0.10 - 0.72 * sunH);
    float day = smoothstep(-0.14, 0.22, sunH);
    float night = 1.0 - day;
    float twi = exp(-pow(sunH * 3.5, 2.0));

    // The sky
    vec3 zen = mix(vec3(0.01, 0.02, 0.07), vec3(0.09, 0.34, 0.78), day);
    vec3 hor = mix(vec3(0.05, 0.08, 0.19), vec3(0.62, 0.80, 0.96), day);
    hor += twi * vec3(0.85, 0.38, 0.16) * (0.55 + 0.45 * (1.0 - abs(uv.x - sunPos.x)));
    float t = smoothstep(0.0, 1.0, uv.y);
    vec3 col = mix(hor, zen, t);
    float gray = dot(col, vec3(0.333));
    col = mix(col, vec3(gray) * 0.85, u_cloud * 0.65);
    col *= 1.0 - 0.45 * u_storm;

    float clear = 1.0 - u_cloud * 0.92; clear *= clear;

    // Stars and moon
    vec2 cell = floor(gl_FragCoord.xy / (3.0 * u_ratio));
    float h = hash(cell);
    float star = smoothstep(0.9965, 1.0, h) * (0.55 + 0.45 * sin(u_time * 2.2 + h * 60.0));
    col += star * night * clear * uv.y * vec3(1.0, 1.0, 0.92);
    vec2 mp = vec2(moonPos.x * asp, moonPos.y);
    float md = length(p - mp);
    col += night * clear * (smoothstep(0.042, 0.038, md) * vec3(0.92, 0.94, 1.0) + 0.012 / (md * md + 0.02) * vec3(0.4, 0.5, 0.8) * 0.2);

    // Sun: disc, glow, rays
    vec2 sp = vec2(sunPos.x * asp, sunPos.y);
    float sd = length(p - sp);
    float ang = atan(p.y - sp.y, p.x - sp.x);
    float rays = (0.5 + 0.5 * sin(ang * 14.0 + u_time * 0.15)) * (0.5 + 0.5 * sin(ang * 7.0 - u_time * 0.1));
    rays *= exp(-sd * 2.4);
    vec3 sunCol = mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.52, 0.22), twi);
    float vis = smoothstep(-0.16, 0.06, sunH) * clear;
    col += sunCol * (smoothstep(0.05, 0.044, sd) * 1.6 + 0.014 / (sd * sd + 0.02) * 0.4 + rays * 0.2) * vis;

    // Clouds: two samples of a moving noise give the shading
    vec2 q = vec2(p.x * 1.3 + u_time * 0.012, p.y * 2.2) * 1.4;
    float n = fbm(q);
    float n2 = fbm(q + normalize(vec2(sunPos.x - 0.5, 0.4)) * 0.12);
    float th = mix(0.64, 0.30, u_cloud);
    float c = smoothstep(th, th + 0.22, n);
    float light = clamp((n - n2) * 4.0 + 0.55, 0.0, 1.0);
    vec3 bright = mix(vec3(0.22, 0.26, 0.40), vec3(1.0), day) + twi * vec3(0.55, 0.22, 0.05);
    vec3 dark = mix(vec3(0.05, 0.06, 0.10), vec3(0.50, 0.55, 0.66), day) * (1.0 - 0.6 * u_storm);
    vec3 cc = mix(dark, bright * (1.0 - 0.5 * u_storm), light);
    col = mix(col, cc, c * (0.5 + 0.5 * u_cloud));

    // Fog
    col = mix(col, vec3(0.74, 0.77, 0.82) * (0.25 + 0.75 * day), u_fog * (0.45 + 0.55 * (1.0 - uv.y)));

    // Rain, three layers (near ones are faster and brighter)
    float r = rain(vec2(p.x, uv.y), 38.0, 2.6, 1.0) * 0.5 + rain(vec2(p.x, uv.y), 62.0, 3.4, 2.0) * 0.35
            + rain(vec2(p.x, uv.y), 95.0, 4.4, 3.0) * 0.25;
    col += u_rain * r * vec3(0.72, 0.8, 0.95) * (0.35 + 0.65 * day);
    col = mix(col, col * 0.85 + vec3(0.03, 0.04, 0.06), u_rain * 0.4);

    // Snow
    float s = snow(p, 16.0, 0.55, 1.0) + snow(p, 28.0, 0.9, 2.0) * 0.8 + snow(p, 46.0, 1.3, 3.0) * 0.6;
    col += u_snow * s * 0.8 * vec3(0.95, 0.97, 1.0);

    // Lightning: a flash over the clouds and a jagged bolt
    float bx = u_boltX + sin(uv.y * 38.0) * 0.012 + sin(uv.y * 11.0 + u_boltX * 20.0) * 0.03;
    float bolt = smoothstep(0.004, 0.0, abs(uv.x - bx) * asp) * smoothstep(0.3, 0.55, uv.y);
    col += u_flash * (vec3(0.55, 0.6, 0.85) * (0.25 + 0.75 * c) + bolt * vec3(0.9, 0.92, 1.0));

    // A light vignette keeps the cards readable
    col *= 1.0 - 0.28 * pow(length(uv - 0.5) * 1.2, 2.0);
    gl_FragColor = vec4(col, 1.0);
}
`;

class Sky {
    constructor(root, w, h) {
        this.canvas = new Canvas(w, h);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        root.add(this.canvas);
        this.canvas.sendToBack();
        const gl = this.gl = this.canvas.getContext("webgl", { pixelRatio: window.devicePixelRatio || 1 });
        this.prog = this.program(SKY_VERTEX, SKY_FRAGMENT);
        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        this.cur = { tod: 0.6, cloud: 0, rain: 0, snow: 0, storm: 0, fog: 0 };
        this.target = Object.assign({}, this.cur);
        this.flash = 0;
        this.boltX = 0.5;
        this.nextFlash = 3;
        this.last = 0;
        this.resize(w, h);
    }

    program(vs, fs) {
        const gl = this.gl, p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("[skyline] shader error: " + gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.log("[skyline] link error: " + gl.getProgramInfoLog(p));
        const u = {};
        for (const name of ["u_res", "u_ratio", "u_time", "u_tod", "u_cloud", "u_rain", "u_snow", "u_storm", "u_fog", "u_flash", "u_boltX"]) {
            u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u, pos: gl.getAttribLocation(p, "a_pos") };
    }

    resize(w, h) {
        this.canvas.width = w;
        this.canvas.height = h;
        // The pixels of the drawing buffer; w and h are points
        this.res = [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight];
        this.ratio = this.res[0] / w;
        this.gl.viewport(0, 0, this.res[0], this.res[1]);
    }

    /* The weather to go to: a condition of SKY_CONDITIONS and the time of day (hours) */
    set(condition, hour, instant = false) {
        Object.assign(this.target, SKY_CONDITIONS[condition] || SKY_CONDITIONS.clear, { tod: hour / 24 });
        if (instant) Object.assign(this.cur, this.target);
    }

    frame(t) {
        const dt = Math.min(0.1, this.last ? t - this.last : 0.016);
        this.last = t;
        const k = 1 - Math.exp(-dt * 2.2);
        for (const key in this.target) this.cur[key] += (this.target[key] - this.cur[key]) * k;

        // Lightning: two quick pulses at random intervals while the storm is on
        if (this.cur.storm > 0.5 && t >= this.nextFlash) {
            this.flashAt = t;
            this.boltX = 0.15 + Math.random() * 0.7;
            this.nextFlash = t + 4 + Math.random() * 6;
        }
        if (this.flashAt !== undefined) {
            const e = t - this.flashAt;
            this.flash = e < 0.9 ? Math.max(0, Math.sin(e * 24) * Math.exp(-e * 5)) * (e < 0.5 ? 1 : 0.6) : 0;
            if (e >= 0.9) this.flashAt = undefined;
        } else {
            this.flash = 0;
        }

        const gl = this.gl, u = this.prog.u, c = this.cur;
        gl.useProgram(this.prog.p);
        gl.uniform2f(u.u_res, this.res[0], this.res[1]);
        gl.uniform1f(u.u_ratio, this.ratio);
        gl.uniform1f(u.u_time, t);
        gl.uniform1f(u.u_tod, c.tod);
        gl.uniform1f(u.u_cloud, c.cloud);
        gl.uniform1f(u.u_rain, c.rain);
        gl.uniform1f(u.u_snow, c.snow);
        gl.uniform1f(u.u_storm, c.storm);
        gl.uniform1f(u.u_fog, c.fog);
        gl.uniform1f(u.u_flash, this.flash);
        gl.uniform1f(u.u_boltX, this.boltX);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(this.prog.pos);
        gl.vertexAttribPointer(this.prog.pos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(this.prog.pos);
    }
}
module.exports = { Sky };
