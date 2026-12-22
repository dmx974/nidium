/*
 * Orbital Foundry: what is around the yard. One shader for a direction of the sky: the stars, the sun, the gas
 * giant (bands that shear, a storm, lightning on the night side, its air on the limb) and its rings (a plane cut
 * by a ray: the station flies just above it, so they are also the floor of the picture), with the shadow of the
 * planet on the rings and of the rings on the planet. Nothing here is geometry: the edges are computed, and
 * smoothed over one pixel with the derivatives.
 * The same shader fills a small panorama (256x128, float, with mipmaps) a few times per second: what the hull
 * reflects (PBR of parts.js), sharp or blurred by the mipmap that goes with the roughness.
 * The sun moves: the yard orbits the planet, so every three minutes it goes through its shadow. Sky.update() gives
 * the direction of the sun and the color of its light at the yard (red through the air of the limb, none behind it).
 */
"use strict";

const SKY_VS = `
attribute vec2 a_pos;
uniform mat4 u_inv;
uniform float u_pano;
varying vec3 v_dir;
varying vec2 v_uv;
void main() {
    vec4 far = u_inv * vec4(a_pos, 1.0, 1.0), near = u_inv * vec4(a_pos, -1.0, 1.0);
    v_dir = far.xyz / far.w - near.xyz / near.w;
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, u_pano > 0.5 ? 0.0 : 1.0, 1.0);
}
`;

const SKY_FS = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform vec3 u_pc, u_axis, u_east, u_sun;
uniform float u_pr, u_time, u_pano, u_ratio;
varying vec3 v_dir;
varying vec2 v_uv;
` + NOISE_GLSL + `
// How much ice at a radius of the rings (in radii of the planet). fine: how much of the thin structure is kept
float ringDensity(float x, float fine) {
    float d = smoothstep(1.30, 1.36, x) * (1.0 - smoothstep(2.24, 2.32, x));
    float n = noise2(vec2(x * 9.0, 3.7)) * 0.45 + noise2(vec2(x * 31.0, 8.1)) * 0.25 + mix(0.5, noise2(vec2(x * 140.0, 0.5)), fine) * 0.30;
    d *= 0.10 + 0.90 * smoothstep(0.30, 0.62, n);
    d *= 1.0 - 0.92 * (smoothstep(1.855, 1.875, x) - smoothstep(1.93, 1.95, x));
    return d;
}
// 1 where the sun reaches a point (relative to the center of the planet), 0 in the shadow of the planet
float planetShadow(vec3 q) {
    float t = -dot(q, u_sun);
    if (t < 0.0) return 1.0;
    return smoothstep(u_pr * 0.985, u_pr * 1.04, sqrt(max(dot(q, q) - t * t, 0.0)));
}
vec3 planetColor(vec3 n, float detail) {
    float lat = dot(n, u_axis);
    // Long along the parallels, short across: the coordinates of the noise are squeezed around the axis
    vec3 eq = n - u_axis * lat;
    vec3 q = eq * 2.2 + u_axis * lat * 9.0;
    float drift = u_time * 0.003;
    // The noise is bent by itself: the edges of the bands curl
    float warp = fbm3(q + vec3(drift, 0.0, -drift)) - 0.5;
    float curl = fbm3(q * 2.7 + warp * 1.6 + vec3(3.1, -drift * 2.0, 1.7)) - 0.5;
    float y = lat * 11.0 + (warp * 1.3 + curl * 0.6) * detail;
    float belt = 0.5 + 0.5 * sin(y * 2.6), wide = 0.5 + 0.5 * sin(y * 0.93 + 0.8), thin = 0.5 + 0.5 * sin(y * 9.5 + curl * 6.0);
    vec3 col = mix(vec3(0.60, 0.40, 0.24), vec3(0.84, 0.74, 0.58), smoothstep(0.2, 0.8, belt));
    col = mix(col, vec3(0.40, 0.19, 0.10), smoothstep(0.6, 1.0, wide) * (1.0 - belt) * 0.9);
    col = mix(col, vec3(0.92, 0.89, 0.83), smoothstep(0.75, 1.0, belt) * wide * 0.6);
    col *= 0.84 + 0.30 * thin * detail;
    col = mix(col, vec3(0.34, 0.42, 0.48), smoothstep(0.62, 0.95, abs(lat)));
    // The storm: an oval in the southern belt, darker at its edge
    vec3 c0 = normalize(u_east * 0.55 - u_axis * 0.36 + cross(u_axis, u_east) * 0.76), ce = normalize(cross(u_axis, c0)), cn = cross(c0, ce);
    vec3 dd = n - c0;
    float oval = length(vec2(dot(dd, ce) / 0.20, dot(dd, cn) / 0.10)) + warp * 0.5 * detail;
    col = mix(col, vec3(0.62, 0.20, 0.08), (1.0 - smoothstep(0.55, 1.0, oval)) * 0.85);
    col *= 1.0 - 0.35 * (smoothstep(0.8, 1.0, oval) - smoothstep(1.0, 1.25, oval));
    return col;
}
float stars(vec3 d) {
    vec3 p = d * 190.0, i = floor(p), f = fract(p) - 0.5;
    float h = hash31(i);
    if (h < 0.93) return 0.0;
    vec3 o = vec3(hash31(i + 7.3), hash31(i + 13.1), hash31(i + 29.7)) - 0.5;
    float r = length(f - o * 0.6);
    return exp(-r * r * 70.0) * (h - 0.93) * 60.0;
}
void main() {
    vec3 d;
    if (u_pano > 0.5) {
        // The panorama: the longitude across, the latitude up
        float lon = (v_uv.x - 0.5) * 6.2831853, lat = (v_uv.y - 0.5) * 3.1415927;
        d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    } else {
        d = normalize(v_dir);
    }
    vec3 oc = -u_pc;
    float b = dot(oc, d), c = dot(oc, oc) - u_pr * u_pr, h = b * b - c;
    // How far from the center the ray passes
    float pass = sqrt(max(dot(oc, oc) - b * b, 0.0));
    float ahead = step(0.0, -b);
    float sd = dot(d, u_sun);

    // Space: stars, and the sun (not in the panorama: the light of the sun is computed apart)
    vec3 col = vec3(0.0);
    if (u_pano < 0.5) {
        col += vec3(0.75, 0.85, 1.0) * stars(d) + vec3(0.004, 0.006, 0.012);
        // The air of the limb dims the sun that sets behind it
        float air = ahead * exp(-max(pass - u_pr, 0.0) / (u_pr * 0.012));
        vec3 through = exp(-air * vec3(1.5, 4.0, 9.0)) * (1.0 - ahead * (1.0 - smoothstep(u_pr * 0.995, u_pr * 1.002, pass)));
        float disc = smoothstep(0.99992, 0.99997, sd);
        col += through * (vec3(1.0, 0.95, 0.85) * disc * 90.0 + vec3(1.0, 0.8, 0.55) * (pow(max(sd, 0.0), 900.0) * 3.0 + pow(max(sd, 0.0), 60.0) * 0.12));
    }

    // The air seen from the side, around the disc: blue where the sun lights it, a red arc where the sun is behind
    float glow = ahead * exp(-max(pass - u_pr, 0.0) / (u_pr * 0.010));
    vec3 nc = normalize(oc - d * b);
    float daySide = smoothstep(-0.30, 0.15, dot(nc, u_sun));
    vec3 halo = glow * (vec3(0.25, 0.50, 1.0) * daySide * 0.8 + vec3(1.0, 0.42, 0.14) * pow(max(sd, 0.0), 14.0) * 7.0 * smoothstep(-0.45, -0.05, dot(nc, u_sun)));
    col += halo;

    float tp = 1e9;
    if (ahead > 0.5 && pass < u_pr * 1.002) {
        float t = -b - sqrt(max(h, 0.0));
        tp = t;
        vec3 p = oc + d * t, n = normalize(p);
        float ndv = max(-dot(n, d), 0.0), ndl = dot(n, u_sun);
        vec3 base = planetColor(n, smoothstep(0.02, 0.3, ndv));
        float lit = smoothstep(-0.10, 0.40, ndl) * (0.30 + 0.70 * max(ndl, 0.0));
        // The shadow of the rings
        float ts = -dot(p, u_axis) / (dot(u_sun, u_axis) + 1e-5);
        if (ts > 0.0) lit *= 1.0 - 0.75 * ringDensity(length(p + u_sun * ts) / u_pr, 0.0);
        vec3 surf = base * lit * 1.35 * pow(ndv, 0.35);
        // The night: storms that flash
        vec3 cell = floor(n * 240.0), in_cell = fract(n * 240.0) - 0.5;
        float fl = step(0.9965, hash31(cell + floor(u_time * 9.0) * 0.37)) * (1.0 - smoothstep(-0.25, -0.05, ndl));
        surf += vec3(0.55, 0.65, 1.0) * fl * 0.5 * exp(-dot(in_cell, in_cell) * 14.0) * smoothstep(0.1, 0.4, ndv);
        // The air in front of the ground, thicker towards the edge
        float rim = pow(1.0 - ndv, 4.0);
        surf += rim * mix(vec3(1.0, 0.40, 0.12), vec3(0.30, 0.55, 1.0), smoothstep(-0.05, 0.45, ndl)) * smoothstep(-0.30, 0.15, ndl) * 1.1;
        // The edge of the disc, over one pixel
        float edge = clamp((u_pr - pass) / max(fwidth(pass), 1e-3) + 0.5, 0.0, 1.0);
        col = mix(col, surf, edge);
    }

    // The rings: where the ray crosses their plane, unless the planet is in front
    float tr = dot(u_pc, u_axis) / (dot(d, u_axis) + 1e-6);
    if (tr > 0.0 && tr < tp) {
        vec3 q = d * tr - u_pc;
        float x = length(q) / u_pr;
        float fine = 1.0 - smoothstep(0.004, 0.02, fwidth(x));
        float dens = ringDensity(x, fine) * (1.0 - smoothstep(0.02, 0.2, fwidth(x) * u_ratio));
        // Seen from the side the sun lights, or through
        float same = step(0.0, dot(u_sun, u_axis) * -dot(d, u_axis));
        float light = mix(0.30 * (1.0 - dens * 0.6), 1.0, same) * planetShadow(q);
        // Ice scatters forward: brighter towards the sun
        light *= 1.0 + 2.0 * pow(max(sd, 0.0), 6.0);
        vec3 ice = mix(vec3(0.50, 0.40, 0.31), vec3(0.80, 0.76, 0.70), noise2(vec2(x * 21.0, 1.0)));
        col = mix(col, ice * light * (0.35 + 0.65 * dens), clamp(dens * 1.1, 0.0, 1.0));
    }
    gl_FragColor = vec4(col, 1.0);
}
`;

class Sky {
    constructor(gl) {
        this.gl = gl;
        this.prog = GX.program(gl, SKY_VS, SKY_FS, "sky");
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        // The planet: its center seen from the yard, its radius, its axis (the rings are 9 degrees under the yard)
        const dir = V3.norm([-0.45, -0.28, -0.85]);
        this.radius = 3000;
        this.center = V3.scale(dir, 4700);
        const perp = (v) => V3.norm(V3.sub(v, V3.scale(dir, V3.dot(v, dir))));
        const tilt = 9 * Math.PI / 180;
        this.axis = V3.norm(V3.sub(V3.scale(perp([0.15, 1, 0.1]), Math.cos(tilt)), V3.scale(dir, Math.sin(tilt))));
        this.east = V3.norm(V3.cross(this.axis, [0.3, 0.1, 0.9]));
        // The sun goes around the direction of the planet, from behind it (36 degrees: the limb is at 39.7) to 96
        this.dir = dir;
        this.side = perp([0.55, 0.80, 0.25]);
        this.period = 180;
        this.sun = [0, 1, 0];
        this.light = [1, 1, 1];
        this.pano = GX.target(gl, 256, 128, { float: true });
        gl.bindTexture(gl.TEXTURE_2D, this.pano.tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        this.panoAge = 1e9;
        this.update(0, 0);
    }
    // The sun at a time: where it is, and what reaches the yard (0 behind the planet, red through its air)
    update(t, dt) {
        // The film starts in the shadow of the planet, 7 seconds before the sun rises
        const x = t / this.period * Math.PI * 2 + 0.25;
        const a = (36 + 60 * (0.5 - 0.5 * Math.cos(x))) * Math.PI / 180;
        this.angle = a;
        this.sun = V3.norm(V3.add(V3.scale(this.dir, Math.cos(a)), V3.scale(this.side, Math.sin(a))));
        const oc = V3.scale(this.center, -1), b = V3.dot(oc, this.sun);
        const pass = Math.sqrt(Math.max(V3.dot(oc, oc) - b * b, 0)), H = this.radius * 0.012;
        const air = Math.exp(-Math.max(pass - this.radius, 0) / H);
        const open = smooth(this.radius * 0.995, this.radius * 1.002, pass);
        this.day = open * Math.exp(-air * 1.5);
        this.light = [3.4 * open * Math.exp(-air * 1.5), 3.2 * open * Math.exp(-air * 4.0), 3.0 * open * Math.exp(-air * 9.0)];
        this.panoAge += dt;
        this.time = t;
    }
    uniforms() {
        return { u_pc: this.center, u_pr: this.radius, u_axis: this.axis, u_east: this.east, u_sun: this.sun, u_time: this.time };
    }
    // The panorama of what is around, for the reflections: again when it is 0.1 s old
    reflect() {
        if (this.panoAge < 0.1) return;
        this.panoAge = 0;
        const gl = this.gl, p = this.prog;
        GX.bind(gl, this.pano);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.useProgram(p.p);
        GX.set(gl, p, this.uniforms());
        GX.set(gl, p, { u_pano: 1, u_inv: M4.identity() });
        GX.draw(gl, p, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        gl.bindTexture(gl.TEXTURE_2D, this.pano.tex);
        gl.generateMipmap(gl.TEXTURE_2D);
    }
    // Behind everything: drawn first, without depth
    draw(cam) {
        const gl = this.gl, p = this.prog;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.useProgram(p.p);
        GX.set(gl, p, this.uniforms());
        GX.set(gl, p, { u_pano: 0, u_inv: cam.invViewProj });
        GX.draw(gl, p, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        gl.depthMask(true);
    }
}

/*
 * The light of the sun in the dust: what is bright in the sky (the sun, the arc of the limb) is smeared away from
 * the sun over the picture, at half size (of the points). What stands in front of the sky isn't in the mask, so the hull and the
 * truss cut dark rays in it. Added to the scene before the bloom.
 */
const SHAFT_MASK = `
precision highp float;
uniform sampler2D u_tex, u_depth;
uniform vec2 u_sun;
uniform float u_aspect;
varying vec2 v_uv;
void main() {
    vec3 c = min(texture2D(u_tex, v_uv).rgb, vec3(14.0));
    vec2 q = (v_uv - u_sun) * vec2(u_aspect, 1.0);
    float l = max(c.r, max(c.g, c.b));
    gl_FragColor = vec4(c * smoothstep(1.3, 3.5, l) * step(0.99999, texture2D(u_depth, v_uv).r) * exp(-dot(q, q) * 2.5), 1.0);
}
`;
const SHAFT_BLUR = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_sun;
uniform float u_gain;
varying vec2 v_uv;
` + NOISE_GLSL + `
void main() {
    vec2 step_ = (u_sun - v_uv) / 40.0 * 0.92, uv = v_uv + step_ * hash21(v_uv * 517.0);
    vec3 sum = vec3(0.0);
    float w = 1.0;
    for (int i = 0; i < 40; i++) { sum += texture2D(u_tex, uv).rgb * w; uv += step_; w *= 0.955; }
    gl_FragColor = vec4(sum / 40.0 * u_gain, 1.0);
}
`;
const SHAFT_ADD = `
precision highp float;
uniform sampler2D u_tex;
varying vec2 v_uv;
void main() { gl_FragColor = vec4(texture2D(u_tex, v_uv).rgb, 1.0); }
`;

class Shafts {
    constructor(gl) {
        this.gl = gl;
        this.mask = GX.program(gl, POST_VS, SHAFT_MASK, "shaft mask");
        this.blur = GX.program(gl, POST_VS, SHAFT_BLUR, "shaft blur");
        this.add = GX.program(gl, POST_VS, SHAFT_ADD, "shaft add");
        this.gain = 0.55;
    }
    resize(w, h) {
        const gl = this.gl;
        GX.free(gl, this.a);
        GX.free(gl, this.b);
        this.a = GX.target(gl, Math.max(1, w >> 1), Math.max(1, h >> 1), { float: true });
        this.b = GX.target(gl, Math.max(1, w >> 1), Math.max(1, h >> 1), { float: true });
    }
    // After the scene is drawn, before post.end(): resolves the scene, and adds the rays to its texture
    draw(post, cam, sky) {
        const gl = this.gl;
        const p = cam.project(V3.add(cam.eye, V3.scale(sky.sun, 500)));
        if (!p) return;
        const sun = [p[0] / cam.w, 1 - p[1] / cam.h], off = Math.max(Math.abs(sun[0] - 0.5), Math.abs(sun[1] - 0.5));
        const gain = this.gain * (1 - smooth(0.6, 1.1, off));
        if (gain <= 0.001) return;
        GX.resolve(gl, post.scene);
        post.resolved = true;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        post.pass(this.mask, this.a, { u_sun: sun, u_aspect: cam.aspect }, { u_tex: post.scene.tex, u_depth: post.scene.depth });
        post.pass(this.blur, this.b, { u_sun: sun, u_gain: gain }, { u_tex: this.a.tex });
        // Into the texture of the scene, not its samples
        gl.bindFramebuffer(gl.FRAMEBUFFER, post.scene.fbo);
        gl.viewport(0, 0, post.scene.w, post.scene.h);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(this.add.p);
        GX.tex(gl, this.add, "u_tex", 0, this.b.tex);
        GX.draw(gl, this.add, post.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
    }
}
