/*
 * Helios Command: what happens to a frame after the scene is drawn. The scene goes in a float texture (HDR) with
 * a depth texture, then:
 *   - depth of field: a half size gather of 32 taps on a spiral, each one weighted by its own circle of confusion
 *     (a blurred foreground bleeds over what is sharp, a sharp object doesn't bleed over the blurred background)
 *   - bloom: a threshold, 6 levels of downsampling, then back up, each level added to the one above
 *   - the composite on the canvas: chromatic aberration and a radial streak while the camera flies, tone mapping,
 *     a vignette, grain
 */
"use strict";

const POST_VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const POST_BRIGHT = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_px;
uniform float u_threshold;
varying vec2 v_uv;
void main() {
    vec3 c = texture2D(u_tex, v_uv + u_px * vec2(-0.5, -0.5)).rgb + texture2D(u_tex, v_uv + u_px * vec2(0.5, -0.5)).rgb +
             texture2D(u_tex, v_uv + u_px * vec2(-0.5, 0.5)).rgb + texture2D(u_tex, v_uv + u_px * vec2(0.5, 0.5)).rgb;
    c = min(c * 0.25, vec3(24.0));
    float l = max(c.r, max(c.g, c.b));
    float k = max(l - u_threshold, 0.0) / max(l, 0.0001);
    gl_FragColor = vec4(c * k, 1.0);
}
`;

const POST_DOWN = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_px;
varying vec2 v_uv;
void main() {
    vec3 c = texture2D(u_tex, v_uv).rgb * 4.0;
    c += texture2D(u_tex, v_uv + u_px * vec2(-1.0, -1.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(1.0, -1.0)).rgb;
    c += texture2D(u_tex, v_uv + u_px * vec2(-1.0, 1.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(1.0, 1.0)).rgb;
    gl_FragColor = vec4(c / 8.0, 1.0);
}
`;

const POST_UP = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_px;
uniform float u_gain;
varying vec2 v_uv;
void main() {
    vec3 c = texture2D(u_tex, v_uv + u_px * vec2(-2.0, 0.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(2.0, 0.0)).rgb +
             texture2D(u_tex, v_uv + u_px * vec2(0.0, -2.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(0.0, 2.0)).rgb;
    c += (texture2D(u_tex, v_uv + u_px * vec2(-1.0, -1.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(1.0, -1.0)).rgb +
          texture2D(u_tex, v_uv + u_px * vec2(-1.0, 1.0)).rgb + texture2D(u_tex, v_uv + u_px * vec2(1.0, 1.0)).rgb) * 2.0;
    gl_FragColor = vec4(c / 12.0 * u_gain, 1.0);
}
`;

const POST_COC = `
uniform float u_near, u_far, u_focus, u_range, u_fall, u_sky;
float linearDepth(float d) { float z = d * 2.0 - 1.0; return 2.0 * u_near * u_far / (u_far + u_near - z * (u_far - u_near)); }
// The circle of confusion, 0 (sharp) to 1, from a value of the depth texture
float coc(float d) {
    if (d > 0.99999) return u_sky;
    return clamp((abs(linearDepth(d) - u_focus) - u_range) / u_fall, 0.0, 1.0);
}
`;

const POST_DOF = `
precision highp float;
uniform sampler2D u_tex, u_depth;
uniform vec2 u_px;
uniform float u_radius;
varying vec2 v_uv;
` + POST_COC + `
void main() {
    float d0 = texture2D(u_depth, v_uv).r;
    float c0 = coc(d0);
    vec3 acc = texture2D(u_tex, v_uv).rgb;
    float wsum = 1.0, csum = c0;
    for (int i = 1; i <= 32; i++) {
        float fi = float(i);
        float r = sqrt(fi / 32.0);
        float a = fi * 2.39996;
        vec2 uv = v_uv + vec2(cos(a), sin(a)) * r * u_radius * u_px;
        float ds = texture2D(u_depth, uv).r;
        float cs = coc(ds);
        // The disc of the sample reaches this pixel; what is behind only bleeds if this pixel is blurred too
        float w = smoothstep(r - 0.15, r + 0.05, cs);
        if (ds > d0 + 0.00002) w *= smoothstep(r - 0.15, r + 0.05, c0);
        acc += min(texture2D(u_tex, uv).rgb, vec3(16.0)) * w;
        wsum += w;
        csum += cs * w;
    }
    gl_FragColor = vec4(acc / wsum, max(c0, csum / wsum));
}
`;

const POST_COMPOSITE = `
precision highp float;
uniform sampler2D u_scene, u_bloom, u_dof;
uniform vec2 u_res;
uniform float u_time, u_bloomGain, u_warp, u_exposure, u_flash, u_ratio;
uniform vec3 u_tint;
varying vec2 v_uv;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 sharpOrBlurred(vec2 uv) {
    vec4 d = texture2D(u_dof, uv);
    return mix(texture2D(u_scene, uv).rgb, d.rgb, smoothstep(0.03, 0.4, d.a));
}
void main() {
    vec2 d = v_uv - 0.5;
    float r2 = dot(d, d);
    // The aberration grows towards the corners, and with the speed of the camera
    float ca = (0.0012 + u_warp * 0.012) * (0.3 + r2 * 3.0);
    vec3 col;
    if (u_warp > 0.01) {
        // A radial streak while flying
        col = vec3(0.0);
        for (int i = 0; i < 6; i++) {
            float k = 1.0 - float(i) * 0.012 * u_warp * (0.5 + r2 * 4.0);
            col.r += sharpOrBlurred(0.5 + d * (k + ca)).r;
            col.g += sharpOrBlurred(0.5 + d * k).g;
            col.b += sharpOrBlurred(0.5 + d * (k - ca)).b;
        }
        col /= 6.0;
    } else {
        col = vec3(sharpOrBlurred(0.5 + d * (1.0 + ca)).r, sharpOrBlurred(v_uv).g, sharpOrBlurred(0.5 + d * (1.0 - ca)).b);
    }
    vec3 bloom = texture2D(u_bloom, v_uv).rgb;
    col += bloom * u_bloomGain;
    col *= u_exposure;
    col += u_tint * u_flash * (0.3 + r2);
    // ACES (the fit of Narkowicz)
    col = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), 0.0, 1.0);
    col = pow(col, vec3(1.0 / 2.2));
    col *= 1.0 - smoothstep(0.18, 0.95, r2) * 0.75;
    // The grain: one per point
    col += (hash(floor(gl_FragCoord.xy / u_ratio) + 0.5 + fract(u_time) * 91.7) - 0.5) * 0.022;
    gl_FragColor = vec4(col, 1.0);
}
`;

class Post {
    constructor(gl) {
        this.gl = gl;
        this.bright = GX.program(gl, POST_VS, POST_BRIGHT, "bright");
        this.down = GX.program(gl, POST_VS, POST_DOWN, "down");
        this.up = GX.program(gl, POST_VS, POST_UP, "up");
        this.dof = GX.program(gl, POST_VS, POST_DOF, "dof");
        this.composite = GX.program(gl, POST_VS, POST_COMPOSITE, "composite");
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
        this.levels = [];
        // What the room changes: the plane in focus (distance), how deep it is, and the look
        this.focus = 30;
        this.range = 6;
        this.fall = 40;
        this.dofRadius = 14;
        this.bloomGain = 0.85;
        this.threshold = 0.9;
        this.exposure = 1.0;
        this.warp = 0;
        this.flash = 0;
        this.tint = [0.3, 0.9, 1.0];
    }

    // The pixels of the drawing buffer. Only the scene has them all: the blurs are made from the points, so that they are
    // as wide on every display (and cost the same)
    resize(w, h) {
        const gl = this.gl;
        GX.free(gl, this.scene);
        GX.free(gl, this.half);
        for (const l of this.levels) GX.free(gl, l);
        this.w = w;
        this.h = h;
        this.scene = GX.target(gl, w, h, { float: true, depth: true, samples: GX.samples });
        const pw = this.pw = Math.round(w / GX.ratio), ph = this.ph = Math.round(h / GX.ratio);
        this.half = GX.target(gl, Math.max(1, pw >> 1), Math.max(1, ph >> 1), { float: true });
        this.levels = [];
        let lw = pw >> 1, lh = ph >> 1;
        for (let i = 0; i < 6 && lw > 8 && lh > 8; i++) {
            this.levels.push(GX.target(gl, lw, lh, { float: true }));
            lw >>= 1;
            lh >>= 1;
        }
    }

    // The scene is drawn between begin() and end()
    begin() {
        const gl = this.gl;
        GX.bind(gl, this.scene);
        gl.clearColor(0, 0, 0, 1);
        gl.clearDepth(1);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    pass(prog, target, uniforms, textures) {
        const gl = this.gl;
        if (target) {
            GX.bind(gl, target);
        } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, this.w, this.h);
        }
        gl.useProgram(prog.p);
        GX.set(gl, prog, uniforms);
        let unit = 0;
        for (const name in textures) GX.tex(gl, prog, name, unit++, textures[name]);
        GX.draw(gl, prog, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
    }

    end(cam, time) {
        const gl = this.gl, L = this.levels;
        // resolved: somebody already did it, and drew in the texture of the scene since (the shafts of Orbital Foundry)
        if (!this.resolved) GX.resolve(gl, this.scene);
        this.resolved = false;
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);

        this.pass(this.dof, this.half, {
            u_px: [1 / this.pw, 1 / this.ph], u_radius: this.dofRadius, u_near: cam.near, u_far: cam.far,
            u_focus: this.focus, u_range: this.range, u_fall: this.fall, u_sky: 0.12
        }, { u_tex: this.scene.tex, u_depth: this.scene.depth });

        this.pass(this.bright, L[0], { u_px: [1 / this.pw, 1 / this.ph], u_threshold: this.threshold }, { u_tex: this.scene.tex });
        for (let i = 1; i < L.length; i++) {
            this.pass(this.down, L[i], { u_px: [1 / L[i - 1].w, 1 / L[i - 1].h] }, { u_tex: L[i - 1].tex });
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        for (let i = L.length - 1; i > 0; i--) {
            this.pass(this.up, L[i - 1], { u_px: [1 / L[i].w, 1 / L[i].h], u_gain: 0.92 }, { u_tex: L[i].tex });
        }
        gl.disable(gl.BLEND);

        this.pass(this.composite, null, {
            u_res: [this.w, this.h], u_time: time, u_bloomGain: this.bloomGain / L.length * 2.2, u_warp: this.warp,
            u_exposure: this.exposure, u_flash: this.flash, u_tint: this.tint
        }, { u_scene: this.scene.tex, u_bloom: L[0].tex, u_dof: this.half.tex });
        gl.depthMask(true);
    }
}
