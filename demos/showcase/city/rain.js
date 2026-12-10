/*
 * Neon Bay: the rain. Drops falling in a box that follows the eye (each drop wraps around it, so they never run
 * out), drawn as thin streaks along their motion as the camera sees it (faster when the car drives into them),
 * and splashes on the ground. Everything moves in the vertex shader: the buffers are made once, a frame only sets
 * a few uniforms. Lit by the sky, the street lamps, the headlights (a beam in the rain) and the neon signs.
 * Instanced (WebGL 2, or ANGLE_instanced_arrays): one quad, one instance per drop. The splashes are where the
 * ground draws its ripples (rippleDrop() of LIGHT_GLSL: one drop per cell of a third of a meter and per cycle).
 * Drawn twice: in the mirrored scene (the puddles reflect it), then in the scene.
 */
"use strict";

const RAIN = { DROPS: 24000, SPLASHES: 7000, BOX: [44, 22, 44], SPLASH_BOX: 26 };

const RAIN_VS = `
attribute vec2 a_corner;        // x across (-1..1), y along the streak (0 head .. 1 tail)
attribute vec4 i_seed;          // a random point in the box (xyz) and a random number (w)
uniform mat4 u_viewProj;
uniform vec3 u_box;
uniform vec3 u_fall;            // velocity of the rain (wind included)
uniform vec3 u_camVel;          // velocity of the eye
uniform float u_amount;         // 0..1: the share of the drops that fall
uniform float u_splash;         // 1: draws the splashes
varying vec3 v_color;
varying vec2 v_uv;
varying float v_alpha;
// The light a drop scatters toward the eye: the sky (the color of the fog), the local lights (headlights, signs,
// and the glow of the 6 street lamps nearest to the eye)
vec3 lightAt(vec3 p) {
    vec3 c = u_fogColor * 3.0;
    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
        if (float(i) >= u_lightCount) break;
        vec3 d = u_lightPos[i].xyz - p;
        float d2 = dot(d, d);
        float att = 1.0 / (d2 + 1.0);
        if (u_lightCol[i].w > -1.5) att *= smoothstep(u_lightCol[i].w - 0.05, u_lightCol[i].w + 0.05, dot(-d * inversesqrt(d2), u_lightDir[i].xyz));
        c += u_lightCol[i].rgb * att * (u_lightPos[i].w < 0.1 ? 0.5 : 0.35);
    }
    return c;
}
void main() {
    vec3 p, along, across;
    float len, w;
    if (u_splash < 0.5) {
        vec3 vel = u_fall * (0.85 + 0.3 * i_seed.w);
        // In the box around the eye, falling: wraps when it leaves the box
        p = mod(i_seed.xyz * u_box + vel * u_time - u_eye + u_box * 0.5, u_box) - u_box * 0.5 + u_eye;
        // A streak along the motion the camera sees in about 1/30 s
        vec3 rel = vel - u_camVel;
        len = clamp(length(rel) * 0.03, 0.12, 1.2);
        along = normalize(rel);
        vec3 toEye = u_eye - p;
        w = max(0.0035, length(toEye) * 0.0011);
        across = normalize(cross(along, toEye));
        vec3 pos = p - along * len * a_corner.y + across * a_corner.x * w;
        v_alpha = (i_seed.w < u_amount ? 1.0 : 0.0) * clamp(0.004 / w, 0.0, 1.0) * 0.55
            * step(CITYGROUND(p.z), pos.y) * smoothstep(0.0, 1.5, length(toEye)) * (1.0 - smoothstep(u_box.x * 0.35, u_box.x * 0.5, length(toEye.xz)));
        v_color = lightAt(p);
        v_uv = a_corner;
        gl_Position = u_viewProj * vec4(pos, 1.0);
    } else {
        // A splash: the drop of a cell of the ground (a random one near the eye) at its impact, a crown that opens
        // in a fifth of the cycle; the ground's ripple goes on from there
        float k = step(0.5, i_seed.z);
        vec2 cell = floor(u_eye.xz * 3.0 + k * 17.3) + floor((i_seed.xy - 0.5) * u_box.x * 3.0), q;
        float phase = rippleDrop(cell, k, q), x = phase / 0.2;
        p = vec3(q.x, CITYGROUND(q.y) + 0.015, q.y);
        float r = 0.015 + 0.06 * min(x, 1.0);
        vec3 pos = p + vec3(a_corner.x * r, 0.0, (a_corner.y * 2.0 - 1.0) * r);
        v_alpha = (i_seed.w < u_amount ? 1.0 : 0.0) * (1.0 - smoothstep(0.6, 1.0, x)) * 0.45 * (1.0 - smoothstep(u_box.x * 0.3, u_box.x * 0.5, length(p.xz - u_eye.xz)));
        v_color = lightAt(p + vec3(0.0, 0.3, 0.0)) * 0.6;
        v_uv = vec2(a_corner.x, a_corner.y * 2.0 - 1.0);
        gl_Position = u_viewProj * vec4(pos, 1.0);
    }
}`;

const RAIN_FS = `
varying vec3 v_color;
varying vec2 v_uv;
varying float v_alpha;
uniform float u_splash;
void main() {
    float a;
    if (u_splash < 0.5) a = (1.0 - v_uv.x * v_uv.x) * (1.0 - 0.7 * v_uv.y);           // soft edges, fainter tail
    else { float r = length(v_uv); a = 0.5 * smoothstep(0.6, 0.85, r) * (1.0 - smoothstep(0.85, 1.0, r)) + 0.6 * (1.0 - smoothstep(0.0, 0.5, r)); }
    a *= v_alpha;
    if (a < 0.003) discard;
#ifdef HDR
    // Added to linear light, tone mapped after: on the dark the same light shows much more than when it was added
    // to tone mapped colors
    vec4 o = finish(v_color * 0.6 * 0.12);
#else
    vec4 o = finish(v_color * 0.6);
#endif
    gl_FragColor = vec4(o.rgb, a);
}`;

class RainRenderer {
    constructor(gl, ext, defines) {
        this.gl = gl; this.ext = ext;
        // The ground of the city in GLSL (CITY.groundY)
        const ground = "(min(0.0, -(" + "z - " + CITY.BEACH.toFixed(1) + ") * " + CITY.SLOPE.toFixed(4) + "))";
        const src = (s) => s.replace(/CITYGROUND\(([^()]*)\)/g, (m, z) => ground.replace("z", "(" + z + ")"));
        const head = (defines || "") + "precision highp float;\n" + LIGHT_GLSL;
        this.prog = GLU.program(gl, head + src(RAIN_VS), head + RAIN_FS, "rain");
        this.quad = GLU.buffer(gl, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]));
        const rnd = rng(1709), make = (n) => {
            const d = new Float32Array(n * 4);
            for (let i = 0; i < d.length; i++) d[i] = rnd();
            return GLU.buffer(gl, d);
        };
        this.drops = make(RAIN.DROPS);
        this.splashes = make(RAIN.SPLASHES);
        this.box = new Float32Array(RAIN.BOX);
        // WebGL 2: a vertex array per kind (the quad, the seeds by instance), made once
        if (gl.createVertexArray) {
            const a = this.prog.a;
            this.vaos = [this.drops, this.splashes].map((seeds) => {
                const v = gl.createVertexArray();
                gl.bindVertexArray(v);
                gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
                gl.enableVertexAttribArray(a.a_corner);
                gl.vertexAttribPointer(a.a_corner, 2, gl.FLOAT, false, 0, 0);
                gl.bindBuffer(gl.ARRAY_BUFFER, seeds);
                gl.enableVertexAttribArray(a.i_seed);
                gl.vertexAttribPointer(a.i_seed, 4, gl.FLOAT, false, 0, 0);
                gl.vertexAttribDivisor(a.i_seed, 1);
                gl.bindVertexArray(null);
                return v;
            });
        }
    }

    /* The target is bound, the depth of the opaque scene in it; amount 0..1; camVel [x, y, z]. viewProj: the
       view (the mirrored one for the reflection: the same drops around the eye, without the splashes) */
    draw(renderer, env, amount, camVel, wind, viewProj, mirrored) {
        if (amount < 0.01) return;
        const gl = this.gl, ext = this.ext, p = this.prog, a = p.a, u = p.u;
        renderer.common(p, env, viewProj);
        gl.uniform3f(u.u_fall, wind, -9.0, wind * 0.3);
        gl.uniform3f(u.u_camVel, camVel[0], camVel[1], camVel[2]);
        gl.uniform1f(u.u_amount, amount);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);   // adds light; the alpha (bloom) is kept
        gl.depthMask(false);
        if (this.vaos) {
            for (let s = 0; s < (mirrored ? 1 : 2); s++) {
                gl.uniform1f(u.u_splash, s);
                if (s) gl.uniform3f(u.u_box, RAIN.SPLASH_BOX, 1, RAIN.SPLASH_BOX);
                else gl.uniform3f(u.u_box, this.box[0], this.box[1], this.box[2]);
                gl.bindVertexArray(this.vaos[s]);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s ? RAIN.SPLASHES : RAIN.DROPS);
            }
            gl.bindVertexArray(null);
            gl.depthMask(true);
            gl.disable(gl.BLEND);
            return;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(a.a_corner);
        gl.vertexAttribPointer(a.a_corner, 2, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(a.i_seed);
        ext.vertexAttribDivisorANGLE(a.i_seed, 1);
        for (let s = 0; s < (mirrored ? 1 : 2); s++) {
            gl.uniform1f(u.u_splash, s);
            if (s) gl.uniform3f(u.u_box, RAIN.SPLASH_BOX, 1, RAIN.SPLASH_BOX);
            else gl.uniform3f(u.u_box, this.box[0], this.box[1], this.box[2]);
            gl.bindBuffer(gl.ARRAY_BUFFER, s ? this.splashes : this.drops);
            gl.vertexAttribPointer(a.i_seed, 4, gl.FLOAT, false, 0, 0);
            ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, s ? RAIN.SPLASHES : RAIN.DROPS);
        }
        ext.vertexAttribDivisorANGLE(a.i_seed, 0);
        gl.disableVertexAttribArray(a.i_seed);
        gl.disableVertexAttribArray(a.a_corner);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
    }
}
