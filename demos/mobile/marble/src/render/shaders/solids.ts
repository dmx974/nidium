/* The platforms : one instanced draw of rounded boxes, their materials */

import { COMMON, noise3 } from "./common.ts";

export const SOLIDS = COMMON + noise3(3, 4) + /* wgsl */`
struct In {
    @location(0) corner : vec3f,
    @location(1) normal : vec3f,
    @location(2) pos : vec4f,     // w : bevel
    @location(3) half : vec4f,    // w : material
    @location(4) quat : vec4f,
    @location(5) color : vec4f    // w : theme
};
struct Out {
    @builtin(position) at : vec4f,
    @location(0) world : vec3f,
    @location(1) normal : vec3f,
    @location(2) local : vec3f,
    @location(3) lnormal : vec3f,
    @location(4) @interpolate(flat) half : vec4f,
    @location(5) @interpolate(flat) color : vec4f
};

fn turn(q : vec4f, v : vec3f) -> vec3f {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

fn shape(i : In) -> Out {
    var o : Out;
    let r = i.pos.w;
    let n = normalize(i.normal);
    let l = i.corner * (i.half.xyz - vec3f(r)) + n * r;
    o.local = l;
    o.lnormal = n;
    o.world = turn(i.quat, l) + i.pos.xyz;
    o.normal = turn(i.quat, n);
    o.half = i.half;
    o.color = i.color;
    return o;
}

@vertex fn vertex(i : In) -> Out {
    var o = shape(i);
    o.at = g.viewProj * vec4f(o.world, 1.0);
    return o;
}

@vertex fn shadow(i : In) -> @builtin(position) vec4f {
    return g.lightViewProj * vec4f(shape(i).world, 1.0);
}

@group(0) @binding(1) var shadowMap : texture_depth_2d;
@group(0) @binding(2) var shadowSampler : sampler_comparison;

fn sunlight(p : vec3f, n : vec3f) -> f32 {
    let s = g.lightViewProj * vec4f(p + n * 0.05, 1.0);
    let uv = s.xy * vec2f(0.5, -0.5) + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || s.z > 1.0) { return 1.0; }
    let t = g.lens.z;
    let z = s.z - 0.003;
    var sum = textureSampleCompareLevel(shadowMap, shadowSampler, uv, z) * 2.0;
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t * 1.7, t * 0.6), z);
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t * 0.6, t * 1.7), z);
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(-t * 1.7, -t * 0.6), z);
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(t * 0.6, -t * 1.7), z);
    return sum / 6.0;
}

// How much the marble hides of what is above a point
fn marbleShade(p : vec3f, n : vec3f) -> f32 {
    let d = g.marble.xyz - p;
    let l2 = max(dot(d, d), 0.0001);
    let k = g.marble.w * g.marble.w / l2;
    return 1.0 - clamp(k * max(dot(n, d / sqrt(l2)) * 0.8 + 0.2, 0.0), 0.0, 0.75);
}

// the size of a pixel on the surface (derivatives can't be asked inside the branches of the materials)
var<private> pixel : f32;

fn lines(v : f32, w : f32) -> f32 {
    let f = abs(fract(v - 0.5) - 0.5);
    return 1.0 - smoothstep(w, w + pixel * 1.5, f);
}

@fragment fn fragment(i : Out) -> @location(0) vec4f {
    let n = normalize(i.normal);
    let p = i.world;
    let v = normalize(g.eye.xyz - p);
    let mat = i32(i.half.w + 0.5);
    let theme = i32(i.color.w + 0.5);
    let top = smoothstep(0.55, 0.9, i.lnormal.y);
    // distance to the closest edge of the upper face
    let edge = min(i.half.x - abs(i.local.x), i.half.z - abs(i.local.z));
    let aa = fwidth(edge) + 0.004;
    pixel = length(fwidth(p));

    var albedo = i.color.rgb;
    var rough = 0.6;
    var metal = 0.0;
    var emit = vec3f(0.0);

    let w1 = noise3(p * 0.9);
    let w2 = noise3(p * 2.7 + w1 * 3.0);
    let grain = noise3(p * 9.0 + w2 * 2.0);

    if (mat == 0 || mat == 5 || mat == 7) {
        // Veined stone
        let vein = pow(1.0 - abs(sin((p.x * 0.7 + p.y * 1.1 - p.z * 0.45) * 2.1 + w1 * 5.0 + w2 * 3.0)), 9.0);
        if (theme == 0) {
            albedo = mix(vec3f(0.80, 0.72, 0.62), vec3f(0.93, 0.87, 0.78), w1) * (0.93 + 0.12 * grain);
            albedo = mix(albedo, vec3f(0.55, 0.36, 0.22), vein * 0.55);
            rough = 0.35;
        } else if (theme == 1) {
            albedo = mix(vec3f(0.035, 0.030, 0.075), vec3f(0.075, 0.055, 0.14), w1) * (0.9 + 0.2 * grain);
            emit = vec3f(0.35, 0.1, 0.9) * vein * 0.25;
            rough = 0.22;
        } else {
            albedo = mix(vec3f(0.45, 0.60, 0.74), vec3f(0.80, 0.90, 0.97), w1) * (0.95 + 0.08 * grain);
            albedo = mix(albedo, vec3f(0.95, 0.99, 1.0), top * smoothstep(0.45, 0.75, w2));
            rough = 0.3;
        }
        albedo *= i.color.rgb;
        // Courses of blocks on the sides
        let side = 1.0 - top;
        albedo *= 1.0 - side * 0.22 * lines(p.y * 1.15, 0.035) - side * 0.12 * lines((p.x + p.z) * 0.55 + floor(p.y * 1.15) * 0.5, 0.012);
        if (mat == 7) { albedo *= 0.82; }
    }
    if (mat == 0 || mat == 5) {
        // The inlaid line that says where the floor ends, and the tiles
        let band = smoothstep(0.17 - aa, 0.17, edge) * (1.0 - smoothstep(0.25, 0.25 + aa, edge)) * top;
        let tile = max(lines(p.x * 0.5 + 0.5, 0.006), lines(p.z * 0.5 + 0.5, 0.006)) * top * step(0.25, edge);
        albedo *= 1.0 - tile * 0.28;
        if (theme == 0) {
            albedo = mix(albedo, vec3f(0.95, 0.62, 0.22), band);
            metal = band; rough = mix(rough, 0.25, band);
        } else if (theme == 1) {
            let glow = vec3f(0.05, 0.9, 1.0) * (1.0 - band) + vec3f(1.0, 0.15, 0.75) * band;
            let rim = (1.0 - smoothstep(0.03, 0.09 + aa, abs(edge - 0.06))) * top;
            let pulse = 0.75 + 0.25 * sin(g.eye.w * 2.2 + p.z * 0.5);
            emit += vec3f(0.05, 0.85, 1.0) * rim * 2.2 * pulse + vec3f(1.0, 0.1, 0.7) * band * 1.5;
            emit += vec3f(0.12, 0.3, 0.9) * tile * 0.7;
        } else {
            albedo = mix(albedo, vec3f(0.12, 0.45, 0.62), band);
            emit += vec3f(0.2, 0.9, 0.85) * band * 0.18;
        }
    }
    if (mat == 5) {
        // Cracks, and a warning glow in them
        let crack = 1.0 - smoothstep(0.0, 0.05, abs(noise3(p * 2.3) - 0.5));
        albedo *= 0.84 * (1.0 - crack * 0.7);
        emit += vec3f(1.0, 0.42, 0.1) * crack * top * 0.5;
    }
    if (mat == 1) {
        let frost = noise3(p * 4.0) * noise3(p * 1.3);
        let streak = smoothstep(0.985, 1.0, sin((p.x * 1.7 + p.z * 0.9) * 2.0 + w1 * 9.0));
        albedo = mix(vec3f(0.10, 0.34, 0.55), vec3f(0.62, 0.85, 0.95), frost * 1.6 + streak * 0.5);
        rough = 0.04;
        let rim = (1.0 - smoothstep(0.05, 0.12, edge)) * top;
        emit += vec3f(0.3, 0.8, 1.0) * rim * 0.45;
    }
    if (mat == 2) {
        albedo = vec3f(0.02, 0.02, 0.05);
        rough = 0.15;
        let edges = 1.0 - smoothstep(0.04, 0.1, edge);
        let strip = lines(p.y * 0.8, 0.04) * (1.0 - top);
        emit += i.color.rgb * (edges * 2.0 + strip * 1.3);
    }
    if (mat == 3) {
        albedo = select(vec3f(0.95, 0.68, 0.32), select(vec3f(0.55, 0.72, 0.86), vec3f(0.35, 0.4, 0.55), theme == 1), theme != 0);
        metal = 1.0; rough = 0.18;
        if (theme == 1) { emit += vec3f(0.05, 0.8, 1.0) * lines((p.z - p.x) * 0.7 - g.eye.w * 0.6, 0.06) * 1.4; }
    }
    if (mat == 4) {
        let r = length(i.local.xz);
        let ring = lines(r * 3.2 - g.eye.w * 1.4, 0.16) * top * step(r, 0.68);
        albedo = vec3f(0.16, 0.08, 0.1);
        metal = 0.5; rough = 0.3;
        emit += vec3f(1.0, 0.32, 0.22) * ring * 2.6;
    }
    if (mat == 6) {
        albedo = select(vec3f(0.92, 0.62, 0.26), select(vec3f(0.55, 0.78, 0.9), vec3f(0.14, 0.07, 0.25), theme == 1), theme != 0);
        metal = 1.0; rough = 0.28;
        if (theme == 1) { emit += vec3f(1.0, 0.12, 0.7) * smoothstep(0.6, 0.95, i.lnormal.y) * 1.2; metal = 0.3; }
    }

    let shade = marbleShade(p, n);
    let sun = max(dot(n, g.sun.xyz), 0.0);
    let lit = sunlight(p, n);
    // Ambient : the sky above, the light the clouds send back below, darker down the sides
    let amb = mix(mix(g.cloudDark.rgb, g.cloudLit.rgb, 0.35) * 0.55, g.zenith.rgb * 0.45 + g.horizon.rgb * 0.45, n.y * 0.5 + 0.5);
    let drop = mix(0.55, 1.0, smoothstep(-2.2 * i.half.y, i.half.y * 0.6, i.local.y) * (1.0 - top) + top);
    var col = albedo * (1.0 - metal * 0.8) * (sun * lit * g.sunColor.rgb * mix(1.0, shade, 0.5) + amb * shade * drop);

    let h = normalize(v + g.sun.xyz);
    let power = mix(260.0, 12.0, rough);
    let spec = pow(max(dot(n, h), 0.0), power) * (power + 8.0) / 40.0;
    let fres = pow(1.0 - max(dot(n, v), 0.0), 5.0);
    let f0 = mix(vec3f(0.04), albedo, metal);
    col += spec * lit * g.sunColor.rgb * (f0 + fres * 0.3) * (1.0 - rough);
    let refl = skyColor(reflect(-v, n));
    col += refl * (f0 + (vec3f(1.0) - f0) * fres * (1.0 - rough)) * (1.0 - rough) * mix(0.35, 1.0, metal) * shade;
    col += emit;

    // Rim of light from the back
    col += g.sunColor.rgb * fres * max(dot(-v, g.sun.xyz), 0.0) * 0.12 * lit;

    // Haze : with the distance, and into the cloud deck below
    let dist = length(p - g.eye.xyz);
    let far = 1.0 - exp(-max(dist - 20.0, 0.0) * g.sunColor.w);
    let deep = smoothstep(g.fwd.w + 17.0, g.fwd.w, p.y);
    let dir = -v;
    col = mix(col, skyColor(vec3f(dir.x, max(dir.y, -0.05), dir.z)) * 0.95, far);
    col = mix(col, mix(g.cloudDark.rgb, g.cloudLit.rgb, 0.55), deep);
    return vec4f(col, dot(p - g.eye.xyz, g.fwd.xyz));
}
`;

/* ---------------------------------------------------------------- the marble */
