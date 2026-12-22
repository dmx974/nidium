/* The relief the trails leave, as a material: its light, its shadows, what shines and what glows in it. */
import { SHARED } from "./growth.wgsl.ts";

export const SHADE = SHARED + `
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var trail : texture_2d<f32>;
@group(0) @binding(3) var smp : sampler;

fn read(uv : vec2f) -> vec4f { return textureSampleLevel(trail, smp, uv, 0.0); }
/* The slow relief, and over it the threads that run now */
fn height(uv : vec2f) -> f32 {
    let t = read(uv);
    return t.z + P.relief.y * (1.0 - exp(-(t.x + t.y) * 0.35)) * t.z;
}
fn grain(p : vec2f) -> f32 {
    if (P.relief.z < 0.5) { return fbm2(p * 0.9) * 0.5 + 0.5 * noise2(p * 5.0); }                   // stone
    if (P.relief.z < 1.5) { return 0.5 + 0.5 * fbm2(vec2f(p.x * 0.16, p.y * 5.0)); }                 // lacquer, brushed
    if (P.relief.z < 2.5) { return fbm2(p * 1.7) * fbm2(p * 0.5 + 9.0) * 2.2; }                      // earth
    return 0.5;
}
fn room(r : vec3f) -> vec3f {
    // What a metal sees: a dark room, a warm window, a cold line of light
    let p = r.xy / max(r.z, 0.12);
    let window_ = smoothstep(0.75, 0.25, length((p - P.light.xy * 1.1) * vec2f(1.0, 0.7)));
    let line = smoothstep(0.16, 0.0, abs(p.x + p.y * 0.35 + 1.0)) * smoothstep(2.5, 0.3, abs(p.y));
    return vec3f(0.10, 0.085, 0.08) + vec3f(1.0, 0.94, 0.85) * 3.6 * window_ + vec3f(0.55, 0.75, 1.0) * 1.2 * line
        + 0.30 * smoothstep(-1.0, 1.5, p.y * -1.0) * vec3f(0.9, 0.85, 1.0);
}
@fragment fn shade(s : Screen) -> @location(0) vec4f {
    let cell = 1.0 / P.size.xy;
    let t = read(s.uv);
    let h = height(s.uv);
    let e = 0.9;
    let slope = vec2f(height(s.uv + vec2f(cell.x * e, 0)) - height(s.uv - vec2f(cell.x * e, 0)),
                      height(s.uv + vec2f(0, cell.y * e)) - height(s.uv - vec2f(0, cell.y * e))) / (2.0 * e);
    let at = s.uv * F.view.xy;                  // points
    let rough = grain(at * 0.35);
    let there = smoothstep(0.05, 0.22, h);      // there is something here, or the bare ground

    let bare = vec2f(grain((at + vec2f(0.8, 0)) * 0.35) - rough, grain((at + vec2f(0, 0.8)) * 0.35) - rough) * P.ground.w * 0.9;
    let n = normalize(vec3f(-slope * P.relief.x - bare * (1.0 - there), 1.0));
    let l = normalize(vec3f(P.light.xy, 0.62));
    let view = normalize(vec3f((s.uv - 0.5) * vec2f(-0.35, -0.5), 1.0));

    // Shadows: is something higher on the way to the light?
    let toward = normalize(P.light.xy + 1e-4) * cell;
    var lit = 1.0;
    let jitter = hash21(s.pos.xy + F.more.x * 57.0);
    for (var i = 1; i <= 9; i++) {
        let d = (f32(i) + jitter - 0.5) * (1.0 + 0.24 * f32(i));
        lit = min(lit, 1.0 - 2.4 * (height(s.uv + toward * d) - h - d * 0.05 / max(length(P.light.xy), 0.3)));
    }
    lit = clamp(lit, 0.0, 1.0);
    // Hollows see less of the sky
    var around = 0.0;
    for (var i = 0; i < 8; i++) {
        let a = (f32(i) + jitter) * PI * 0.25;
        around += height(s.uv + vec2f(cos(a), sin(a)) * cell * (3.0 + 7.0 * f32(i & 1)));
    }
    let open = clamp(1.0 - 1.25 * max(around / 8.0 - h, 0.0), 0.0, 1.0);

    let share = smoothstep(-0.5, 0.5, (t.y - t.x) / (t.x + t.y + 0.05));
    var body = mix(P.first.rgb, P.second.rgb, share);
    body *= 0.78 + 0.34 * h;
    let floor_ = P.ground.rgb * (0.72 + 0.56 * rough);
    let base = mix(floor_, body, there);

    let sun = max(dot(n, l), 0.0) * lit;
    let half_ = normalize(l + view);
    let nh = max(dot(n, half_), 0.0);
    let edge = pow(1.0 - max(dot(n, view), 0.0), 3.0);
    let metal = P.first.w * there * (1.0 - 0.85 * share);
    let sky = mix(vec3f(0.30, 0.34, 0.42), vec3f(0.52, 0.55, 0.62), n.y * -0.5 + 0.5);
    let key = vec3f(1.0, 0.93, 0.82) * P.light.w * 1.9;

    // Light that goes in on one side comes out softer on the other, redder
    let through = P.second.w * there * (0.30 * (1.0 - h) + 0.5 * pow(sat(0.5 - 0.5 * dot(n.xy, l.xy)), 2.0));
    var c = base * (key * sun + sky * open * 0.75) * (1.0 - metal);
    c += base * base * through * key * 1.3;
    let shine = mix(0.35 * (1.0 - P.ground.w), 0.30, there);
    c += key * pow(nh, mix(26.0, 90.0, there)) * shine * lit * (1.0 - metal);
    c += edge * sky * 0.25 * there * open;
    if (metal > 0.0) {
        let r = reflect(-view, n);
        c += metal * P.first.rgb * room(r) * (0.35 + 0.65 * open) * (0.6 + 0.4 * lit) * P.light.w * 1.5;
    }
    // What grows now glows, more when the sound does
    let fresh = 1.0 - exp(-t.w * 1.1);
    let thread = 1.0 - exp(-(t.x + t.y) * 0.22);
    c += mix(P.tip.rgb, body * 2.2, 0.45) * P.tip.w * fresh * (0.15 + 0.85 * thread * thread) * (1.0 + 1.2 * F.clock.w);
    // Fingers bring a light
    for (var i = 0; i < i32(F.view.w); i++) {
        let T = F.touch[i];
        let d = (s.uv - T.at.xy) * F.view.xy / 150.0;
        let k = T.flow.z / (0.10 + dot(d, d) * 5.0);
        c += base * P.tip.rgb * k * (0.10 + 0.16 * max(dot(n.xy, normalize(-d + 1e-4)), 0.0)) * open;
    }
    return vec4f(max(c, vec3f(0)), 1);
}
`;
