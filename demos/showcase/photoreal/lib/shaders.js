/*
 * Photoreal: the shaders of the meshes. One vertex shader and one fragment shader, specialized by defines:
 *
 *   PREPASS (depth and view normals only), SHADOW (depth only), INSTANCED, WIND, VERTEX_COLOR,
 *   BASE_MAP, NORMAL_MAP, MR_MAP, OCCLUSION_MAP, EMISSIVE_MAP, ALPHA_MASK, ALPHA_BLEND, UV_TRANSFORM,
 *   CLEARCOAT, SHEEN, TRANSMISSION, VOLUME, SPECULAR_EXT, IRIDESCENCE, UNLIT, DOUBLE_SIDED, TRIPLANAR (world space
 *   tiling of the maps, for the big scanned meshes and the procedural ground), WET (puddles: night city).
 *
 * Lighting: image based (prefiltered specular, irradiance, split sum LUT with multiple scattering compensation),
 * a sun with cascaded shadows (4 cascades, soft PCF), up to 8 point/spot lights (spheres: soft speculars), one
 * of which can have a shadow map, screen space ambient occlusion (from the prepass), and exponential height fog.
 */

export const MESH_VS = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in vec4 aTangent;
in vec2 aUV0;
in vec2 aUV1;
in vec4 aColor;
#ifdef INSTANCED
in vec4 aInstance0;
in vec4 aInstance1;
in vec4 aInstance2;
in vec4 aInstance3;
#endif
#ifdef RAIN
uniform vec4 uRainBox;           // falling speed, height of the box around the camera, its half width, drift
uniform vec3 uCameraPos;
#endif
#ifdef INSTANCE_DATA
in vec4 aInstanceData;           // per instance: emissive tint (rgb), w free
out vec4 vInstanceData;
#endif

uniform mat4 uModel;
uniform mat3 uNormalMatrix;
uniform mat4 uViewProj;
uniform mat4 uView;
uniform float uTime;
uniform vec4 uWind;      // direction (xy), strength, height of the plant

out vec3 vWorld;
out vec3 vNormal;
out vec4 vTangent;
out vec2 vUV0;
out vec2 vUV1;
out vec4 vColor;
out float vViewZ;
out vec4 vClip;
// The prepass and the main pass must compute the same depth
invariant gl_Position;

void main() {
    mat4 model = uModel;
    mat3 nm = uNormalMatrix;
#ifdef INSTANCE_DATA
    vInstanceData = aInstanceData;
#endif
#ifdef INSTANCED
    mat4 inst = mat4(aInstance0, aInstance1, aInstance2, aInstance3);
    model = model * inst;
    nm = mat3(model);
#endif
    vec4 wp = model * vec4(aPosition, 1.0);
    float rainWiden = 1.0, rainFade = 1.0;
#ifdef RAIN
    {
        // The drops fill a box that follows the camera: each one falls and wraps around
        vec3 o = model[3].xyz;
        vec3 size = vec3(uRainBox.z * 2.0, uRainBox.y, uRainBox.z * 2.0);
        vec3 moved = o + vec3(uTime * uRainBox.w, -uTime * uRainBox.x, uTime * uRainBox.w * 0.3);
        vec3 q = mod(moved - uCameraPos + size * 0.5, size) - size * 0.5 + uCameraPos;
        // None closer than 1.5 m: they would be big blurred bars
        vec2 rel = q.xz - uCameraPos.xz;
        float d = length(rel);
        if (d < 1.5) q.xz = uCameraPos.xz + rel / max(d, 1e-3) * (1.5 + d);
        // At least a pixel wide (a thin streak far away would flicker), the same light spread over the width
        vec3 off = wp.xyz - o;
        rainWiden = max(1.0, length(q - uCameraPos) * 0.0016 / max(length(off.xz) * 2.0, 1e-4));
        off.xz *= rainWiden;
        // The far drops fade out: behind them, the temporal filter would draw their paths as streaks on the walls
        rainFade = 1.0 - smoothstep(uRainBox.z * 0.45, uRainBox.z, length(q.xz - uCameraPos.xz));
        wp.xyz = q + off;
    }
#endif
#ifdef WIND
    // Trunk sway (with the height), and the flutter of the leaves (with the vertex color / position)
    float h = clamp(aPosition.y / max(uWind.w, 0.01), 0.0, 1.5);
    float ph = dot(model[3].xz, vec2(0.37, 0.21));
    float gust = 0.6 + 0.4 * sin(uTime * 0.31 + model[3].x * 0.05);
    vec2 sway = uWind.xy * uWind.z * gust * (sin(uTime * 1.1 + ph) * 0.7 + sin(uTime * 2.3 + ph * 1.7) * 0.3 + 0.35) * h * h;
    float flutter = sin(uTime * 7.0 + dot(wp.xyz, vec3(3.1, 2.3, 2.7))) * 0.02 * uWind.z * h;
    wp.xz += sway * uWind.w;
    wp.y += flutter;
#endif
    vWorld = wp.xyz;
    vNormal = normalize(nm * aNormal);
    vTangent = vec4(normalize(mat3(model) * aTangent.xyz), aTangent.w);
    vUV0 = aUV0;
    vUV1 = aUV1;
#ifdef VERTEX_COLOR
    vColor = aColor;
#else
    vColor = vec4(1.0);
#endif
    vColor.a *= rainFade / rainWiden;
    vViewZ = -(uView * wp).z;
    vClip = uViewProj * wp;
    gl_Position = vClip;
}`;

export const MESH_FS = `#version 300 es
in vec3 vWorld;
in vec3 vNormal;
in vec4 vTangent;
in vec2 vUV0;
in vec2 vUV1;
in vec4 vColor;
in float vViewZ;
in vec4 vClip;
#ifdef INSTANCE_DATA
in vec4 vInstanceData;
#endif

#if defined(PREPASS)
layout(location = 0) out vec4 oNormal;
#elif !defined(SHADOW)
layout(location = 0) out vec4 oColor;
#endif

const float PI = 3.14159265359;

// Material
uniform vec4 uBaseColor;
uniform float uMetallic;
uniform float uRoughness;
uniform vec3 uEmissive;
uniform float uNormalScale;
uniform float uOcclusionStrength;
uniform float uAlphaCutoff;
uniform float uIor;
uniform sampler2D uBaseMap;
uniform sampler2D uNormalMap;
uniform sampler2D uMRMap;
uniform sampler2D uOcclusionMap;
uniform sampler2D uEmissiveMap;
uniform ivec4 uUVSets;         // base, normal, mr, occlusion
uniform int uEmissiveUV;
uniform mat3 uUVT[7];          // KHR_texture_transform of the maps: base, normal, mr, occlusion, emissive, extensions, iridescence
uniform float uTriplanarScale;
#ifdef CLEARCOAT
uniform float uClearcoat;
uniform float uClearcoatRoughness;
uniform sampler2D uClearcoatMap;
uniform sampler2D uClearcoatRoughnessMap;
uniform sampler2D uClearcoatNormalMap;
uniform ivec3 uClearcoatMaps;   // has the factor, roughness, normal maps
#endif
#ifdef SHEEN
uniform vec3 uSheenColor;
uniform float uSheenRoughness;
uniform sampler2D uSheenColorMap;
uniform sampler2D uSheenRoughnessMap;
uniform ivec2 uSheenMaps;
#endif
#ifdef TRANSMISSION
uniform float uTransmission;
uniform sampler2D uTransmissionMap;
uniform int uHasTransmissionMap;
uniform sampler2D uSceneColor;    // the opaque scene, with mipmaps
uniform float uSceneLevels;
uniform float uThickness;
uniform vec3 uAttenuationColor;
uniform float uAttenuationDistance;
uniform float uDispersion;        // KHR_materials_dispersion: 20 / Abbe number (0: none)
#endif
#ifdef SPECULAR_EXT
uniform float uSpecular;
uniform vec3 uSpecularColor;
uniform sampler2D uSpecularMap;
uniform sampler2D uSpecularColorMap;
uniform ivec2 uSpecularMaps;
#endif
#ifdef IRIDESCENCE
uniform float uIridescence;
uniform float uIridescenceIor;
uniform vec2 uIridescenceThickness;   // min, max (nm)
uniform sampler2D uIridescenceThicknessMap;
uniform int uHasIridescenceThicknessMap;
#endif
#ifdef WET
uniform float uWetness;          // 0 dry, 1 soaked
uniform float uRain;             // ripples
#endif

// Scene
uniform vec3 uCameraPos;
uniform mat4 uView;
uniform mat4 uViewProj;
uniform float uTime;
uniform vec2 uViewport;
uniform float uRatio;         // pixels per point
uniform samplerCube uSpecularEnv;
uniform samplerCube uIrradiance;
uniform sampler2D uBRDF;
uniform float uEnvLevels;
uniform float uEnvIntensity;
uniform float uEnvRotation;
uniform vec3 uSunDir;            // towards the sun
uniform vec3 uSunColor;          // radiance times solid angle (illuminance)
uniform float uSunAngle;         // angular radius (soft speculars)
uniform highp sampler2DArrayShadow uShadowMap;
uniform mat4 uShadowMatrix[4];
uniform vec4 uCascadeSplits;
uniform vec4 uShadowParams;      // texel size, softness, bias, enabled
uniform vec4 uCascadeScale;      // world size of a texel of each cascade
uniform int uLightCount;
uniform vec4 uLightPos[16];      // position, type (0 point, 1 spot)
uniform vec4 uLightColor[16];    // color * intensity (candela), range
uniform vec4 uLightDir[16];      // spot direction, radius of the sphere
uniform vec4 uLightCone[16];     // cos inner, cos outer, has the shadow map
uniform highp sampler2DShadow uSpotShadowMap;
uniform mat4 uSpotShadowMatrix;
uniform vec2 uSpotShadowParams;  // texel size, softness
uniform sampler2D uSSAO;
uniform int uHasSSAO;
uniform vec4 uFog;               // color (linear), density
uniform vec2 uFogHeight;         // base height, falloff
uniform float uSpecularOcclusion;
uniform vec4 uScanLine;          // height of the scanning plane, width, intensity, grid density
uniform vec3 uScanColor;
uniform int uDebugView;          // 0 lit, 1 albedo, 2 normals, 3 roughness, 4 AO, 5 clay, 6 cavity, 7 clusters (heat)
#ifdef COOKIE
// A projector for the sun (stained glass): the light that reaches a point went through this rectangle
uniform sampler2D uCookie;
uniform vec3 uCookieOrigin;      // a corner of the rectangle
uniform vec3 uCookieU;           // its sides, divided by their squared length (uv = dot(q, U))
uniform vec3 uCookieV;
uniform vec3 uCookieN;           // its normal
vec3 sunCookie(vec3 p, vec3 l) {
    float dn = dot(uCookieN, l);
    if (abs(dn) < 1e-4) return vec3(1.0);
    float t = dot(uCookieOrigin - p, uCookieN) / dn;
    if (t <= 0.0) return vec3(1.0);
    vec3 q = p + l * t - uCookieOrigin;
    vec2 uv = vec2(dot(q, uCookieU), dot(q, uCookieV));
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(1.0);
    return texture(uCookie, uv).rgb;
}
#endif
#ifdef CLUSTERED
// The small lights (candles...): binned by the CPU in froxels (x and y tiles of the screen, z slices of the depth)
uniform highp sampler2D uClusterLights;  // 2 texels per light: position, range / color * intensity, radius
uniform highp sampler2D uClusterGrid;    // per cluster (x + y * X, z): first index, count
uniform highp sampler2D uClusterIndex;   // the lists, 1024 per row
uniform vec3 uClusterDims;               // X, Y, Z
uniform vec2 uClusterZ;                  // near, Z / log(far / near)
uniform int uClusterOn;
#endif
#ifdef PLANAR
uniform sampler2D uPlanar;       // the scene mirrored by the plane (half resolution, mipmaps)
uniform float uPlanarStrength;
#endif

// ---------------------------------------------------------------------------------------------- utilities

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 rotY(vec3 d, float a) { float c = cos(a), s = sin(a); return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z); }
vec4 sRGBToLinear(vec4 c) { return vec4(pow(c.rgb, vec3(2.2)), c.a); }

vec2 uvSet(int s) { return s == 1 ? vUV1 : vUV0; }
vec2 tuv(int s, int m) {
#ifdef UV_TRANSFORM
    return (uUVT[m] * vec3(uvSet(s), 1.0)).xy;
#else
    return uvSet(s);
#endif
}

#ifdef TRIPLANAR
// The maps are tiled in world space, blended along the normal (scans without a good UV layout, the ground)
vec3 triWeights(vec3 n) { vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }
vec4 tri(sampler2D t, vec3 p, vec3 w) {
    return texture(t, p.zy) * w.x + texture(t, p.xz) * w.y + texture(t, p.xy) * w.z;
}
#define SAMPLE(t, s, m) tri(t, vWorld * uTriplanarScale, triW)
#else
#define SAMPLE(t, s, m) texture(t, tuv(s, m))
#endif

// ---------------------------------------------------------------------------------------------- BRDF

float D_GGX(float nh, float a) {
    float a2 = a * a;
    float d = (nh * a2 - nh) * nh + 1.0;
    return a2 / (PI * d * d + 1e-7);
}
float V_SmithGGXCorrelated(float nv, float nl, float a) {
    float a2 = a * a;
    float gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
    float gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
    return 0.5 / (gv + gl + 1e-7);
}
vec3 F_Schlick(vec3 f0, float f90, float vh) { return f0 + (f90 - f0) * pow(1.0 - vh, 5.0); }
float F_Schlick1(float f0, float vh) { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }
float D_Charlie(float r, float nh) {
    float inv = 1.0 / max(r, 0.07);
    float s2 = 1.0 - nh * nh;
    return (2.0 + inv) * pow(max(s2, 0.0), inv * 0.5) / (2.0 * PI);
}
float V_Neubelt(float nv, float nl) { return clamp(1.0 / (4.0 * (nl + nv - nl * nv)), 0.0, 1.0); }

#ifdef IRIDESCENCE
// Thin film interference (Belcour & Barla 2017, simplified to the main fringe colors)
// Airy reflectance of a thin film (ior n2, thickness d nm) between the air and the base (ior from its F0)
float airy(float r12, float r23, float delta) {
    float c = 2.0 * r12 * r23 * cos(delta);
    return (r12 * r12 + r23 * r23 + c) / (1.0 + r12 * r12 * r23 * r23 + c);
}
vec3 iridescentFresnel(float n2, float d, vec3 baseF0, float cos1) {
    vec3 sf0 = sqrt(clamp(baseF0, 0.0, 0.99));
    vec3 n3 = (1.0 + sf0) / (1.0 - sf0);
    float sin1 = 1.0 - cos1 * cos1;
    float cos2 = sqrt(max(1.0 - sin1 / (n2 * n2), 0.0));
    vec3 r = vec3(0.0);
    for (int c = 0; c < 3; c++) {
        float n3c = n3[c];
        float cos3 = sqrt(max(1.0 - sin1 / (n3c * n3c), 0.0));
        float r12s = (cos1 - n2 * cos2) / (cos1 + n2 * cos2), r12p = (n2 * cos1 - cos2) / (n2 * cos1 + cos2);
        float r23s = (n2 * cos2 - n3c * cos3) / (n2 * cos2 + n3c * cos3), r23p = (n3c * cos2 - n2 * cos3) / (n3c * cos2 + n2 * cos3);
        // Three wavelengths around the one of the channel: the high orders fade to pastel as they do
        float sum = 0.0;
        for (int k = -1; k <= 1; k++) {
            float lambda = (c == 0 ? 630.0 : c == 1 ? 540.0 : 460.0) + float(k) * 25.0;
            float delta = 4.0 * PI * n2 * d * cos2 / lambda;
            sum += 0.5 * (airy(r12s, r23s, delta) + airy(r12p, r23p, delta));
        }
        r[c] = sum / 3.0;
    }
    return r;
}
#endif

// ---------------------------------------------------------------------------------------------- shadows

const vec2 POISSON[16] = vec2[](
    vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.094184101, -0.92938870), vec2(0.34495938, 0.29387760),
    vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),
    vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),
    vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790));

float sunShadow(vec3 p, vec3 n, float nl) {
    if (uShadowParams.w < 0.5) return 1.0;
    int c = vViewZ < uCascadeSplits.x ? 0 : vViewZ < uCascadeSplits.y ? 1 : vViewZ < uCascadeSplits.z ? 2 : 3;
    if (vViewZ > uCascadeSplits.w) return 1.0;
    float texelWorld = uCascadeScale[c];
    // Normal offset: a texel and a half along the normal, more at grazing angles
    vec3 sp = p + n * texelWorld * (1.5 + 2.0 * (1.0 - nl));
    vec4 s = uShadowMatrix[c] * vec4(sp, 1.0);
    s.xyz = s.xyz * 0.5 + 0.5;
    float bias = uShadowParams.z;
    float a = ign(gl_FragCoord.xy + float(int(uTime * 60.0) % 16) * 5.588) * 2.0 * PI;
    mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
    // The same softness in world units in every cascade
    float radius = uShadowParams.y * uShadowParams.x * uCascadeScale.x / texelWorld;
    float sum = 0.0;
    for (int i = 0; i < 16; i++) {
        vec2 o = rot * POISSON[i] * max(radius, uShadowParams.x * 1.5);
        sum += texture(uShadowMap, vec4(s.xy + o, float(c), s.z - bias));
    }
    float sh = sum / 16.0;
    // Fade out the last cascade
    float fade = clamp((uCascadeSplits.w - vViewZ) / (uCascadeSplits.w * 0.1), 0.0, 1.0);
    return mix(1.0, sh, fade);
}

float spotShadow(vec3 p, vec3 n) {
    vec4 s = uSpotShadowMatrix * vec4(p + n * 0.01, 1.0);
    s.xyz /= s.w;
    s.xyz = s.xyz * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) return 1.0;
    float a = ign(gl_FragCoord.xy) * 2.0 * PI;
    mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
    float sum = 0.0;
    for (int i = 0; i < 16; i++) {
        vec2 o = rot * POISSON[i] * uSpotShadowParams.x * uSpotShadowParams.y;
        sum += texture(uSpotShadowMap, vec3(s.xy + o, s.z - 0.0004));
    }
    return sum / 16.0;
}

// ---------------------------------------------------------------------------------------------- main

void main() {
#ifdef TRIPLANAR
    vec3 triW = triWeights(normalize(vNormal));
#endif
    vec4 base = uBaseColor * vColor;
#ifdef BASE_MAP
    base *= SAMPLE(uBaseMap, uUVSets.x, 0);
#endif
#ifdef ALPHA_MASK
    if (base.a < uAlphaCutoff) discard;
#endif

#ifdef SHADOW
    return;
#else
    // The normal
    vec3 ng = normalize(vNormal);
#ifdef DOUBLE_SIDED
    if (!gl_FrontFacing) ng = -ng;
#endif
    vec3 n = ng;
#ifdef NORMAL_MAP
#ifdef TRIPLANAR
    {
        // Whiteout blend of the three projections
        vec3 p = vWorld * uTriplanarScale;
        vec3 tx = texture(uNormalMap, p.zy).xyz * 2.0 - 1.0;
        vec3 ty = texture(uNormalMap, p.xz).xyz * 2.0 - 1.0;
        vec3 tz = texture(uNormalMap, p.xy).xyz * 2.0 - 1.0;
        tx.xy *= uNormalScale; ty.xy *= uNormalScale; tz.xy *= uNormalScale;
        tx = vec3(tx.xy + ng.zy, abs(tx.z) * ng.x);
        ty = vec3(ty.xy + ng.xz, abs(ty.z) * ng.y);
        tz = vec3(tz.xy + ng.xy, abs(tz.z) * ng.z);
        n = normalize(tx.zyx * triW.x + ty.xzy * triW.y + tz.xyz * triW.z);
    }
#else
    {
        vec3 t = normalize(vTangent.xyz - ng * dot(ng, vTangent.xyz));
        vec3 b = cross(ng, t) * (vTangent.w < 0.0 ? -1.0 : 1.0);
#ifdef DOUBLE_SIDED
        if (!gl_FrontFacing) { t = -t; b = -b; }
#endif
        vec3 tn = texture(uNormalMap, tuv(uUVSets.y, 1)).xyz * 2.0 - 1.0;
        tn.xy *= uNormalScale;
        n = normalize(mat3(t, b, ng) * tn);
    }
#endif
#endif

    float metallic = uMetallic, roughness = uRoughness, ao = 1.0;
#ifdef MR_MAP
    vec4 mr = SAMPLE(uMRMap, uUVSets.z, 2);
    roughness *= mr.g;
    metallic *= mr.b;
#endif
#ifdef OCCLUSION_MAP
    ao = 1.0 + uOcclusionStrength * (SAMPLE(uOcclusionMap, uUVSets.w, 3).r - 1.0);
#endif

#ifdef WET
    // Puddles where the ground is low (noise), a dark wet film elsewhere, and rain ripples
    float puddle = 0.0;
    {
        vec2 q = vWorld.xz * 0.35;
        float nz = sin(q.x * 1.3 + sin(q.y * 0.7)) * sin(q.y * 1.1 + sin(q.x * 0.9)) + 0.35 * sin(q.x * 3.7 + q.y * 2.9);
        puddle = smoothstep(0.15, 0.45, nz * uWetness) * step(0.5, ng.y);
        float wet = clamp(uWetness * 1.2, 0.0, 1.0);
        base.rgb *= mix(1.0, 0.45, wet * (1.0 - metallic));
        roughness = mix(roughness, mix(0.25, 0.03, puddle), wet);
        n = normalize(mix(n, ng, puddle));
        // Ripples: rings at random places of a grid, each starting at its time
        vec2 cell = floor(vWorld.xz * 3.0);
        vec2 f = fract(vWorld.xz * 3.0) - 0.5;
        float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
        float t = fract(uTime * 0.9 + h);
        vec2 c = vec2(fract(h * 13.7), fract(h * 7.3)) - 0.5;
        float d = length(f - c * 0.5);
        float ring = sin((d - t * 0.5) * 60.0) * smoothstep(0.0, 0.05, t * 0.5 - d + 0.05) * (1.0 - t) * (1.0 - smoothstep(0.0, 0.1, abs(d - t * 0.5)));
        vec2 grad = normalize(f - c * 0.5 + 1e-5) * ring * 0.35 * uRain * puddle;
        n = normalize(n + vec3(grad.x, 0.0, grad.y));
    }
#endif

    roughness = clamp(roughness, 0.03, 1.0);
    // Specular anti aliasing (Kaplanyan / Tokuyoshi): widen the lobe where the normal varies within the pixel
    {
        vec3 du = dFdx(n), dv = dFdy(n);
        float variance = 0.25 * (dot(du, du) + dot(dv, dv));
        float a2 = roughness * roughness * roughness * roughness;
        roughness = sqrt(sqrt(clamp(a2 + min(2.0 * variance, 0.18), 0.0, 1.0)));
    }

#ifdef PREPASS
    vec3 vn = normalize(mat3(uView) * n);
    oNormal = vec4(vn, roughness);
    return;
#else

    vec3 v = normalize(uCameraPos - vWorld);
    float nv = clamp(dot(n, v), 1e-4, 1.0);
    vec3 albedo = base.rgb;

    // Debug views
    if (uDebugView == 1) { oColor = vec4(albedo, 1.0); return; }
    if (uDebugView == 2) { oColor = vec4(n * 0.5 + 0.5, 1.0); return; }
    if (uDebugView == 3) { oColor = vec4(vec3(roughness), 1.0); return; }

    float ssao = 1.0;
    if (uHasSSAO == 1) ssao = texture(uSSAO, gl_FragCoord.xy / uViewport).r;
    float occlusion = min(ao, ssao);
    if (uDebugView == 4) { oColor = vec4(vec3(occlusion), 1.0); return; }
    if (uDebugView == 5) { albedo = vec3(0.8); metallic = 0.0; roughness = 0.6; }
    if (uDebugView == 6) {
        // Cavity: the mean curvature of the shading normal (screen space derivatives), clay where it's flat,
        // light on the ridges, dark in the hollows
        vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
        float curv = dot(dFdx(n), dpx) / max(dot(dpx, dpx), 1e-10) + dot(dFdy(n), dpy) / max(dot(dpy, dpy), 1e-10);
        float cav = clamp(curv * 0.004, -1.0, 1.0);
        albedo = vec3(0.62, 0.6, 0.57) * (1.0 + 0.9 * cav);
        metallic = 0.0;
        roughness = 0.55;
        occlusion *= occlusion;
    }

    // F0
    float f0d = pow((uIor - 1.0) / (uIor + 1.0), 2.0);
    vec3 specColor = vec3(1.0);
    float specWeight = 1.0;
#ifdef SPECULAR_EXT
    specWeight = uSpecular;
    specColor = uSpecularColor;
    if (uSpecularMaps.x == 1) specWeight *= texture(uSpecularMap, tuv(0, 5)).a;
    if (uSpecularMaps.y == 1) specColor *= texture(uSpecularColorMap, tuv(0, 5)).rgb;
#endif
    vec3 f0 = mix(min(vec3(f0d) * specColor, vec3(1.0)) * specWeight, albedo, metallic);
    float f90 = mix(specWeight, 1.0, metallic);
    vec3 diffuseColor = albedo * (1.0 - metallic);
#ifdef IRIDESCENCE
    float filmD = uIridescenceThickness.y;
    if (uHasIridescenceThicknessMap == 1) filmD = mix(uIridescenceThickness.x, uIridescenceThickness.y, texture(uIridescenceThicknessMap, tuv(0, 6)).g);
    vec3 iridF = iridescentFresnel(uIridescenceIor, filmD, f0, nv);
#endif

    float a = roughness * roughness;

    // Environment
    vec4 brdf = texture(uBRDF, vec2(nv, roughness));
    vec3 Fss = f0 * brdf.x + f90 * brdf.y;
#ifdef IRIDESCENCE
    Fss = mix(Fss, iridF * (brdf.x + brdf.y), uIridescence);
#endif
    // Multiple scattering (Fdez-Aguera)
    float Ess = brdf.x + brdf.y;
    vec3 Fms = (1.0 - Ess) * Fss * f0 / (1.0 - (1.0 - Ess) * f0);
    vec3 r = reflect(-v, n);
    // Bend the reflection towards the normal for rough surfaces (Frostbite)
    r = normalize(mix(r, n, roughness * roughness));
    vec3 envR = rotY(r, uEnvRotation), envN = rotY(n, uEnvRotation);
    vec3 prefiltered = textureLod(uSpecularEnv, envR, roughness * (uEnvLevels - 1.0)).rgb;
    vec3 irradiance = texture(uIrradiance, envN).rgb;
    // Horizon occlusion: the reflection under the geometric surface is hidden
    float horizon = clamp(1.0 + 1.1 * dot(r, ng), 0.0, 1.0);
    prefiltered *= horizon * horizon;
#ifdef PLANAR
    {
        // The mirrored scene replaces the environment in the reflection, distorted by the normal map and
        // blurred with the roughness (its mipmaps)
        vec2 suv = gl_FragCoord.xy / uViewport + (n.xz - ng.xz) * vec2(0.08, -0.08);
        float lod = log2(1.0 + roughness * roughness * 96.0);
        vec3 planar = textureLod(uPlanar, suv, lod).rgb * (1.0 / max(uEnvIntensity, 1e-3));
        prefiltered = mix(prefiltered, planar, uPlanarStrength);
    }
#endif
    // Specular occlusion (Lagarde)
    float so = clamp(pow(nv + occlusion, exp2(-16.0 * a - 1.0)) - 1.0 + occlusion, 0.0, 1.0);
    so = mix(1.0, so, uSpecularOcclusion);
    vec3 kd = diffuseColor * (1.0 - Fss - Fms);
    vec3 ambientSpec = Fss * prefiltered * so;
    // The irradiance cube holds E / PI (the radiance of a white Lambert surface)
    vec3 ambientDiff = (Fms + kd) * irradiance * occlusion;

    vec3 color = (ambientSpec + ambientDiff) * uEnvIntensity;

#ifdef SHEEN
    vec3 sheenColor = uSheenColor;
    float sheenRough = uSheenRoughness;
    if (uSheenMaps.x == 1) sheenColor *= texture(uSheenColorMap, tuv(0, 5)).rgb;
    if (uSheenMaps.y == 1) sheenRough *= texture(uSheenRoughnessMap, tuv(0, 5)).a;
    sheenRough = max(sheenRough, 0.07);
    float sheenE = texture(uBRDF, vec2(nv, sheenRough)).b;
    float sheenScale = 1.0 - max(max(sheenColor.r, sheenColor.g), sheenColor.b) * sheenE;
    color = color * sheenScale + sheenColor * sheenE * textureLod(uSpecularEnv, envN, sheenRough * (uEnvLevels - 1.0)).rgb * occlusion * uEnvIntensity;
#else
    float sheenScale = 1.0;
#endif

#ifdef CLEARCOAT
    float cc = uClearcoat, ccRough = uClearcoatRoughness;
    if (uClearcoatMaps.x == 1) cc *= texture(uClearcoatMap, tuv(0, 5)).r;
    if (uClearcoatMaps.y == 1) ccRough *= texture(uClearcoatRoughnessMap, tuv(0, 5)).g;
    ccRough = clamp(ccRough, 0.03, 1.0);
    vec3 ccN = ng;
    if (uClearcoatMaps.z == 1) {
        vec3 t = normalize(vTangent.xyz - ng * dot(ng, vTangent.xyz));
        vec3 b = cross(ng, t) * (vTangent.w < 0.0 ? -1.0 : 1.0);
        ccN = normalize(mat3(t, b, ng) * (texture(uClearcoatNormalMap, tuv(0, 5)).xyz * 2.0 - 1.0));
    }
    float ccNV = clamp(dot(ccN, v), 1e-4, 1.0);
    float ccF = F_Schlick1(0.04, ccNV) * cc;
    vec3 ccR = rotY(reflect(-v, ccN), uEnvRotation);
    vec2 ccBRDF = texture(uBRDF, vec2(ccNV, ccRough)).rg;
    vec3 ccSpec = textureLod(uSpecularEnv, ccR, ccRough * (uEnvLevels - 1.0)).rgb * (0.04 * ccBRDF.x + ccBRDF.y) * cc * so;
    color = color * (1.0 - ccF) + ccSpec * uEnvIntensity;
#endif

#ifdef TRANSMISSION
    // The part of the light that goes through the surface: it has no diffuse (ambient here, lights below)
    float trF = uTransmission * (1.0 - metallic);
    if (uHasTransmissionMap == 1) trF *= texture(uTransmissionMap, tuv(0, 5)).r;
    {
        vec2 screen = gl_FragCoord.xy / uViewport;
        // (as many points of blur whatever the pixels of the display)
        float lod = log2(uViewport.x / uRatio) * a * clamp(uIor * 2.0 - 2.0, 0.0, 1.0);
        lod += log2(uRatio) * min(lod, 1.0);
        float envLod = roughness * (uEnvLevels - 1.0);
        vec3 behind;
#ifdef VOLUME
        if (uThickness > 0.0) {
            // A solid: the ray refracted at the entry leaves it at the back, |thickness| further (world units).
            // Where that point is on screen is what is seen through; the environment in the refracted
            // direction where it leaves the screen. With dispersion, a ray per channel.
            float spread = uDispersion > 0.0 ? (uIor - 1.0) * 0.025 * uDispersion : 0.0;
            for (int ch = 0; ch < 3; ch++) {
                float ior = uIor + spread * float(ch - 1);
                vec3 rd = refract(-v, n, 1.0 / ior);
                vec4 c = uViewProj * vec4(vWorld + rd * uThickness, 1.0);
                vec2 uvT = c.xy / c.w * 0.5 + 0.5;
                vec2 e = smoothstep(vec2(0.0), vec2(0.04), uvT) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - uvT);
                vec3 s = textureLod(uSceneColor, uvT, lod).rgb;
                if (e.x * e.y < 1.0) s = mix(textureLod(uSpecularEnv, rotY(rd, uEnvRotation), envLod).rgb * uEnvIntensity, s, e.x * e.y);
                behind[ch] = s[ch];
                if (spread == 0.0) { behind = s; break; }
            }
        } else
#endif
        {
            // Thin walls: the ray goes straight through, only the roughness blurs what is behind
            behind = textureLod(uSceneColor, screen, lod).rgb;
        }
#ifdef VOLUME
        vec3 att = uAttenuationDistance > 0.0 && uAttenuationDistance < 1e6
            ? pow(uAttenuationColor, vec3(uThickness / uAttenuationDistance)) : vec3(1.0);
        behind *= att;
#endif
        vec3 transmitted = behind * albedo * (1.0 - Fss);
        color = mix(color, color - kd * irradiance * occlusion * uEnvIntensity + transmitted, trF);
    }
#endif

    // Direct lights
    vec3 direct = vec3(0.0);
    vec3 diffuseLobe = diffuseColor / PI;
#ifdef TRANSMISSION
    diffuseLobe *= 1.0 - trF;
#endif
    // The sun
    {
        vec3 l = normalize(uSunDir);
        float nl = dot(n, l);
        float ngl = dot(ng, l);
        if (nl > 0.0 && ngl > -0.05 && dot(uSunColor, uSunColor) > 0.0) {
            float sh = sunShadow(vWorld, ng, max(ngl, 0.0));
            vec3 h = normalize(v + l);
            float nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);
            // Disk light: widen the lobe by its angular size
            float aSun = clamp(a + uSunAngle * 0.5, 0.0, 1.0);
            vec3 F = F_Schlick(f0, f90, vh);
#ifdef IRIDESCENCE
            F = mix(F, iridF, uIridescence);
#endif
            vec3 spec = F * D_GGX(nh, aSun) * V_SmithGGXCorrelated(nv, nl, a) * (1.0 + f0 * (1.0 / max(Ess, 0.1) - 1.0));
            vec3 lobe = (diffuseLobe * (1.0 - F) + spec) * sheenScale;
#ifdef SHEEN
            lobe += sheenColor * D_Charlie(sheenRough, nh) * V_Neubelt(nv, nl);
#endif
#ifdef CLEARCOAT
            {
                vec3 hc = normalize(v + l);
                float cnl = max(dot(ccN, l), 0.0), cnh = max(dot(ccN, hc), 0.0);
                float ca = ccRough * ccRough;
                float Fc = F_Schlick1(0.04, vh) * cc;
                lobe = lobe * (1.0 - Fc) + Fc * D_GGX(cnh, ca) * V_SmithGGXCorrelated(ccNV, cnl, ca) * cnl / max(nl, 1e-4);
            }
#endif
#ifdef COOKIE
            direct += lobe * uSunColor * nl * sh * sunCookie(vWorld, l);
#else
            direct += lobe * uSunColor * nl * sh;
#endif
        }
    }
    // Points and spots (spheres of a radius: energy conserving widening of the lobe, Karis)
    for (int i = 0; i < 16; i++) {
        if (i >= uLightCount) break;
        vec3 toL = uLightPos[i].xyz - vWorld;
        float d2 = dot(toL, toL);
        float range = uLightColor[i].w;
        float window = range > 0.0 ? pow(clamp(1.0 - pow(d2 / (range * range), 2.0), 0.0, 1.0), 2.0) : 1.0;
        if (window <= 0.0) continue;
        vec3 l = toL * inversesqrt(d2);
        float nl = dot(n, l);
        if (nl <= 0.0) continue;
        float att = window / max(d2, 1e-4);
        if (uLightPos[i].w > 0.5) {
            float cd = dot(-l, normalize(uLightDir[i].xyz));
            att *= smoothstep(uLightCone[i].y, uLightCone[i].x, cd);
            if (att <= 0.0) continue;
            if (uLightCone[i].z > 0.5) att *= spotShadow(vWorld, ng);
        }
        float radius = uLightDir[i].w;
        float aL = clamp(a + radius / (2.0 * sqrt(d2)), 0.0, 1.0);
        float norm = (a / aL) * (a / aL);
        vec3 h = normalize(v + l);
        float nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);
        vec3 F = F_Schlick(f0, f90, vh);
#ifdef IRIDESCENCE
            F = mix(F, iridF, uIridescence);
#endif
        // A diffuse light (uLightCone.w: a fill or a bounce that stands for indirect light) has no highlight
        bool diffuseOnly = uLightCone[i].w > 0.5;
        vec3 spec = diffuseOnly ? vec3(0.0) : F * D_GGX(nh, aL) * norm * V_SmithGGXCorrelated(nv, nl, a);
        vec3 lobe = (diffuseLobe * (1.0 - F) + spec) * sheenScale;
#ifdef SHEEN
        lobe += sheenColor * D_Charlie(sheenRough, nh) * V_Neubelt(nv, nl);
#endif
#ifdef CLEARCOAT
        if (!diffuseOnly) {
            float cnl = max(dot(ccN, l), 0.0), cnh = max(dot(ccN, h), 0.0);
            float ca = ccRough * ccRough;
            float Fc = F_Schlick1(0.04, vh) * cc;
            lobe = lobe * (1.0 - Fc) + Fc * D_GGX(cnh, ca) * V_SmithGGXCorrelated(ccNV, cnl, ca) * cnl / max(nl, 1e-4);
        }
#endif
        direct += lobe * uLightColor[i].rgb * att * nl;
    }
#ifdef CLUSTERED
    if (uClusterOn == 1) {
        float vz = -(uView * vec4(vWorld, 1.0)).z;
        ivec3 dims = ivec3(uClusterDims);
        int cx = clamp(int(gl_FragCoord.x / uViewport.x * uClusterDims.x), 0, dims.x - 1);
        int cy = clamp(int(gl_FragCoord.y / uViewport.y * uClusterDims.y), 0, dims.y - 1);
        int cz = clamp(int(log(max(vz, uClusterZ.x) / uClusterZ.x) * uClusterZ.y), 0, dims.z - 1);
        vec2 oc = texelFetch(uClusterGrid, ivec2(cx + cy * dims.x, cz), 0).xy;
        int first = int(oc.x), count = min(int(oc.y), 96);
        for (int k = 0; k < count; k++) {
            int e = first + k;
            int li = int(texelFetch(uClusterIndex, ivec2(e % 1024, e / 1024), 0).r);
            vec4 lp = texelFetch(uClusterLights, ivec2(li * 2, 0), 0);
            vec3 toL = lp.xyz - vWorld;
            float d2 = dot(toL, toL), r2 = lp.w * lp.w;
            if (d2 >= r2) continue;
            vec3 l = toL * inversesqrt(d2);
            float nl = dot(n, l);
            if (nl <= 0.0) continue;
            vec4 lc = texelFetch(uClusterLights, ivec2(li * 2 + 1, 0), 0);
            float w = 1.0 - d2 / r2;
            float att = w * w / (d2 + 0.02);   // a flame is not a point: no hot spot on what is under it
            float aL = clamp(a + lc.w / (2.0 * sqrt(d2)), 0.0, 1.0);
            vec3 h = normalize(v + l);
            float nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);
            vec3 F = F_Schlick(f0, f90, vh);
            vec3 spec = F * D_GGX(nh, aL) * ((a / aL) * (a / aL)) * V_SmithGGXCorrelated(nv, nl, a);
            direct += (diffuseLobe * (1.0 - F) + spec) * lc.rgb * att * nl;
        }
        // The heat map of the clusters: how many lights each pixel loops on (blue 1, green 8, red 24 and more)
        if (uDebugView == 7) {
            float h = clamp(float(count) / 24.0, 0.0, 1.0);
            vec3 heat = count == 0 ? vec3(0.02) : mix(mix(vec3(0.05, 0.15, 1.0), vec3(0.1, 1.0, 0.2), smoothstep(0.0, 0.33, h)), vec3(1.0, 0.1, 0.05), smoothstep(0.33, 1.0, h));
            oColor = vec4(heat * 0.6 + 0.4 * heat * dot(n, vec3(0.3, 0.8, 0.5)), 1.0);
            return;
        }
    }
#endif
    color += direct;

    // Emission
    vec3 emissive = uEmissive;
#ifdef EMISSIVE_MAP
    emissive *= texture(uEmissiveMap, tuv(uEmissiveUV, 4)).rgb;
#endif
#ifdef INSTANCE_DATA
    emissive *= vInstanceData.rgb;
#endif
#ifdef RAIN
    emissive *= vColor.a;
#endif
    color += emissive;

#ifdef UNLIT
    color = albedo + emissive;
#endif

    // The plane of the scanner: a band of light that sweeps the surfaces, and the grid it leaves behind
    if (uScanLine.z > 0.0) {
        float d = vWorld.y - uScanLine.x;
        float band = exp(-d * d / (uScanLine.y * uScanLine.y));
        float trail = d < 0.0 ? exp(d * 6.0) : 0.0;
        vec2 g = abs(fract(vWorld.xz * uScanLine.w + 0.5) - 0.5) / (fwidth(vWorld.xz * uScanLine.w) * uRatio);
        float grid = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
        float rings = 1.0 - clamp(abs(fract(vWorld.y * uScanLine.w * 2.0) - 0.5) / (fwidth(vWorld.y * uScanLine.w * 2.0) * uRatio), 0.0, 1.0);
        color += uScanColor * uScanLine.z * (band * 4.0 + trail * (grid + rings) * 0.35);
    }

    // Exponential height fog (the in scattering takes the irradiance of the sky)
    if (uFog.a > 0.0) {
        vec3 d = vWorld - uCameraPos;
        float dist = length(d);
        float k = uFogHeight.y;
        float h0 = uCameraPos.y - uFogHeight.x;
        float dy = d.y;
        float integral = abs(dy) > 1e-3 && k > 0.0 ? (exp(-k * h0) - exp(-k * (h0 + dy))) / (k * dy) : exp(-k * h0);
        float fog = 1.0 - exp(-uFog.a * dist * integral);
        vec3 sunScatter = uSunColor * pow(max(dot(normalize(d), normalize(uSunDir)), 0.0), 8.0) * 0.02;
        color = mix(color, uFog.rgb + sunScatter, clamp(fog, 0.0, 1.0));
    }

    // Half floats end at 65504: a mirror highlight of the sun would be infinite, then NaN in the TAA
    color = clamp(color, vec3(0.0), vec3(30000.0));
    if (any(isnan(color))) color = vec3(0.0);
    float alpha = 1.0;
#ifdef ALPHA_BLEND
    alpha = base.a;
    color *= alpha; // premultiplied
#endif
    oColor = vec4(color, alpha);
#endif
#endif
}`;

// The sky: the env cube map (blurred by a level when asked), behind everything
export const SKY_VS = `#version 300 es
uniform mat4 uInvViewProj;
out vec3 vDir;
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
    vec4 w = uInvViewProj * vec4(p, 1.0, 1.0);
    vDir = w.xyz / w.w;
    gl_Position = vec4(p, 1.0, 1.0);
}`;

export const SKY_FS = `#version 300 es
in vec3 vDir;
layout(location = 0) out vec4 oColor;
uniform samplerCube uEnv;
uniform vec3 uCameraPos;
uniform float uEnvRotation;
uniform float uEnvIntensity;
uniform float uBlur;
uniform vec4 uFog;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSkyIntensity;
uniform vec3 uBackground;
uniform int uSolid;
vec3 rotY(vec3 d, float a) { float c = cos(a), s = sin(a); return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z); }
void main() {
    vec3 d = normalize(vDir - uCameraPos);
    vec3 c = uSolid == 1 ? uBackground : textureLod(uEnv, rotY(d, uEnvRotation), uBlur).rgb * uEnvIntensity * uSkyIntensity;
    if (uFog.a > 0.0) {
        float f = exp(-max(d.y, 0.0) * 6.0) * clamp(uFog.a * 400.0, 0.0, 1.0);
        vec3 sunScatter = uSunColor * pow(max(dot(d, normalize(uSunDir)), 0.0), 8.0) * 0.02;
        c = mix(c, uFog.rgb + sunScatter, f);
    }
    oColor = vec4(c, 1.0);
}`;
