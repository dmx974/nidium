import { SHARED } from "./shared.wgsl.ts";

/* The picture: the tray, its light, and the liquid that bends, takes and reflects them */
export const SHADE = `${SHARED}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<uniform> F : Frame;
@group(0) @binding(2) var normals : texture_2d<f32>;
@group(0) @binding(3) var extra : texture_2d<f32>;
@group(0) @binding(4) var caustics : texture_2d<f32>;
@group(0) @binding(5) var smp : sampler;

/* The studio over the tray, for what reflects it: two soft boxes, a strip, a dark room */
fn soft(p : vec2f, c : vec2f, half : vec2f, edge : f32) -> f32 {
    let d = max(abs(p - c) - half, vec2f(0));
    return 1.0 - smoothstep(0.0, edge, length(d));
}
fn studio(r : vec3f) -> vec3f {
    let up = max(r.z, 0.08);
    let p = r.xy / up;
    let pulse = 1.0 + 0.5 * F.clock.w;
    var c = mix(vec3f(0.05, 0.06, 0.08), P.key.rgb * 0.34, smoothstep(-1.4, 2.2, p.y));
    c += P.key.rgb * 2.4 * soft(p, vec2f(-0.62, 1.05), vec2f(0.24, 0.34), 0.12) * pulse;
    c += vec3f(0.75, 0.88, 1.0) * 1.5 * soft(p, vec2f(1.15, 0.15), vec2f(0.12, 1.1), 0.12);
    c += P.scatter.rgb * 0.9 * soft(p, vec2f(-0.2, -1.5), vec2f(1.4, 0.14), 0.5);
    return c * smoothstep(-0.05, 0.25, r.z);
}

/* What the floor is made of: its color and its relief at a place, in cells */
struct Ground { color : vec3f, slope : vec2f, shine : f32 };
fn pattern(at : vec2f, kind : f32) -> Ground {
    let unit = P.box.x / 100.0;                 // a hundredth of the width of the tray
    let p = at / unit;
    var g = Ground(P.floorA.rgb, vec2f(0), 0.0);
    if (kind < 0.5) {
        // Sand raked around the three stones
        let k = 5.0;
        let warp = 3.0 * (fbm2(p * 0.03) - 0.5);
        var d = 1e5; var other = 1e5; var dir = vec2f(0);
        for (var i = 0; i < 3; i++) {
            let c = stone(i);
            let a = p - c.xy / unit; let l = length(a) - c.z / unit;
            if (l < d) { other = d; d = l; dir = normalize(a); } else { other = min(other, l); }
        }
        let line = (d + warp) * 2.0 * PI / k;
        // Two rakes meet: the lines end before
        let deep = smoothstep(-1.0, 2.0, d) * smoothstep(0.0, 3.0, other - d);
        let grain = noise2(p * 5.0) - 0.5;
        g.slope = dir * cos(line) * 0.62 * deep + (hash22(floor(p * 7.0)) - 0.5) * 0.16;
        g.color = mix(P.floorB.rgb, P.floorA.rgb, 0.62 + 0.38 * sin(line) * deep) * (1.0 + 0.10 * grain);
    } else if (kind < 1.5) {
        // Glazed hexagons
        let s = 13.0; let h = vec2f(1.0, 1.7320508);
        let q = p / s;
        let a = (fract(q / h) - 0.5) * h; let b = (fract((q + h * 0.5) / h) - 0.5) * h;
        let near = select(b, a, dot(a, a) < dot(b, b));
        let id = floor((q - near) * 4.0 + 0.5);
        let ab = abs(near);
        let edge = 0.5 - max(dot(ab, normalize(h)), ab.x);
        let joint = smoothstep(0.015, 0.05, edge);
        let rim = 1.0 - smoothstep(0.04, 0.13, edge);
        g.slope = near * rim * 1.5;
        g.color = mix(P.floorB.rgb, P.floorA.rgb * (0.82 + 0.36 * hash21(id)), joint);
        g.shine = 0.5 * joint;
    } else if (kind < 2.5) {
        // Black lacquer with fine lines of level
        let at_ = p * 0.022 + 3.0;
        let f = fbm2(at_) * 13.0;
        let slope = (vec2f(fbm2(at_ + vec2f(0.004, 0)), fbm2(at_ + vec2f(0, 0.004))) * 13.0 - f) / (0.004 / 0.022);
        let l = abs(fract(f) - 0.5) / max(length(slope), 0.02);
        g.color = P.floorA.rgb + P.floorB.rgb * (1.0 - smoothstep(0.10, 0.45, l)) * step(0.45, fract(f * 0.5));
        g.shine = 0.7;
    } else {
        // Plates of basalt
        let q = p / 17.0; let i = floor(q); let f = fract(q);
        var d1 = 9.0; var d2 = 9.0; var id = vec2f(0); var dir = vec2f(0);
        for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
            let o = vec2f(f32(x), f32(y));
            let v = o + 0.15 + 0.7 * hash22(i + o) - f;
            let d = dot(v, v);
            if (d < d1) { d2 = d1; d1 = d; id = i + o; dir = v; } else if (d < d2) { d2 = d; }
        } }
        let edge = sqrt(d2) - sqrt(d1);
        g.color = mix(P.floorB.rgb, P.floorA.rgb * (0.6 + 0.8 * hash21(id)), smoothstep(0.03, 0.12, edge));
        g.color *= 0.8 + 0.4 * fbm2(p * 0.3);
        g.slope = (hash22(id + 3.0) - 0.5) * 0.35 + dir * 0.2 + (vec2f(fbm2(p * 0.35), fbm2(p * 0.35 + 9.0)) - 0.47) * 0.9;
        g.shine = 0.12;
    }
    return g;
}

/* Another preset has another floor: it eats the one before in patches */
fn ground(at : vec2f) -> Ground {
    let g = pattern(at, P.floorA.w);
    if (P.change.y >= 1.0) { return g; }
    let was = pattern(at, P.change.x);
    let k = smoothstep(0.0, 0.25, P.change.y * 1.25 - fbm2(at * 14.0 / P.box.x));
    return Ground(mix(was.color, g.color, k), mix(was.slope, g.slope, k), mix(was.shine, g.shine, k));
}

struct Hit { at : vec3f, normal : vec3f, wall : f32, far : f32 };   // 0 for the floor, 1 for a wall, 2 for a stone
/* Where a ray that goes down from inside of the tray ends: its floor, or its walls and their round corners */
fn inside(o : vec3f, d : vec3f) -> Hit {
    var h = tray(o, d);
    if (P.floorB.w > 0.02) {
        for (var i = 0; i < 3; i++) {
            let k = stone(i);
            let r = vec3f(k.z, k.z, k.z * k.w) * P.floorB.w;
            let a = (o - vec3f(k.xy, 0)) / r; let b = d / r;
            let bb = dot(b, b); let ab = dot(a, b);
            let q = ab * ab - bb * (dot(a, a) - 1.0);
            if (q <= 0.0) { continue; }
            let t = (-ab - sqrt(q)) / bb;
            if (t > 0.0 && t < h.far) { h = Hit(o + d * t, normalize((a + b * t) / r), 2.0 + f32(i), t); }
        }
    }
    return h;
}
/* How much of the light of the room the stones leave to a point of the floor */
fn beside(at : vec2f) -> f32 {
    var open = 1.0;
    if (P.floorB.w > 0.02) {
        for (var i = 0; i < 3; i++) {
            let k = stone(i);
            let r = k.z * P.floorB.w;
            let away = at - k.xy;
            open *= 1.0 - 0.75 * exp(-max(length(away) - r, 0.0) / r * 4.5);
            // The shadow lies away from the lamp
            let along = vec2f(0.55, -0.83);
            let s = away - along * clamp(dot(away, along), 0.0, r * 1.25);
            open *= 1.0 - 0.55 * (1.0 - smoothstep(r * 0.62, r * 1.1, length(s)));
        }
    }
    return open;
}
fn tray(o : vec3f, d : vec3f) -> Hit {
    let half = 0.5 * P.box.xy;
    let tz = -o.z / min(d.z, -1e-3);
    let s = select(vec2f(-1), vec2f(1), d.xy >= vec2f(0));
    let t2 = (s * half - o.xy) / (d.xy + s * 1e-5);
    var t = min(t2.x, t2.y);
    var n = select(vec3f(0, -s.y, 0), vec3f(-s.x, 0, 0), t2.x < t2.y);
    let radius = P.box.w;
    let at = o.xy + d.xy * t;
    let c = half - radius;
    if (abs(at.x) > c.x && abs(at.y) > c.y) {
        let k = sign(at) * c;
        let m = o.xy - k; let dd = dot(d.xy, d.xy);
        let b = dot(m, d.xy); let q = dot(m, m) - radius * radius;
        let disc = b * b - dd * q;
        if (disc > 0.0 && dd > 1e-8) { t = (-b + sqrt(disc)) / dd; n = vec3f(-(m + d.xy * t) / radius, 0); }
    }
    if (tz <= t) { return Hit(o + d * tz, vec3f(0, 0, 1), 0.0, tz); }
    return Hit(o + d * t, n, 1.0, t);
}

/* The light a place of the tray sends back */
fn room(h : Hit, v : vec3f, wet : f32) -> vec3f {
    let light = normalize(vec3f(-0.42, 0.62, 0.78));
    let half = 0.5 * P.box.xy;
    let uv = vec2f(h.at.x / P.box.x + 0.5, 0.5 - h.at.y / P.box.y);
    let round = length(max(abs(h.at.xy) - half + P.box.w * 1.6, vec2f(0))) / (P.box.w * 1.6);
    if (h.wall == 1.0) {
        let deep = sat(h.at.z / P.box.z);
        let lit = sat(dot(h.normal, light)) * 1.05 + 0.12 + 0.35 * deep * deep;
        let ao = 0.35 + 0.65 * smoothstep(0.0, 0.5, deep);
        let glow = textureSampleLevel(caustics, smp, uv, 0.0).x;
        return mix(P.floorA.rgb, P.floorB.rgb, 0.25) * P.key.rgb * (lit * ao * 0.9 + wet * 0.10 * (glow - 1.0));
    }
    if (h.wall > 1.5) {
        // A pebble: dark, smooth, with a vein, brighter where the caustics fall
        let k = stone(i32(h.wall) - 2);
        let p = (h.at.xy - k.xy) / k.z;
        let q = p * 3.0 + k.xy;
        let bump = vec3f(fbm2(q * 5.0) - 0.47, fbm2(q * 5.0 + 7.0) - 0.47, 0) * 0.22;
        let n = normalize(h.normal + bump);
        let vein = 1.0 - smoothstep(0.02, 0.055, abs(p.x * 0.8 + p.y * 0.35 + 0.16 * sin(p.y * 4.0 + k.x) + 0.12));
        let base = mix(vec3f(0.060, 0.064, 0.074) * (0.75 + 0.7 * fbm2(q * 2.3 + 4.0)), vec3f(0.62, 0.58, 0.52), vein * 0.8);
        let c = textureSampleLevel(caustics, smp, uv, 0.0).x;
        let lit = max(dot(n, light), 0.0) * (1.0 + (c - 1.0) * wet * 0.9);
        let sky = 0.5 + 0.5 * n.z;
        let f = 0.03 + 0.5 * pow(1.0 - sat(dot(-v, n)), 5.0);
        return P.key.rgb * base * (lit * 1.5 + 0.35 * sky) + studio(reflect(v, n)) * f * (0.5 + 0.5 * (1.0 - wet));
    }
    let g = ground(h.at.xy);
    let n = normalize(vec3f(-g.slope, 1.0));
    let edge = half - abs(h.at.xy);
    // Darker next to the walls, and under the one that is between it and the light
    let ao = (1.0 - 0.55 * exp(-min(edge.x, edge.y) * 5.0 / P.box.z)) * (1.0 - 0.4 * smoothstep(0.55, 1.0, round)) * beside(h.at.xy);
    let shade = 1.0 - 0.62 * (1.0 - smoothstep(0.0, 0.55 * P.box.z, half.y - h.at.y + 0.15 * P.box.z))
                    - 0.30 * (1.0 - smoothstep(0.0, 0.45 * P.box.z, h.at.x + half.x));
    let spread = vec2f(0.0035, 0.002) * wet;
    let c = vec3f(textureSampleLevel(caustics, smp, uv - spread, 0.0).x, textureSampleLevel(caustics, smp, uv, 0.0).x,
                  textureSampleLevel(caustics, smp, uv + spread, 0.0).x);
    let focus = mix(vec3f(1), max(vec3f(0.35), 1.0 + (c - 1.0) * P.look.z), wet);
    let key = max(dot(n, light), 0.0) * 1.28 * shade * focus;
    let pool = 0.75 + 0.45 * exp(-dot(uv - vec2f(0.42, 0.45), uv - vec2f(0.42, 0.45)) * 2.6);
    var color = g.color * P.key.rgb * (key * pool + 0.20) * ao;
    if (g.shine > 0.0) {
        let r = reflect(v, normalize(vec3f(-g.slope * 0.5, 1.0)));
        let f = 0.04 + 0.96 * pow(1.0 - sat(-v.z), 5.0);
        color += studio(r) * f * g.shine * ao;
    }
    return color;
}

fn heat_color(t : f32) -> vec3f {
    let h = max(t, 0.0);
    return vec3f(smoothstep(0.05, 0.55, h) * 3.2 + pow(h, 4.0) * 5.0, pow(h, 2.3) * 2.2, pow(h, 5.0) * 1.6);
}

@fragment fn shade(s : Screen) -> @location(0) vec4f {
    let half = 0.5 * P.box.xy;
    let glass = vec3f((s.uv.x - 0.5) * P.box.x, (0.5 - s.uv.y) * P.box.y, P.box.z);
    let eye = vec3f(P.eye.xy, P.box.z + P.eye.z);
    let v = normalize(glass - eye);
    let back = inside(glass, v);
    let dry = room(back, v, 0.0);

    let t = textureSampleLevel(normals, smp, s.uv, 0.0);
    let e = textureSampleLevel(extra, smp, s.uv, 0.0);
    let cover = smoothstep(0.30, 0.62, t.w);
    // The light that comes through a pool also falls around it
    var color = room(back, v, select(1.0, 0.0, back.wall == 1.0));
    if (cover > 0.002) {
        let h = clamp(t.z * 32.0, 0.05, P.box.z);
        let n = normalize(vec3f(t.xy, sqrt(max(1.0 - dot(t.xy, t.xy), 0.02))));
        let at = eye + v * ((h - eye.z) / v.z);
        let o = vec3f(clamp(at.xy, -half + 0.05, half - 0.05), h);
        let r = reflect(v, n);
        let f0 = pow((1.0 - P.absorb.w) / (1.0 + P.absorb.w), 2.0);
        let fresnel = f0 + (1.0 - f0) * pow(1.0 - sat(dot(-v, n)), 5.0);
        let light = normalize(vec3f(-0.42, 0.62, 0.78));
        var inner : vec3f;
        if (P.key.w > 0.5) {
            // Metal: nothing goes through, everything is reflected. The tray around it is too
            let side = smoothstep(0.35, -0.1, r.z);
            let around = P.floorA.rgb * 0.5 + P.floorB.rgb * 0.25;
            inner = mix(studio(r) * vec3f(0.93, 0.95, 1.0), around, side) * 1.05;
            let ao = 0.45 + 0.55 * smoothstep(0.0, 5.0, h);
            inner *= ao;
        } else {
            let bent = refract(v, n, 1.0 / P.absorb.w);
            let hit = inside(o, normalize(vec3f(bent.xy, min(bent.z, -0.08))));
            // A drop in the air is thinner than what is under it
            let way = min(hit.far, t.w * 2.6 + 0.4);
            let through = exp(-P.absorb.rgb * way);
            let wet = room(hit, bent, 1.0) * through;
            let murk = 1.0 - exp(-P.scatter.w * way);
            let turned = 0.55 + 0.45 * sat(dot(n, light));
            inner = mix(wet, P.scatter.rgb * P.key.rgb * turned, murk);
            // Light that comes out of thin edges
            inner += P.scatter.rgb * 0.30 * pow(1.0 - sat(n.z), 2.0) * through;
            if (P.look.x > 0.0) {
                // A crust that floats, and what is under it between its plates
                let p = (o.xy + half) / P.box.x + n.xy * 0.03;
                let warp = vec2f(fbm2(p * 5.0 + F.clock.x * 0.03), fbm2(p * 5.0 + 4.0 - F.clock.x * 0.025));
                let c0 = fbm2(p * 9.0 + warp * 2.6); let c1 = fbm2(p * 23.0 - warp * 1.7 + 11.0);
                let gap = max(1.0 - abs(c0 - 0.47) * 13.0, 0.75 - abs(c1 - 0.47) * 9.0);
                let hot = smoothstep(0.16, 0.62, e.y);
                let heat = e.y * 1.05 - 0.10 + (0.30 + 0.62 * hot) * smoothstep(0.0, 1.0, gap) * (0.75 + 0.35 * F.clock.w)
                    + 0.30 * (1.0 - smoothstep(0.4, 2.2, t.w)) - 0.12 * c1;
                let rough = normalize(n + vec3f(c1 - 0.47, c0 - 0.47, 0) * 1.4);
                let crust = (0.010 + 0.085 * sat(dot(rough, light)) + 0.05 * pow(sat(dot(reflect(v, rough), light)), 10.0)) * vec3f(1.0, 0.84, 0.80);
                inner = crust * (0.5 + c1) + heat_color(heat) * P.look.x;
            }
        }
        var wetColor = mix(inner, studio(r), sat(fresnel * P.look.w) * (1.0 - P.key.w));
        // The lamp itself
        let half_ = normalize(light - v);
        let spec = pow(sat(dot(n, half_)), 420.0) * 9.0 + pow(sat(dot(n, half_)), 60.0) * 0.10;
        wetColor += P.key.rgb * spec * (1.0 - 0.97 * step(0.001, P.look.x)) * (1.0 + F.clock.w);
        // Foam
        let foam = smoothstep(0.25, 1.1, e.x) * P.look.y;
        wetColor = mix(wetColor, P.key.rgb * (0.72 + 0.3 * sat(dot(n, light))), foam * 0.7);
        color = mix(color, wetColor, cover);
    }
    // The rim of the glass
    let q = abs(glass.xy) - (half - P.box.w);
    let rim = -(length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0) - P.box.w) / P.box.x * 100.0;
    color *= 0.25 + 0.75 * smoothstep(0.0, 1.0, rim);
    color += P.key.rgb * 0.10 * exp(-pow((rim - 1.4) * 1.5, 2.0)) * (0.35 + 0.65 * sat(1.0 - s.uv.y - s.uv.x * 0.4));
    return vec4f(color, 1);
}
`;
