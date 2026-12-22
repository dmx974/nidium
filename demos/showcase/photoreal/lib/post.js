/*
 * Photoreal: the screen space passes. Fragment shaders of FULLSCREEN_VS (gl.js), run by Context.pass():
 * SSAO and its blur, volumetric light (raymarched through the sun's shadow cascades), TAA, depth of field,
 * bloom (down and up chains), and the final composition (exposure, tone mapping, grading, lens effects).
 */

const DEPTH_UTILS = `
uniform sampler2D uDepth;
uniform mat4 uInvProj;
vec3 viewPos(vec2 uv) {
    float d = texture(uDepth, uv).r;
    vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// Scalable ambient obscurance (McGuire 2012), 16 taps on a spiral, rotated per pixel and per frame
export const SSAO_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
${DEPTH_UTILS}
uniform sampler2D uNormals;
uniform float uRadius;       // meters
uniform float uIntensity;
uniform float uProjScale;    // pixels of 1 m at 1 m
uniform float uFrame;
uniform vec2 uTexel;
void main() {
    float d = texture(uDepth, vUV).r;
    if (d >= 1.0) { color = vec4(1.0); return; }
    vec3 p = viewPos(vUV);
    vec3 n = normalize(texture(uNormals, vUV).xyz);
    float rPx = uProjScale * uRadius / -p.z;
    float rot = (ign(gl_FragCoord.xy) + uFrame * 0.618034) * 6.2831853;
    const int N = 16;
    float sum = 0.0;
    float r2 = uRadius * uRadius;
    for (int i = 0; i < N; i++) {
        float t = (float(i) + 0.5) / float(N);
        float a = t * 43.98229715 + rot; // 7 turns
        vec2 o = vec2(cos(a), sin(a)) * t * max(rPx, 2.0);
        vec2 suv = vUV + o * uTexel;
        if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
        vec3 q = viewPos(suv);
        vec3 v = q - p;
        float vv = dot(v, v), vn = dot(v, n);
        float f = max(r2 - vv, 0.0);
        sum += f * f * f * max((vn - 0.002 * -p.z) / (vv + 0.01), 0.0);
    }
    float ao = max(0.0, 1.0 - sum * uIntensity * 5.0 / (r2 * r2 * r2 * float(N)));
    color = vec4(ao, -p.z, 0.0, 1.0);
}`;

// Depth aware blur of the AO (separable: uDir is one texel along x or y)
export const SSAO_BLUR_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uAO;
uniform vec2 uDir;
void main() {
    vec2 c = texture(uAO, vUV).rg;
    float sum = c.r, w = 1.0;
    for (int i = -4; i <= 4; i++) {
        if (i == 0) continue;
        vec2 s = texture(uAO, vUV + uDir * float(i) * 1.5).rg;
        float k = exp(-float(i * i) / 18.0) * max(0.0, 1.0 - abs(s.g - c.g) / (0.05 * c.g + 0.01));
        sum += s.r * k;
        w += k;
    }
    color = vec4(sum / w, c.g, 0.0, 1.0);
}`;

/*
 * Volumetric light: the camera ray is marched to the depth of the pixel through the shadow cascades of the sun;
 * each lit step scatters the sun (Henyey-Greenstein phase) and the ambient light, in an exponential height fog.
 * Output: in scattered light (rgb) and transmittance (a), at a lower resolution, composed after a blur.
 */
export const VOLUMETRIC_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
${DEPTH_UTILS}
uniform mat4 uInvView;
uniform vec3 uCameraPos;
uniform highp sampler2DArrayShadow uShadowMap;
uniform mat4 uShadowMatrix[4];
uniform vec4 uCascadeSplits;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uDensity;
uniform vec2 uFogHeight;     // base, falloff
uniform float uAnisotropy;
uniform float uFrame;
uniform float uMaxDistance;
uniform vec4 uNoise;          // wind (xz), scale, amount: drifting density
uniform float uSunShadow;     // 1 when the cascades exist
uniform int uLightCount;      // the points and spots of the scene (same arrays as the main pass)
uniform vec4 uLightPos[16];
uniform vec4 uLightColor[16];
uniform vec4 uLightDir[16];
uniform vec4 uLightCone[16];
uniform float uLightScatter;  // how much of the points and spots the medium scatters
uniform int uHasCookie;       // the sun through stained glass (see sunCookie() of the mesh shader)
uniform sampler2D uCookie;
uniform vec3 uCookieOrigin, uCookieU, uCookieV, uCookieN;
const float PI = 3.14159265;
vec3 sunCookie(vec3 p, vec3 l) {
    float dn = dot(uCookieN, l);
    if (abs(dn) < 1e-4) return vec3(1.0);
    float t = dot(uCookieOrigin - p, uCookieN) / dn;
    if (t <= 0.0) return vec3(1.0);
    vec3 q = p + l * t - uCookieOrigin;
    vec2 uv = vec2(dot(q, uCookieU), dot(q, uCookieV));
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(1.0);
    return textureLod(uCookie, uv, 1.5).rgb;
}
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n = dot(i, vec3(1.0, 57.0, 113.0));
    vec4 h = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453);
    vec4 h2 = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
    return mix(mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y), mix(mix(h2.x, h2.y, f.x), mix(h2.z, h2.w, f.x), f.y), f.z);
}
void main() {
    vec3 vp = viewPos(vUV);
    float dist = min(length(vp), uMaxDistance);
    vec3 dirV = normalize(vp);
    vec3 dir = mat3(uInvView) * dirV;
    const int STEPS = 48;
    float stepLen = dist / float(STEPS);
    float jitter = fract(ign(gl_FragCoord.xy) + uFrame * 0.618034);
    float phase = hg(dot(dir, normalize(uSunDir)), uAnisotropy);
    vec3 scatter = vec3(0.0);
    float trans = 1.0;
    for (int i = 0; i < STEPS; i++) {
        float t = (float(i) + jitter) * stepLen;
        vec3 p = uCameraPos + dir * t;
        float viewZ = t * -dirV.z;
        float dens = uDensity * exp(-max(p.y - uFogHeight.x, 0.0) * uFogHeight.y);
        if (uNoise.w > 0.0) dens *= mix(1.0, noise3(p * uNoise.z + vec3(uNoise.x, 0.0, uNoise.y)) * 2.0, uNoise.w);
        int c = viewZ < uCascadeSplits.x ? 0 : viewZ < uCascadeSplits.y ? 1 : viewZ < uCascadeSplits.z ? 2 : 3;
        float lit = 1.0;
        if (uSunShadow > 0.5 && viewZ < uCascadeSplits.w) {
            vec4 s = uShadowMatrix[c] * vec4(p, 1.0);
            s.xyz = s.xyz * 0.5 + 0.5;
            lit = texture(uShadowMap, vec4(s.xy, float(c), s.z - 0.001));
        }
        vec3 sunC = uSunColor;
        if (uHasCookie == 1 && lit > 0.0) sunC *= sunCookie(p, normalize(uSunDir));
        vec3 inscatter = sunC * phase * lit + uAmbient / (4.0 * PI);
        // The halos of the lamps and the beams of the spots (no shadow)
        for (int k = 0; k < 16; k++) {
            if (k >= uLightCount || uLightScatter <= 0.0) break;
            if (uLightCone[k].w > 1.5) continue;  // a fill (diffuse, halo: false): a bounce of light, not a lamp
            vec3 toL = uLightPos[k].xyz - p;
            float d2 = dot(toL, toL);
            float range = uLightColor[k].w;
            float win = range > 0.0 ? pow(clamp(1.0 - pow(d2 / (range * range), 2.0), 0.0, 1.0), 2.0) : 1.0;
            if (win <= 0.0) continue;
            vec3 l = toL * inversesqrt(d2);
            float att = win / max(d2, 0.04);
            if (uLightPos[k].w > 0.5) att *= smoothstep(uLightCone[k].y, uLightCone[k].x, dot(-l, uLightDir[k].xyz));
            inscatter += uLightColor[k].rgb * att * hg(dot(dir, l), uAnisotropy * 0.5) * uLightScatter;
        }
        inscatter *= dens;
        float ext = exp(-dens * stepLen);
        scatter += trans * inscatter * (1.0 - ext) / max(dens, 1e-6);
        trans *= ext;
    }
    color = vec4(scatter, trans);
}`;

// Upsamples the volumetric light (depth aware) and composes it on the HDR image
export const VOLUMETRIC_APPLY_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uScene;
uniform sampler2D uVolume;
uniform vec2 uVolumeTexel;
void main() {
    vec4 v = vec4(0.0);
    float w = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        float k = (x == 0 && y == 0) ? 2.0 : 1.0;
        v += texture(uVolume, vUV + vec2(x, y) * uVolumeTexel) * k;
        w += k;
    }
    v /= w;
    vec3 c = texture(uScene, vUV).rgb;
    color = vec4(c * v.a + v.rgb, 1.0);
}`;

/*
 * Temporal anti aliasing: the history is reprojected with the depth (static scene, moving camera), clipped to
 * the color box of the 3x3 neighborhood (YCoCg) and blended. Moving objects (turntable) are handled by the clip.
 */
export const TAA_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uCurrent;
uniform sampler2D uHistory;
uniform sampler2D uDepth;
uniform mat4 uReproject;     // previous view projection * inverse of the current (unjittered) one
uniform vec2 uTexel;
uniform float uBlend;        // weight of the history
uniform int uReset;
uniform vec2 uJitter;        // of the current frame, in uv
uniform float uRatio;        // pixels per point
vec3 toYCoCg(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromYCoCg(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 tonemap(vec3 c) { c = any(isnan(c)) ? vec3(0.0) : clamp(c, vec3(0.0), vec3(60000.0)); return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 untonemap(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
// Catmull-Rom filtering of the history, in 5 taps
vec3 sampleHistory(vec2 uv) {
    vec2 size = 1.0 / uTexel;
    vec2 pos = uv * size;
    vec2 c = floor(pos - 0.5) + 0.5;
    vec2 f = pos - c;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 tc12 = (c + w2 / w12) * uTexel;
    vec2 tc0 = (c - 1.0) * uTexel, tc3 = (c + 2.0) * uTexel;
    vec3 r = texture(uHistory, vec2(tc12.x, tc0.y)).rgb * (w12.x * w0.y)
        + texture(uHistory, vec2(tc0.x, tc12.y)).rgb * (w0.x * w12.y)
        + texture(uHistory, tc12).rgb * (w12.x * w12.y)
        + texture(uHistory, vec2(tc3.x, tc12.y)).rgb * (w3.x * w12.y)
        + texture(uHistory, vec2(tc12.x, tc3.y)).rgb * (w12.x * w3.y);
    float w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
    return max(r / w, vec3(0.0));
}
void main() {
    // The current image without its jitter
    vec2 uv = vUV;
    vec3 cur = tonemap(texture(uCurrent, uv).rgb);
    if (uReset == 1) { color = vec4(untonemap(cur), 1.0); return; }
    vec3 m1 = vec3(0.0), m2 = vec3(0.0);
    float closest = 1.0;
    vec2 closestUV = uv;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(x, y) * uTexel;
        vec3 s = toYCoCg(tonemap(texture(uCurrent, uv + o).rgb));
        m1 += s; m2 += s * s;
        float d = texture(uDepth, uv + o).r;
        if (d < closest) { closest = d; closestUV = uv + o; }
    }
    m1 /= 9.0; m2 /= 9.0;
    vec3 sigma = sqrt(max(m2 - m1 * m1, 0.0));
    vec3 lo = m1 - sigma * 1.25, hi = m1 + sigma * 1.25;
    // Reprojection of the closest depth of the neighborhood (edges keep their history)
    vec4 prev = uReproject * vec4(uv * 2.0 - 1.0, closest * 2.0 - 1.0, 1.0);
    vec2 puv = (prev.xy / prev.w) * 0.5 + 0.5;
    if (puv.x < 0.0 || puv.y < 0.0 || puv.x > 1.0 || puv.y > 1.0) { color = vec4(untonemap(cur), 1.0); return; }
    vec3 hist = toYCoCg(tonemap(sampleHistory(puv)));
    // Clip towards the center of the box
    vec3 center = (lo + hi) * 0.5, ext = (hi - lo) * 0.5 + 1e-4;
    vec3 off = hist - center;
    vec3 ts = abs(off / ext);
    float m = max(ts.x, max(ts.y, ts.z));
    if (m > 1.0) hist = center + off / m;
    hist = fromYCoCg(hist);
    float motion = length((puv - uv) / uTexel) / uRatio;
    float blend = uBlend * clamp(1.0 - motion * 0.02, 0.6, 1.0);
    color = vec4(untonemap(mix(cur, hist, blend)), 1.0);
}`;

// Circle of confusion (points, signed: < 0 in front of the focus) at the half resolution, with the color
export const DOF_PREPARE_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uScene;
uniform sampler2D uDepth;
uniform vec2 uClip;          // near, far
uniform float uFocus;        // meters
uniform float uAperture;     // points of CoC at infinity
uniform float uMaxCoC;
uniform vec2 uTexel;         // of a picture with one pixel per point
float linearDepth(float d) { float z = d * 2.0 - 1.0; return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - z * (uClip.y - uClip.x)); }
void main() {
    vec3 c = vec3(0.0);
    float coc = 0.0;
    for (int i = 0; i < 4; i++) {
        vec2 o = (vec2(i & 1, i >> 1) - 0.5) * uTexel;
        c += texture(uScene, vUV + o).rgb;
        float z = linearDepth(texture(uDepth, vUV + o).r);
        float k = clamp(uAperture * (1.0 - uFocus / z), -uMaxCoC, uMaxCoC);
        coc = abs(k) > abs(coc) ? k : coc;
    }
    // Weight bright pixels less for the gather: bokeh without fireflies
    c *= 0.25;
    color = vec4(c / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.0), coc);
}`;

// Gather of the bokeh, 64 taps on the golden angle spiral (scatter as gather: a sample counts if its CoC reaches)
export const DOF_BLUR_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uPrepared;
uniform vec2 uTexel;         // of the half resolution
uniform float uMaxCoC;       // in half resolution pixels
void main() {
    vec4 center = texture(uPrepared, vUV);
    float cc = abs(center.a) * 0.5;
    vec3 acc = center.rgb;
    float w = 1.0;
    const int N = 64;
    for (int i = 1; i < N; i++) {
        float r = sqrt(float(i) / float(N)) * uMaxCoC;
        float a = float(i) * 2.39996323;
        vec2 o = vec2(cos(a), sin(a)) * r;
        vec4 s = texture(uPrepared, vUV + o * uTexel);
        float sc = abs(s.a) * 0.5;
        // In front (negative CoC) bleeds over the background; behind only where the center is blurred too
        float reach = s.a < center.a ? sc : min(sc, cc * 2.0);
        float k = smoothstep(r - 1.0, r + 1.0, reach);
        acc += s.rgb * k;
        w += k;
    }
    color = vec4(acc / w, center.a);
}`;

export const DOF_APPLY_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uScene;
uniform sampler2D uBlurred;
void main() {
    vec4 b = texture(uBlurred, vUV);
    vec3 c = texture(uScene, vUV).rgb;
    float k = smoothstep(0.5, 2.0, abs(b.a));
    color = vec4(mix(c, b.rgb, k), 1.0);
}`;

// The picture at one pixel per point, each one the mean of the pixels it has
export const POINT_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uSource;
uniform vec2 uTexel;         // of the target
void main() {
    vec2 q = uTexel * 0.25;
    color = (texture(uSource, vUV + q) + texture(uSource, vUV - q) + texture(uSource, vUV + vec2(q.x, -q.y)) + texture(uSource, vUV + vec2(-q.x, q.y))) * 0.25;
}`;

// Bloom: 13 taps downsample (Jimenez 2014), Karis average on the first level to stop the fireflies
export const BLOOM_DOWN_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform int uFirst;
float karis(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.25); }
void main() {
    vec2 t = uTexel;
    vec3 a = texture(uSource, vUV + t * vec2(-2, 2)).rgb, b = texture(uSource, vUV + t * vec2(0, 2)).rgb, c = texture(uSource, vUV + t * vec2(2, 2)).rgb;
    vec3 d = texture(uSource, vUV + t * vec2(-2, 0)).rgb, e = texture(uSource, vUV).rgb, f = texture(uSource, vUV + t * vec2(2, 0)).rgb;
    vec3 g = texture(uSource, vUV + t * vec2(-2, -2)).rgb, h = texture(uSource, vUV + t * vec2(0, -2)).rgb, i = texture(uSource, vUV + t * vec2(2, -2)).rgb;
    vec3 j = texture(uSource, vUV + t * vec2(-1, 1)).rgb, k = texture(uSource, vUV + t * vec2(1, 1)).rgb;
    vec3 l = texture(uSource, vUV + t * vec2(-1, -1)).rgb, m = texture(uSource, vUV + t * vec2(1, -1)).rgb;
    vec3 r;
    if (uFirst == 1) {
        vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
        float w0 = karis(g0), w1 = karis(g1), w2 = karis(g2), w3 = karis(g3), w4 = karis(g4);
        r = (g0 * w0 * 0.125 + g1 * w1 * 0.125 + g2 * w2 * 0.125 + g3 * w3 * 0.125 + g4 * w4 * 0.5) / (w0 * 0.125 + w1 * 0.125 + w2 * 0.125 + w3 * 0.125 + w4 * 0.5);
    } else {
        r = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    }
    color = vec4(max(r, vec3(0.0)), 1.0);
}`;

// 3x3 tent upsample, added to the level above (blending done by the GL: ONE, ONE)
export const BLOOM_UP_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uRadius;
void main() {
    vec2 t = uTexel * uRadius;
    vec3 r = texture(uSource, vUV).rgb * 4.0;
    r += (texture(uSource, vUV + vec2(-t.x, 0)).rgb + texture(uSource, vUV + vec2(t.x, 0)).rgb + texture(uSource, vUV + vec2(0, -t.y)).rgb + texture(uSource, vUV + vec2(0, t.y)).rgb) * 2.0;
    r += texture(uSource, vUV - t).rgb + texture(uSource, vUV + t).rgb + texture(uSource, vUV + vec2(-t.x, t.y)).rgb + texture(uSource, vUV + vec2(t.x, -t.y)).rgb;
    color = vec4(r / 16.0, 1.0);
}`;

/*
 * The final image: bloom, exposure, white balance, tone mapping (AgX with its punchy look, or ACES fitted),
 * contrast and saturation, vignette, chromatic aberration, grain, sRGB, dithering.
 */
export const FINAL_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uExposure;      // EV
uniform int uTonemap;         // 0 AgX, 1 ACES, 2 none
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uWhiteBalance;   // multipliers
uniform float uVignette;
uniform float uAberration;
uniform float uGrain;
uniform float uTime;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uSharpen;       // after the temporal filter, which softens a little
uniform float uRatio;         // pixels per point: a grain is a point wide

// AgX (Troy Sobotka), the fitted version of the Blender look by bwrensch, "punchy" look
vec3 agxContrast(vec3 x) {
    vec3 x2 = x * x, x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 c) {
    const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                        0.0784335999999992, 0.878468636469772, 0.0784336,
                        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const float lo = -12.47393, hi = 4.026069;
    c = m * c;
    c = clamp(log2(max(c, 1e-10)), lo, hi);
    c = (c - lo) / (hi - lo);
    return agxContrast(c);
}
vec3 agxEotf(vec3 c) {
    const mat3 mi = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                         -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                         -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    c = mi * c;
    return pow(max(c, 0.0), vec3(2.2));
}
vec3 agxPunchy(vec3 c) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = pow(max(c, 0.0), vec3(1.35));
    return l + 1.4 * (c - l);
}
vec3 aces(vec3 x) {
    const mat3 i = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    const mat3 o = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    vec3 v = i * x;
    vec3 a = v * (v + 0.0245786) - 0.000090537, b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return clamp(o * (a / b), 0.0, 1.0);
}
vec3 linearToSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
    vec2 uv = vUV;
    vec2 cd = uv - 0.5;
    vec3 c;
    if (uAberration > 0.0) {
        vec2 o = cd * dot(cd, cd) * uAberration * 0.02;
        c = vec3(texture(uScene, uv - o).r, texture(uScene, uv).g, texture(uScene, uv + o).b);
    } else {
        c = texture(uScene, uv).rgb;
    }
    if (uSharpen > 0.0) {
        // Unsharp mask in a compressed space (x / (1 + max)), so the highlights don't ring
        vec2 t = 1.0 / vec2(textureSize(uScene, 0));
        vec3 n = texture(uScene, uv + vec2(0.0, t.y)).rgb, s = texture(uScene, uv - vec2(0.0, t.y)).rgb;
        vec3 e = texture(uScene, uv + vec2(t.x, 0.0)).rgb, w = texture(uScene, uv - vec2(t.x, 0.0)).rgb;
        #define K(x) ((x) / (1.0 + max(max((x).r, (x).g), (x).b)))
        vec3 k = K(c), kn = K(n), ks = K(s), ke = K(e), kw = K(w);
        vec3 mn = min(min(kn, ks), min(ke, kw)), mx = max(max(kn, ks), max(ke, kw));
        vec3 sharp = clamp(k + (k - (kn + ks + ke + kw) * 0.25) * uSharpen * 2.0, min(mn, k) * 0.85, min(max(mx, k) * 1.15, vec3(0.995)));
        c = sharp / (1.0 - max(max(sharp.r, sharp.g), sharp.b));
    }
    c += texture(uBloom, uv).rgb * uBloomStrength;
    c *= exp2(uExposure) * uWhiteBalance;
    // Vignette (natural cos^4 falloff)
    float vig = 1.0 - uVignette * dot(cd, cd) * 1.6;
    c *= max(vig, 0.0);
    if (uTonemap == 0) c = agxEotf(agxPunchy(agx(c)));
    else if (uTonemap == 1) c = aces(c);
    else c = clamp(c, 0.0, 1.0);
    // Grading in display space
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, uSaturation);
    c = clamp((c - 0.5) * uContrast + 0.5, 0.0, 1.0);
    c = uLift + c * (uGain - uLift);
    c = linearToSRGB(clamp(c, 0.0, 1.0));
    // Film grain (more in the shadows) and dithering
    vec2 gp = uRatio > 1.0 ? (floor(gl_FragCoord.xy / uRatio) + 0.5) * uRatio / vec2(textureSize(uScene, 0)) : uv;
    float g = hash(gp * 1000.0 + fract(uTime) * 100.0) - 0.5;
    c += g * uGrain * (1.0 - l * 0.7);
    c += (hash(uv * 731.0 + uTime) - 0.5) / 255.0;
    color = vec4(c, 1.0);
}`;

// Copies a texture (for the scene color behind the transmissive materials)
export const COPY_FS = `#version 300 es
in vec2 vUV;
out vec4 color;
uniform sampler2D uSource;
void main() { color = texture(uSource, vUV); }`;
