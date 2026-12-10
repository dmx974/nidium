/*
 * Photoreal: image based lighting. From an HDRI (equirectangular RGBE), on the GPU:
 *   - env: the radiance as a cube map (RGBA16F, with mipmaps), drawn as the background
 *   - specular: the radiance prefiltered by GGX for each roughness (one level of the cube per 1/(levels-1))
 *   - irradiance: the cosine convolution (a small cube)
 *   - lut: the split sum BRDF (scale, bias) and the albedo of the Charlie sheen, in one RGBA16F texture
 */

import { GL, FULLSCREEN_VS } from "./gl.js";
import { parseHDR, findSun } from "./hdr.js";

// The direction of a texel of a face of a cube map (uv in [0, 1])
const CUBE_DIR = `
vec3 cubeDir(int face, vec2 uv) {
    vec2 p = uv * 2.0 - 1.0;
    if (face == 0) return normalize(vec3(1.0, -p.y, -p.x));
    if (face == 1) return normalize(vec3(-1.0, -p.y, p.x));
    if (face == 2) return normalize(vec3(p.x, 1.0, p.y));
    if (face == 3) return normalize(vec3(p.x, -1.0, -p.y));
    if (face == 4) return normalize(vec3(p.x, -p.y, 1.0));
    return normalize(vec3(-p.x, -p.y, -1.0));
}`;

const HAMMERSLEY = `
const float PI = 3.14159265359;
vec2 hammersley(uint i, uint n) {
    uint b = i;
    b = (b << 16u) | (b >> 16u);
    b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
    b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
    b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
    b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
    return vec2(float(i) / float(n), float(b) * 2.3283064365386963e-10);
}
vec3 importanceGGX(vec2 xi, vec3 n, float a) {
    float phi = 2.0 * PI * xi.x;
    float cosT = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
    float sinT = sqrt(1.0 - cosT * cosT);
    vec3 h = vec3(cos(phi) * sinT, sin(phi) * sinT, cosT);
    vec3 up = abs(n.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
    vec3 t = normalize(cross(up, n));
    vec3 b = cross(n, t);
    return normalize(t * h.x + b * h.y + n * h.z);
}`;

const EQUIRECT_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uPanorama;
uniform int uFace;
uniform vec2 uSize;
${CUBE_DIR}
vec3 rgbe(vec4 t) {
    if (t.a == 0.0) return vec3(0.0);
    return t.rgb * 255.0 * exp2(t.a * 255.0 - 136.0);
}
vec3 fetchRGBE(vec2 uv) {
    // Bilinear by hand: the exponents can't be interpolated
    vec2 p = uv * uSize - 0.5;
    vec2 f = fract(p);
    ivec2 i = ivec2(floor(p));
    ivec2 sz = ivec2(uSize);
    ivec2 i00 = ivec2((i.x + sz.x) % sz.x, clamp(i.y, 0, sz.y - 1));
    ivec2 i10 = ivec2((i.x + 1 + sz.x) % sz.x, i00.y);
    ivec2 i01 = ivec2(i00.x, clamp(i.y + 1, 0, sz.y - 1));
    ivec2 i11 = ivec2(i10.x, i01.y);
    vec3 a = rgbe(texelFetch(uPanorama, i00, 0)), b = rgbe(texelFetch(uPanorama, i10, 0));
    vec3 c = rgbe(texelFetch(uPanorama, i01, 0)), d = rgbe(texelFetch(uPanorama, i11, 0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
    // Supersample the texel (2x2): the panorama is finer than the cube
    vec3 sum = vec3(0.0);
    vec2 texel = 1.0 / vec2(textureSize(uPanorama, 0)).yy;
    for (int k = 0; k < 4; k++) {
        vec2 o = (vec2(k & 1, k >> 1) - 0.5) * 0.5 / CUBE_SIZE;
        vec3 d = cubeDir(uFace, vUV + o);
        vec2 uv = vec2(0.5 + atan(d.x, -d.z) / (2.0 * 3.14159265359), acos(clamp(d.y, -1.0, 1.0)) / 3.14159265359);
        sum += fetchRGBE(uv);
    }
    // Clamp the sun a bit: a few texels at 100000 make fireflies in the prefiltered levels
    color = vec4(min(sum * 0.25, vec3(65000.0)), 1.0);
}`;

const PREFILTER_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform samplerCube uEnv;
uniform int uFace;
uniform float uRoughness;
uniform float uEnvSize;
${CUBE_DIR}
${HAMMERSLEY}
float D_GGX(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
void main() {
    vec3 n = cubeDir(uFace, vUV);
    float a = uRoughness * uRoughness;
    const uint SAMPLES = 512u;
    vec3 sum = vec3(0.0);
    float w = 0.0;
    for (uint i = 0u; i < SAMPLES; i++) {
        vec3 h = importanceGGX(hammersley(i, SAMPLES), n, a);
        vec3 l = normalize(2.0 * dot(n, h) * h - n);
        float nl = dot(n, l);
        if (nl > 0.0) {
            // Filtered importance sampling: the level of the env whose texel covers the solid angle of the sample
            float nh = max(dot(n, h), 0.0);
            float pdf = D_GGX(nh, a) * 0.25 + 1e-4;
            float saSample = 1.0 / (float(SAMPLES) * pdf);
            float saTexel = 4.0 * PI / (6.0 * uEnvSize * uEnvSize);
            float lod = uRoughness == 0.0 ? 0.0 : max(0.5 * log2(saSample / saTexel) + 1.0, 0.0);
            sum += textureLod(uEnv, l, lod).rgb * nl;
            w += nl;
        }
    }
    color = vec4(sum / max(w, 1e-4), 1.0);
}`;

const IRRADIANCE_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform samplerCube uEnv;
uniform int uFace;
${CUBE_DIR}
const float PI = 3.14159265359;
void main() {
    vec3 n = cubeDir(uFace, vUV);
    vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t = normalize(cross(up, n)), b = cross(n, t);
    vec3 sum = vec3(0.0);
    float count = 0.0;
    for (float phi = 0.0; phi < 2.0 * PI; phi += 0.035) {
        for (float theta = 0.0; theta < 0.5 * PI; theta += 0.035) {
            vec3 l = cos(phi) * sin(theta) * t + sin(phi) * sin(theta) * b + cos(theta) * n;
            sum += textureLod(uEnv, l, 4.0).rgb * cos(theta) * sin(theta);
            count += 1.0;
        }
    }
    color = vec4(PI * sum / count, 1.0);
}`;

const LUT_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
${HAMMERSLEY}
float G_SmithGGX(float nv, float nl, float a) {
    float k = a / 2.0;
    return (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
}
// Charlie sheen distribution and the visibility of Neubelt
float D_Charlie(float a, float nh) {
    float inv = 1.0 / a;
    float s2 = 1.0 - nh * nh;
    return (2.0 + inv) * pow(s2, inv * 0.5) / (2.0 * PI);
}
float V_Neubelt(float nv, float nl) { return clamp(1.0 / (4.0 * (nl + nv - nl * nv)), 0.0, 1.0); }
void main() {
    float nv = max(vUV.x, 1e-3), r = vUV.y;
    float a = r * r;
    vec3 v = vec3(sqrt(1.0 - nv * nv), 0.0, nv);
    vec3 n = vec3(0.0, 0.0, 1.0);
    float A = 0.0, B = 0.0, S = 0.0;
    const uint SAMPLES = 1024u;
    for (uint i = 0u; i < SAMPLES; i++) {
        vec2 xi = hammersley(i, SAMPLES);
        vec3 h = importanceGGX(xi, n, a);
        vec3 l = normalize(2.0 * dot(v, h) * h - v);
        float nl = max(l.z, 0.0), nh = max(h.z, 0.0), vh = max(dot(v, h), 0.0);
        if (nl > 0.0) {
            float g = G_SmithGGX(nv, nl, max(a, 1e-4));
            float gv = g * vh / (nh * nv);
            float fc = pow(1.0 - vh, 5.0);
            A += (1.0 - fc) * gv;
            B += fc * gv;
        }
        // Sheen albedo: uniform sampling of the hemisphere
        float phi = 2.0 * PI * xi.x, ct = xi.y, st = sqrt(1.0 - ct * ct);
        vec3 ls = vec3(cos(phi) * st, sin(phi) * st, ct);
        vec3 hs = normalize(v + ls);
        float sr = max(r, 0.07);
        S += D_Charlie(sr, hs.z) * V_Neubelt(nv, ls.z) * ls.z * 2.0 * PI;
    }
    color = vec4(A / float(SAMPLES), B / float(SAMPLES), S / float(SAMPLES), 1.0);
}`;

export class Environment {
    /*
     * ctx: a gl.js Context; hdr: the result of parseHDR(). Options: size of the env cube (1024), specularSize (256).
     */
    constructor(ctx, hdr, options = {}) {
        const gl = ctx.gl;
        this.ctx = ctx;
        this.size = options.size || 1024;
        this.specularSize = options.specularSize || 256;
        this.specularLevels = 6;
        this.sun = findSun(hdr);

        // The panorama, as it is
        const pano = ctx.texture({ width: hdr.width, height: hdr.height, internalFormat: GL.RGBA8, data: hdr.data, filter: "nearest", mipmaps: false, wrap: "clamp" });

        // Radiance cube
        this.env = ctx.cube({ size: this.size, mipmaps: true });

        for (let f = 0; f < 6; f++) {
            const t = ctx.levelTarget(this.env, 0, f, this.size, this.size);
            ctx.pass(EQUIRECT_FS, t, { uPanorama: pano, uFace: f, uSize: [hdr.width, hdr.height] }, { CUBE_SIZE: this.size + ".0" });
            gl.deleteFramebuffer(t.fb);
        }
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.env.tex);
        gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
        gl.deleteTexture(pano.tex);

        // Prefiltered specular
        this.specular = ctx.cube({ size: this.specularSize, mipmaps: true });
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.specular.tex);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, GL.TEXTURE_MAX_LEVEL, this.specularLevels - 1);
        for (let level = 0; level < this.specularLevels; level++) {
            const s = this.specularSize >> level;
            for (let f = 0; f < 6; f++) {
                const t = ctx.levelTarget(this.specular, level, f, s, s);
                ctx.pass(PREFILTER_FS, t, { uEnv: this.env, uFace: f, uRoughness: level / (this.specularLevels - 1), uEnvSize: this.size });
                gl.deleteFramebuffer(t.fb);
            }
        }

        // Irradiance
        this.irradiance = ctx.cube({ size: 32 });
        for (let f = 0; f < 6; f++) {
            const t = ctx.levelTarget(this.irradiance, 0, f, 32, 32);
            ctx.pass(IRRADIANCE_FS, t, { uEnv: this.env, uFace: f });
            gl.deleteFramebuffer(t.fb);
        }
        this.lut = Environment.lut(ctx);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    static lut(ctx) {
        if (ctx._brdfLUT) return ctx._brdfLUT;
        const t = ctx.target({ width: 128, height: 128, colors: [GL.RGBA16F], depth: false });
        ctx.pass(LUT_FS, t, {});
        ctx._brdfLUT = t.colors[0];
        return ctx._brdfLUT;
    }

    // Reads and converts an .hdr file
    static async load(ctx, path, options) {
        const data = await new Promise((resolve, reject) => File.read(path, (err, d) => (err ? reject(new Error(`${path}: ${err}`)) : resolve(d))));
        return new Environment(ctx, parseHDR(data), options);
    }

    dispose() {
        const gl = this.ctx.gl;
        gl.deleteTexture(this.env.tex);
        gl.deleteTexture(this.specular.tex);
        gl.deleteTexture(this.irradiance.tex);
    }
}

export { FULLSCREEN_VS };
