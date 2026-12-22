/* Ambient occlusion, rays of light, bloom, depth of field and the grade */

import { FULLSCREEN } from "./fullscreen.ts";

export const POST = FULLSCREEN + /* wgsl */`
struct Post {
    a : vec4f,       // tan of the half angles, focus distance, depth of field
    b : vec4f,       // sun on screen (uv), rays strength, time
    lift : vec4f,    // w : saturation
    gain : vec4f,    // w : exposure
    fx : vec4f       // flash, vignette, ambient occlusion, aberration
};
@group(0) @binding(0) var smp : sampler;
@group(0) @binding(1) var tex : texture_2d<f32>;

// Half size : 4 bilinear taps
@fragment fn down(i : Screen) -> @location(0) vec4f {
    let t = 1.0 / vec2f(textureDimensions(tex));
    var c = textureSampleLevel(tex, smp, i.uv + t * vec2f(-1, -1), 0.0);
    c += textureSampleLevel(tex, smp, i.uv + t * vec2f(1, -1), 0.0);
    c += textureSampleLevel(tex, smp, i.uv + t * vec2f(-1, 1), 0.0);
    c += textureSampleLevel(tex, smp, i.uv + t * vec2f(1, 1), 0.0);
    return min(c * 0.25, vec4f(24.0));
}

// The first one also keeps how much of it is sky (alpha), for the rays, and the depth, for the occlusion
struct Half { @location(0) color : vec4f, @location(1) depth : f32 };
fn tap(uv : vec2f) -> vec4f {
    let c = textureSampleLevel(tex, smp, uv, 0.0);
    return vec4f(c.rgb, step(500.0, c.a));
}
@fragment fn downScene(i : Screen) -> Half {
    let size = vec2f(textureDimensions(tex));
    let t = 1.0 / size;
    let c = tap(i.uv + t * vec2f(-1, -1)) + tap(i.uv + t * vec2f(1, -1)) + tap(i.uv + t * vec2f(-1, 1)) + tap(i.uv + t * vec2f(1, 1));
    var o : Half;
    o.color = min(c * 0.25, vec4f(24.0));
    o.depth = textureLoad(tex, vec2i(i.uv * size), 0).a;
    return o;
}
@fragment fn up(i : Screen) -> @location(0) vec4f {
    let t = 1.0 / vec2f(textureDimensions(tex));
    var c = textureSampleLevel(tex, smp, i.uv, 0.0).rgb * 4.0;
    for (var k = 0; k < 4; k++) {
        let o = vec2f(f32(k & 1) * 2.0 - 1.0, f32(k >> 1) * 2.0 - 1.0);
        c += textureSampleLevel(tex, smp, i.uv + o * t, 0.0).rgb;
    }
    return vec4f(c / 8.0, 1.0);
}

@group(0) @binding(2) var<uniform> u : Post;

@group(0) @binding(7) var depthMap : texture_2d<f32>;

fn depthAt(uv : vec2f) -> f32 {
    let size = vec2f(textureDimensions(depthMap));
    return textureLoad(depthMap, vec2i(clamp(uv, vec2f(0.0), vec2f(0.999)) * size), 0).r;
}
fn viewAt(uv : vec2f) -> vec3f {
    let z = depthAt(uv);
    return vec3f((uv.x * 2.0 - 1.0) * u.a.x * z, (1.0 - uv.y * 2.0) * u.a.y * z, z);
}

// Ambient occlusion from the depth, both at half size
@fragment fn occlusion(i : Screen) -> @location(0) vec4f {
    let p = viewAt(i.uv);
    if (p.z > 60.0) { return vec4f(1.0); }
    // Two texels away : closer, the 11 bits of a depth give a flat floor steps
    let t = 2.0 / vec2f(textureDimensions(depthMap));
    let px = viewAt(i.uv + vec2f(t.x, 0.0)) - p;
    let qx = p - viewAt(i.uv - vec2f(t.x, 0.0));
    let py = viewAt(i.uv + vec2f(0.0, t.y)) - p;
    let qy = p - viewAt(i.uv - vec2f(0.0, t.y));
    let dx = select(px, qx, abs(qx.z) < abs(px.z));
    let dy = select(py, qy, abs(qy.z) < abs(py.z));
    let n = normalize(cross(dx, dy));
    let radius = 0.7;
    let spread = vec2f(radius / (2.0 * u.a.x * p.z), radius / (2.0 * u.a.y * p.z));
    let turn = fract(dot(floor(i.at.xy), vec2f(0.7548777, 0.569840))) * 6.2831853;
    var sum = 0.0;
    for (var k = 0; k < 6; k++) {
        let f = (f32(k) + 0.6) / 6.0;
        let a = turn + f32(k) * 2.4;
        let q = viewAt(i.uv + vec2f(cos(a), sin(a)) * spread * f);
        let v = q - p;
        let d = length(v) + 0.0001;
        sum += max(dot(n, v / d) - 0.17, 0.0) * smoothstep(radius * 1.8, radius * 0.4, d);
    }
    let ao = clamp(1.0 - sum / 6.0 * 2.1, 0.0, 1.0);
    return vec4f(vec3f(ao), 1.0);
}

// Light that streams from the sun past what is in front of it : read in the picture at a quarter of its size
@fragment fn rays(i : Screen) -> @location(0) vec4f {
    var uv = i.uv;
    let stepv = (u.b.xy - uv) / 14.0 * 0.92;
    var sum = vec3f(0.0);
    var fall = 1.0;
    uv -= stepv * fract(52.9829189 * fract(dot(i.at.xy, vec2f(0.06711056, 0.00583715)))) * 0.5;
    for (var k = 0; k < 14; k++) {
        uv += stepv;
        let c = textureSampleLevel(tex, smp, uv, 0.0);
        let d = (uv - u.b.xy) * vec2f(u.a.x / u.a.y, 1.0);
        let near = exp(-dot(d, d) * 14.0);
        sum += min(c.rgb, vec3f(4.0)) * c.a * near * fall;
        fall *= 0.92;
    }
    return vec4f(sum / 8.0, 1.0);
}

@group(0) @binding(3) var bloomMap : texture_2d<f32>;
@group(0) @binding(4) var aoMap : texture_2d<f32>;
@group(0) @binding(5) var raysMap : texture_2d<f32>;
@group(0) @binding(6) var softMap : texture_2d<f32>;

fn aces(x : vec3f) -> vec3f {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

@fragment fn composite(i : Screen) -> @location(0) vec4f {
    let c = i.uv - 0.5;
    let shift = c * dot(c, c) * u.fx.w;
    let base = textureSampleLevel(tex, smp, i.uv, 0.0);
    var col = base.rgb;
    if (u.fx.w > 0.0) {
        col.r = textureSampleLevel(tex, smp, i.uv + shift, 0.0).r;
        col.b = textureSampleLevel(tex, smp, i.uv - shift, 0.0).b;
    }
    let depth = textureLoad(tex, vec2i(i.uv * vec2f(textureDimensions(tex))), 0).a;
    let ao = textureSampleLevel(aoMap, smp, i.uv, 0.0).r;
    col *= mix(1.0, ao, u.fx.z * smoothstep(50.0, 30.0, depth));

    let soft = textureSampleLevel(softMap, smp, i.uv, 0.0).rgb;
    let bloom = textureSampleLevel(bloomMap, smp, i.uv, 0.0).rgb;
    // depth of field : what is away from the focus takes the blurred picture
    let blur = clamp((abs(depth - u.a.z) - 2.5) / (u.a.z * 1.1), 0.0, 1.0) * u.a.w;
    col = mix(col, soft, blur);
    col = mix(col, bloom, 0.055) + max(bloom - vec3f(1.3), vec3f(0.0)) * 0.16;
    col += textureSampleLevel(raysMap, smp, i.uv, 0.0).rgb * u.b.z;

    col = aces(col * u.gain.w);
    col = pow(col, vec3f(1.0 / 2.2));
    // the grade of the world
    col = col * u.gain.rgb + u.lift.rgb * (vec3f(1.0) - col);
    let luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    col = mix(vec3f(luma), col, u.lift.w);
    col *= 1.0 - u.fx.y * smoothstep(0.25, 0.85, length(c * vec2f(1.05, 1.0)));
    col += vec3f(u.fx.x);
    let grain = fract(sin(dot(i.at.xy + fract(u.b.w) * 91.7, vec2f(12.9898, 78.233))) * 43758.5453);
    col += (grain - 0.5) / 190.0;
    return vec4f(col, 1.0);
}
`;
