/* The glass marble, ray traced : reflection, refraction with dispersion */

import { COMMON, noise3 } from "./common.ts";

export const MARBLE = COMMON + noise3(2, 3) + /* wgsl */`
struct Box { pos : vec4f, half : vec4f, quat : vec4f, color : vec4f };
struct Marble {
    center : vec4f,          // w : radius
    rx : vec4f, ry : vec4f, rz : vec4f,   // its axes
    squash : vec4f,          // axis, amount
    tint : vec4f,            // the ribbon in the glass, w : number of boxes
    boxes : array<Box, 8>
};
@group(0) @binding(1) var<uniform> m : Marble;

struct Out {
    @builtin(position) at : vec4f,
    @location(0) world : vec3f,
    @location(1) normal : vec3f
};

@vertex fn vertex(@location(0) v : vec3f) -> Out {
    var o : Out;
    let axis = m.squash.xyz;
    let k = m.squash.w;
    let along = dot(v, axis);
    let s = (v - axis * along) * (1.0 + k * 0.5) + axis * along * (1.0 - k);
    // squashed against what it hit : the contact point stays where it is
    let p = m.center.xyz + s * m.center.w - axis * (k * m.center.w);
    o.world = p;
    o.normal = normalize((v - axis * along) / (1.0 + k * 0.5) + axis * along / (1.0 - k));
    o.at = g.viewProj * vec4f(p, 1.0);
    return o;
}

@vertex fn shadow(@location(0) v : vec3f) -> @builtin(position) vec4f {
    return g.lightViewProj * vec4f(m.center.xyz + v * m.center.w, 1.0);
}

fn turn(q : vec4f, v : vec3f) -> vec3f {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

// What a ray leaving the marble sees : the closest of the boxes around, or the sky
fn trace(ro : vec3f, rd : vec3f) -> vec3f {
    var best = 1e9;
    var hit = -1;
    var bn = vec3f(0.0);
    var bp = vec3f(0.0);
    for (var i = 0; i < i32(m.tint.w); i++) {
        let b = m.boxes[i];
        let q = vec4f(-b.quat.xyz, b.quat.w);
        let o = turn(q, ro - b.pos.xyz);
        var d = turn(q, rd);
        d = select(d, vec3f(0.0001), abs(d) < vec3f(0.0001));
        let t0 = (-b.half.xyz - o) / d;
        let t1 = (b.half.xyz - o) / d;
        let lo = min(t0, t1);
        let hi = max(t0, t1);
        let near = max(max(lo.x, lo.y), lo.z);
        let far = min(min(hi.x, hi.y), hi.z);
        if (near < far && near > 0.0 && near < best) {
            best = near;
            hit = i;
            let at = o + d * near;
            var ln = vec3f(0.0);
            if (near == lo.x) { ln.x = -sign(d.x); } else if (near == lo.y) { ln.y = -sign(d.y); } else { ln.z = -sign(d.z); }
            bn = turn(b.quat, ln);
            bp = at;
        }
    }
    if (hit < 0) {
        var c = skyColor(rd);
        // a hint of the cloud deck
        if (rd.y < 0.0) {
            let t = (g.fwd.w - ro.y) / min(rd.y, -0.02);
            let q = (ro + rd * t) * 0.045;
            let cl = smoothstep(0.35, 0.75, noise3(q + vec3f(g.eye.w * 0.01, 0.0, 0.0)));
            c = mix(c, mix(g.cloudDark.rgb, g.cloudLit.rgb, cl), smoothstep(0.0, -0.25, rd.y));
        }
        return c;
    }
    let b = m.boxes[hit];
    let mat = i32(b.half.w + 0.5);
    let theme = i32(b.color.w + 0.5);
    var albedo = vec3f(0.86, 0.78, 0.68);
    var emit = vec3f(0.0);
    let edge = min(b.half.x - abs(bp.x), b.half.z - abs(bp.z));
    let band = select(0.0, 1.0, edge > 0.03 && edge < 0.25 && bp.y > b.half.y - 0.02);
    if (theme == 1) { albedo = vec3f(0.06, 0.05, 0.13); emit = vec3f(0.1, 0.8, 1.0) * band * 2.0; }
    else if (theme == 2) { albedo = vec3f(0.65, 0.8, 0.92); albedo = mix(albedo, vec3f(0.1, 0.45, 0.6), band); }
    else { albedo = mix(albedo, vec3f(0.95, 0.6, 0.2), band); }
    if (mat == 1) { albedo = vec3f(0.3, 0.6, 0.8); }
    if (mat == 4) { emit = vec3f(1.0, 0.3, 0.2); }
    if (mat == 3 || mat == 6) { albedo = vec3f(0.8, 0.55, 0.3); }
    let light = max(dot(bn, g.sun.xyz), 0.0) * g.sunColor.rgb + (g.zenith.rgb + g.horizon.rgb) * 0.4;
    return albedo * light * b.color.rgb + emit;
}

@fragment fn fragment(i : Out) -> @location(0) vec4f {
    let n = normalize(i.normal);
    let c = m.center.xyz;
    let R = m.center.w;
    let v = normalize(i.world - g.eye.xyz);   // towards the marble
    let ndv = clamp(dot(n, -v), 0.0, 1.0);

    // Through the glass, one ray per color : each bends a little differently
    var seen = vec3f(0.0);
    var exitFar = vec3f(0.0);
    for (var k = 0; k < 3; k++) {
        let ior = 1.40 + 0.075 * f32(k);
        let in1 = refract(v, n, 1.0 / ior);
        let len = max(-2.0 * dot(i.world - c, in1), 0.0);
        let p2 = i.world + in1 * len;
        let n2 = normalize(p2 - c);
        var out = refract(in1, -n2, ior);
        if (dot(out, out) < 0.01) { out = reflect(in1, -n2); }
        let col = trace(p2, out);
        seen[k] = col[k];
        if (k == 1) { exitFar = p2; }
    }

    // The ribbon inside, which turns with the marble
    var inner = vec3f(0.0);
    var cover = 0.0;
    let steps = 9;
    let dir = (exitFar - i.world) / f32(steps);
    for (var s = 0; s < steps; s++) {
        let q = (i.world + dir * (f32(s) + 0.5) - c) / R;
        let l = vec3f(dot(q, m.rx.xyz), dot(q, m.ry.xyz), dot(q, m.rz.xyz));
        let r = length(l);
        let a = atan2(l.z, l.x);
        let h1 = l.y - 0.34 * sin(a * 2.0 + r * 4.0);
        let body = smoothstep(0.78, 0.55, r);
        let d1 = smoothstep(0.15, 0.04, abs(h1)) * body * smoothstep(0.1, 0.3, r);
        let h2 = l.x - 0.3 * sin(l.y * 5.0) * l.z - 0.05;
        let d2 = smoothstep(0.08, 0.02, abs(h2)) * smoothstep(0.55, 0.35, r);
        let w = (d1 + d2) * 0.47 * (1.0 - cover);
        let colr = select(m.tint.rgb, mix(vec3f(1.0, 0.95, 0.85), m.tint.rgb, 0.25), d2 > d1);
        inner += colr * w;
        cover += w;
    }
    let shine = 0.55 + 0.6 * max(dot(n, g.sun.xyz), 0.0) + 0.3;
    var col = seen * vec3f(0.93, 0.98, 1.0) * (1.0 - cover) + inner * shine;

    // Over it, the surface
    let fres = 0.045 + 0.955 * pow(1.0 - ndv, 5.0);
    let rd = reflect(v, n);
    let refl = trace(i.world + n * 0.01, rd);
    col = mix(col, refl, clamp(fres * 1.15, 0.0, 1.0));
    let s = max(dot(rd, g.sun.xyz), 0.0);
    col += g.sunColor.rgb * (pow(s, 600.0) * 14.0 + pow(s, 40.0) * 0.25);
    col += vec3f(1.0) * pow(max(dot(rd, normalize(vec3f(-0.6, 0.7, 0.4))), 0.0), 90.0) * 1.2;
    col += mix(g.horizon.rgb, m.tint.rgb, 0.5) * pow(1.0 - ndv, 3.0) * 0.45;
    return vec4f(col, dot(i.world - g.eye.xyz, g.fwd.xyz));
}

// The ghost of the best run : only its outline, added over the picture
@fragment fn ghost(i : Out) -> @location(0) vec4f {
    let n = normalize(i.normal);
    let ndv = clamp(dot(n, normalize(g.eye.xyz - i.world)), 0.0, 1.0);
    let col = vec3f(0.55, 0.85, 1.0) * (pow(1.0 - ndv, 2.0) * 1.3 + 0.06) * g.lens.w;
    return vec4f(col, 0.0);
}
`;

/* ---------------------------------------------------------------- crystals, rings, halos, sparks */
