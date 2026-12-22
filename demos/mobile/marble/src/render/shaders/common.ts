/* The WGSL of the game. One block of globals is shared by every pass of the scene. */

export const COMMON = /* wgsl */`
struct Globals {
    viewProj : mat4x4f,
    invViewProj : mat4x4f,
    lightViewProj : mat4x4f,
    eye : vec4f,          // w : time
    fwd : vec4f,          // w : top of the clouds
    sun : vec4f,          // w : theme
    sunColor : vec4f,     // w : density of the haze
    zenith : vec4f,       // w : stars
    horizon : vec4f,      // w : aurora
    below : vec4f,
    cloudLit : vec4f,
    cloudDark : vec4f,
    marble : vec4f,       // w : radius
    res : vec4f,          // of the scene : size, 1 / size
    lens : vec4f          // tan of the half angles x, y, shadow texel, ghost alpha
};
@group(0) @binding(0) var<uniform> g : Globals;

fn hash(p : vec3f) -> f32 {
    var q = fract(p * 0.3183099 + vec3f(0.1, 0.2, 0.3));
    q *= 17.0;
    return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}

// Where the sun is seen : lower than the light it gives, so that it's in the picture
fn disk() -> vec3f { return vec3f(g.below.w, g.cloudLit.w, g.cloudDark.w); }

// The sky in one direction, without the clouds
fn skyColor(d : vec3f) -> vec3f {
    let up = d.y;
    var c = mix(g.horizon.rgb, g.zenith.rgb, pow(clamp(up, 0.0, 1.0), 0.55));
    c = mix(c, g.below.rgb, smoothstep(0.0, -0.45, up));
    let s = max(dot(d, disk()), 0.0);
    c += g.sunColor.rgb * (pow(s, 8.0) * 0.22 + pow(s, 90.0) * 0.6 + smoothstep(0.99935, 0.9996, s) * 7.0);
    return c;
}
`;

/* ---------------------------------------------------------------- solids */

/* noise3() : a value per unit, read in the texture the clouds are made of (it repeats every 16 units) */
export const noise3 = (texture: number, sampler: number): string => /* wgsl */`
@group(0) @binding(${texture}) var noiseMap : texture_3d<f32>;
@group(0) @binding(${sampler}) var noiseSampler : sampler;
fn noise3(p : vec3f) -> f32 { return textureSampleLevel(noiseMap, noiseSampler, p / 16.0, 0.0).b; }
`;
