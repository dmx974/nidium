/*
 * What is behind the panes: a room is a few boxes and balls a ray meets, worked out for each pixel of a window. x along
 * the wall, y up from its floor, z into the building. Six kinds of shops, and the rooms upstairs.
 */
export const WGSL_INTERIOR = `
struct Room {
    size: vec3f, id: f32, kind: i32, on: f32,           // on: how much its lamps give
    day: vec3f, px: f32,                                // the light of outside at the pane; how wide a pixel is there
    sun: vec3f, l: vec3f, hole: vec4f                   // the sun through the opening (center, half) and where it is
};
struct Met { t: f32, n: vec3f, c: vec3f, e: vec3f, m: i32, id: f32 };      // m: 1 shelves, 2 clothes on a bar, 3 pictures, 4 floor
fn plain(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, r: vec3f, c: vec3f) { boxAt(o, d, w, at, r, c, 0, 0.0); }
fn boxAt(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, r: vec3f, c: vec3f, m: i32, id: f32) {
    let k = 1.0 / d; let a = (at - o) * k; let b = abs(k) * r; let t0 = a - b; let t1 = a + b; let t = max(max(t0.x, t0.y), t0.z);
    if (t > 0.0 && t < (*w).t && t < min(min(t1.x, t1.y), t1.z)) {
        (*w).t = t; (*w).c = c; (*w).e = vec3f(0.0); (*w).m = m; (*w).id = id; (*w).n = -sign(d) * step(t0.yzx, t0.xyz) * step(t0.zxy, t0.xyz);
    }
}
fn ballAt(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, r: vec3f, c: vec3f, e: f32) {
    let q = (o - at) / r; let k = d / r; let a = dot(k, k); let b = dot(q, k); let h = b * b - a * (dot(q, q) - 1.0);
    if (h > 0.0) { let t = (-b - sqrt(h)) / a; if (t > 0.0 && t < (*w).t) { (*w).t = t; (*w).c = c; (*w).e = c * e; (*w).m = 0; (*w).n = normalize((q + k * t) / r); } }
}
fn postAt(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, r: f32, tall: f32, c: vec3f) {       // round, from at.y up
    let q = o.xz - at.xz; let a = dot(d.xz, d.xz); let b = dot(q, d.xz); let h = b * b - a * (dot(q, q) - r * r); if (h < 0.0) { return; }
    let t = (-b - sqrt(h)) / a; let y = o.y + d.y * t - at.y;
    if (t > 0.0 && t < (*w).t && y > 0.0 && y < tall) { (*w).t = t; (*w).c = c; (*w).e = vec3f(0.0); (*w).m = 0; (*w).n = normalize(vec3f(q + d.xz * t, 0.0).xzy); return; }
    let u = (at.y + tall - o.y) / d.y; if (d.y < 0.0 && u > 0.0 && u < (*w).t && length(q + d.xz * u) < r) { (*w).t = u; (*w).c = c; (*w).e = vec3f(0.0); (*w).m = 0; (*w).n = vec3f(0.0, 1.0, 0.0); }
}
/* The colors of a shop go together: two of its own, and whites, blacks, woods */
fn dye(h: f32, id: f32) -> vec3f {
    let own = fract(id * 7.31); let k = fract(h * 13.7);
    if (k < 0.22) { return vec3f(0.58, 0.56, 0.51); } if (k < 0.38) { return vec3f(0.045, 0.045, 0.055); } if (k < 0.54) { return vec3f(0.33, 0.25, 0.17); }
    let hue = own + select(0.0, 0.42, k > 0.80) + (fract(h * 5.3) - 0.5) * 0.14; return (0.10 + 0.42 * fract(h * 3.1)) * mix(vec3f(1.0), clamp(abs(fract(hue + vec3f(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, vec3f(0.0), vec3f(1.0)), 0.72);
}
/* Shelves with a depth: what stands in front, then the board or the back */
fn onShelves(p: vec3f, d: vec3f, w: Met, r: Room) -> vec3f {
    let side = abs(w.n.x) > 0.5; let a = select(p.x, p.z, side); let along = select(d.x, d.z, side); let into = max(-dot(d, w.n), 0.05); let tall = 0.40; let row = floor(p.y / tall); let fy = p.y - row * tall; let kind = i32(fract(w.id * 3.7) * 3.99);
    let wood = select(vec3f(0.23, 0.14, 0.075), vec3f(0.52, 0.51, 0.48), fract(w.id * 1.7) > 0.5); let up = abs(fract(a / 1.25) - 0.5) * 1.25;
    if (fy < 0.028 || up > 0.606) { return wood; }
    let q = vec2f(a, fy) + vec2f(along, d.y) * (0.06 / into); let one = select(select(0.105, 0.36, kind == 0), 0.19, kind == 2); let cell = floor(q.x / one); let h = hash21(vec2f(cell + row * 37.0, w.id * 91.0)); let f = abs(fract(q.x / one) - 0.5) * one;
    let far = clamp(r.px / one * 2.0 - 0.4, 0.0, 1.0); let mean = (dye(0.41, w.id) + dye(0.73, w.id) + dye(0.05, w.id)) * 0.22;
    var half = one * 0.5 - 0.012; var top = 0.15 + 0.19 * h; var c = dye(h, w.id);
    if (kind == 0) { let fold = floor(q.y / 0.045); c = dye(hash21(vec2f(cell + row * 11.0, fold + w.id)), w.id) * (0.6 + 0.4 * smoothstep(0.0, 0.012, fract(q.y / 0.045) * 0.045)); top = 0.045 * floor(3.0 + 4.0 * h); half -= 0.02; }
    else if (kind == 1) { half = mix(0.036, 0.013, smoothstep(0.17, 0.215, q.y)); top = 0.27 + 0.05 * h; c = mix(c, vec3f(0.5, 0.46, 0.36), step(0.07, q.y) * step(q.y, 0.14)); c += vec3f(0.35) * step(abs(f - 0.018), 0.004); }
    else if (kind == 2) { c = mix(c, vec3f(0.55), step(0.45, fract(q.y / top)) * step(fract(q.y / top), 0.72)); }
    else { half = 0.045 * (0.6 + 0.4 * sin(q.y * 26.0 + h * 6.0)); top = 0.12 + 0.17 * h; if (h < 0.35) { half = 0.0; } }
    if (q.y > 0.028 && q.y < top && f < half && q.y < tall) { return mix(c * (0.55 + 0.45 * smoothstep(0.03, 0.09, q.y)) * (1.0 - 0.35 * f / max(half, 0.01)), mean, far); }
    let ty = select(fy - 0.028, tall - fy, d.y > 0.0) / max(abs(d.y), 1e-3); return mix(wood * select(0.34, select(0.7, 0.22, d.y > 0.0), ty < 0.34 / into), mean, far * 0.7);
}
fn hanging(p: vec3f, w: Met, r: Room) -> vec3f {                     // a bar of clothes, seen from the side or from its end
    let a = select(p.x, p.z, abs(w.n.x) > 0.5 || fract(w.id * 5.0) < 0.0); let k = floor(a / 0.062); let h = hash21(vec2f(k, w.id * 53.0)); let f = fract(a / 0.062); let far = clamp(r.px / 0.062 - 0.3, 0.0, 1.0);
    return mix(dye(floor(h * 9.0) / 9.0 + 0.03, w.id) * (0.45 + 0.75 * sin(f * 3.14159)), dye(0.41, w.id) * 0.6 + 0.05, far);
}
fn pictures(p: vec3f, w: Met) -> vec3f {
    let a = select(p.x, p.z, abs(w.n.x) > 0.5); let step1 = 1.7 + 1.8 * fract(w.id * 5.7); let k = floor(a / step1); let h = hash22(vec2f(k, w.id * 31.0)); let kind = fract(h.x * 7.7 + w.id * 3.0); if (kind > 0.72) { return w.c; }
    let q = vec2f((fract(a / step1) - 0.5) * step1, p.y - 1.62); let half = vec2f(0.24 + 0.50 * h.x, 0.26 + 0.40 * h.y); let e = abs(q) - half; let d = max(e.x, e.y);
    if (d > 0.0) { return w.c * (1.0 - 0.25 * smoothstep(0.10, 0.0, d)); } if (d > -0.03) { return select(vec3f(0.05, 0.035, 0.02), vec3f(0.45, 0.35, 0.18), h.y > 0.6); } if (d > -0.09 && h.x > 0.4) { return vec3f(0.60, 0.58, 0.54); }
    let n = tnoise(q * 0.31 + h * 7.0); let m = tnoise(q * 0.09 + h.yx * 5.0);
    if (kind < 0.25) { return vec3f(0.05, 0.05, 0.055) + 0.55 * smoothstep(0.35, 0.65, m.r + 0.4 * (n.r - 0.5)); }            // an old photograph
    if (kind < 0.50) { return mix(mix(dye(h.x, w.id), dye(h.y + 0.3, w.id), smoothstep(0.46, 0.50, m.r)), dye(h.x + 0.5, w.id + 0.2), smoothstep(0.55, 0.57, n.g)); }
    let y = q.y / half.y; return mix(mix(vec3f(0.05, 0.16, 0.20), vec3f(0.32, 0.26, 0.17), smoothstep(-0.45, -0.55, y + 0.3 * m.r)), mix(vec3f(0.55, 0.32, 0.16), vec3f(0.12, 0.24, 0.38), clamp(y, 0.0, 1.0)), smoothstep(-0.05, 0.02, y)) * (0.8 + 0.4 * n.r);
}
fn dummy(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, id: f32) {               // a mannequin, dressed
    let b = o - at; let near = length(cross(b + vec3f(0.0, -0.95, 0.0), d)); if (near > 1.15) { return; }
    let skin = select(vec3f(0.62, 0.60, 0.56), vec3f(0.06), fract(id * 9.0) < 0.35); let top = dye(id + 0.07, id * 0.37); let low = dye(id * 1.9 + 0.31, id * 0.37); let turn = (fract(id * 4.0) - 0.5) * 0.10;
    ballAt(o, d, w, at + vec3f(turn, 1.70, 0.0), vec3f(0.075, 0.115, 0.095), skin, 0.0); postAt(o, d, w, at + vec3f(turn * 0.5, 1.42, 0.0), 0.045, 0.20, skin);
    ballAt(o, d, w, at + vec3f(0.0, 1.27, 0.0), vec3f(0.185, 0.24, 0.115), top, 0.0); ballAt(o, d, w, at + vec3f(0.0, 1.05, 0.0), vec3f(0.145, 0.22, 0.105), top, 0.0);
    ballAt(o, d, w, at + vec3f(0.225, 1.13, 0.02), vec3f(0.045, 0.30, 0.055), mix(top, skin, step(0.5, fract(id * 6.0))), 0.0); ballAt(o, d, w, at + vec3f(-0.225, 1.13, -0.03), vec3f(0.045, 0.30, 0.055), mix(top, skin, step(0.5, fract(id * 6.0))), 0.0);
    if (fract(id * 2.7) < 0.5) { ballAt(o, d, w, at + vec3f(0.0, 0.80, 0.0), vec3f(0.235, 0.36, 0.19), low, 0.0); postAt(o, d, w, at + vec3f(-0.08, 0.0, 0.0), 0.040, 0.7, skin); postAt(o, d, w, at + vec3f(0.08, 0.0, 0.03), 0.040, 0.7, skin); }
    else { ballAt(o, d, w, at + vec3f(-0.085, 0.50, 0.0), vec3f(0.085, 0.52, 0.10), low, 0.0); ballAt(o, d, w, at + vec3f(0.085, 0.50, 0.04), vec3f(0.085, 0.52, 0.10), low, 0.0); }
}
fn table(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, id: f32, cloth: vec3f) {
    postAt(o, d, w, at + vec3f(0.0, 0.71, 0.0), 0.42, 0.035, cloth); postAt(o, d, w, at, 0.035, 0.71, vec3f(0.05)); postAt(o, d, w, at, 0.24, 0.03, vec3f(0.05));
    for (var s = -1.0; s < 2.0; s += 2.0) { let c = at + vec3f(s * 0.68, 0.0, 0.1 * s); plain(o, d, w, c + vec3f(0.0, 0.44, 0.0), vec3f(0.20, 0.025, 0.20), vec3f(0.22, 0.13, 0.07)); plain(o, d, w, c + vec3f(s * 0.19, 0.68, 0.0), vec3f(0.018, 0.22, 0.19), vec3f(0.22, 0.13, 0.07)); plain(o, d, w, c + vec3f(0.0, 0.21, 0.0), vec3f(0.17, 0.21, 0.012), vec3f(0.08, 0.05, 0.03)); }
    ballAt(o, d, w, at + vec3f(0.05, 0.79, 0.0), vec3f(0.035, 0.05, 0.035), vec3f(1.0, 0.62, 0.25), 3.0);
}
fn plant(o: vec3f, d: vec3f, w: ptr<function, Met>, at: vec3f, id: f32) {             // four planes of long leaves over a pot
    postAt(o, d, w, at, 0.17, 0.42, vec3f(0.42, 0.40, 0.36));
    for (var k = 0; k < 4; k++) {
        let a = f32(k) * 0.785 + id * 6.0; let n = vec3f(cos(a), 0.0, sin(a)); let t = dot(at - o, n) / dot(d, n); if (t <= 0.0 || t > (*w).t) { continue; }
        let p = o + d * t - at - vec3f(0.0, 0.40, 0.0); let q = vec2f(p.x * -n.z + p.z * n.x, p.y); let r = length(q); if (r > 1.45 || q.y < -0.1) { continue; }
        // Each leaf bends out as it goes up
        let b = (atan2(q.x, q.y + 0.12) - 0.55 * sign(q.x) * r * r * 0.5) * 7.0 + f32(k) * 0.4; let one = floor(b); let h = hash21(vec2f(one, f32(k) + id * 9.0)); let long = 0.75 + 0.65 * h; let f = abs(fract(b) - 0.5) * 2.0;
        if (r < long && f < 0.72 * sqrt(max(1.0 - r / long, 0.0)) + 0.06) { (*w).t = t; (*w).c = vec3f(0.035, 0.085, 0.022) * (0.55 + 0.9 * h) * (0.6 + 0.5 * f); (*w).e = vec3f(0.0); (*w).m = 0; (*w).n = normalize(vec3f(-n.x * 0.4, 0.8, -0.5)); }
    }
}
fn shopOf(o: vec3f, d: vec3f, w: ptr<function, Met>, r: Room) {
    let s = r.size; let id = r.id; let rich = fr.detail.x > 0.5; let back = s.z - 0.2;
    switch (r.kind) {
        case 0: {                                       // clothes
            plain(o, d, w, vec3f(s.x * 0.5, 0.09, 0.85), vec3f(s.x * 0.5 - 0.3, 0.09, 0.55), vec3f(0.42, 0.40, 0.37));
            for (var k = 0; k < select(2, 4, rich); k++) { let h = hash22(vec2f(f32(k) + id * 17.0, id)); if (k == 3 && h.x < 0.4) { continue; } dummy(o, d, w, vec3f((f32(k) + 0.35 + 0.35 * h.x) * s.x / 4.0, 0.18, 0.75 + 0.35 * h.y), h.x + id); }
            for (var k = 0.0; k < 2.0; k += 1.0) { let x = s.x * (0.27 + 0.46 * k); boxAt(o, d, w, vec3f(x, 1.06, 3.0), vec3f(1.05, 0.42, 0.22), vec3f(0.3), 2, id + k * 0.13); plain(o, d, w, vec3f(x, 1.54, 3.0), vec3f(1.12, 0.012, 0.012), vec3f(0.5)); plain(o, d, w, vec3f(x - 1.1, 0.77, 3.0), vec3f(0.012, 0.77, 0.012), vec3f(0.5)); plain(o, d, w, vec3f(x + 1.1, 0.77, 3.0), vec3f(0.012, 0.77, 0.012), vec3f(0.5)); }
            boxAt(o, d, w, vec3f(s.x * 0.5, 1.25, back), vec3f(s.x * 0.5, 1.25, 0.2), vec3f(0.3), 1, floor(id * 9.0) + 0.08);
        }
        case 1: {                                       // a bar
            plain(o, d, w, vec3f(s.x * 0.56, 0.54, 4.7), vec3f(s.x * 0.36, 0.54, 0.30), mix(vec3f(0.20, 0.10, 0.05), dye(id, id), 0.4)); plain(o, d, w, vec3f(s.x * 0.56, 1.10, 4.62), vec3f(s.x * 0.37, 0.025, 0.42), vec3f(0.10, 0.09, 0.085));
            boxAt(o, d, w, vec3f(s.x * 0.56, 1.45, back), vec3f(s.x * 0.34, 1.05, 0.2), vec3f(0.3), 1, floor(id * 9.0) + 0.46);
            for (var k = 0.0; k < 4.0; k += 1.0) { let x = s.x * (0.27 + 0.18 * k); postAt(o, d, w, vec3f(x, 0.74, 4.0), 0.17, 0.06, vec3f(0.30, 0.08, 0.05)); postAt(o, d, w, vec3f(x, 0.0, 4.0), 0.022, 0.74, vec3f(0.35)); ballAt(o, d, w, vec3f(x + 0.3, 2.25, 4.5), vec3f(0.15, 0.13, 0.15), vec3f(1.0, 0.66, 0.34), 5.0); plain(o, d, w, vec3f(x + 0.3, 3.2, 4.5), vec3f(0.008, 0.9, 0.008), vec3f(0.03)); }
            table(o, d, w, vec3f(s.x * 0.22, 0.0, 1.25), id, vec3f(0.30, 0.19, 0.11)); table(o, d, w, vec3f(s.x * 0.66, 0.0, 1.5), id + 0.3, vec3f(0.30, 0.19, 0.11)); if (rich) { table(o, d, w, vec3f(s.x * 0.45, 0.0, 2.8), id + 0.3, vec3f(0.30, 0.19, 0.11)); }
        }
        case 2: {                                       // food and what one forgot to take
            for (var k = 0.0; k < 3.0; k += 1.0) { boxAt(o, d, w, vec3f(s.x * (0.22 + 0.28 * k), 0.80, 3.3), vec3f(0.42, 0.80, 1.45), vec3f(0.3), 1, floor(id * 9.0) + 0.68 + k * 0.02); }
            boxAt(o, d, w, vec3f(s.x * 0.5, 1.2, back), vec3f(s.x * 0.5, 1.2, 0.2), vec3f(0.3), 1, floor(id * 9.0) + 0.42);
            plain(o, d, w, vec3f(s.x * 0.86, 0.50, 1.2), vec3f(0.75, 0.50, 0.35), vec3f(0.42, 0.42, 0.40)); plain(o, d, w, vec3f(s.x * 0.90, 1.14, 1.2), vec3f(0.18, 0.13, 0.14), vec3f(0.04));
            for (var k = 0.0; k < 3.0; k += 1.0) { let x = s.x * 0.14 + k * 0.95; plain(o, d, w, vec3f(x, 0.40, 0.75), vec3f(0.40, 0.40, 0.30), vec3f(0.24, 0.15, 0.08)); ballAt(o, d, w, vec3f(x, 0.78, 0.75), vec3f(0.36, 0.14, 0.26), dye(k * 0.37 + 0.6, id + 0.2) + vec3f(0.18, 0.08, 0.0), 0.0); }
        }
        case 3: {                                       // boards for the waves
            for (var k = 0; k < select(4, 7, rich); k++) { let h = hash22(vec2f(f32(k) * 3.0, id * 31.0)); let c = dye(h.x + 0.6, id); ballAt(o, d, w, vec3f(0.55 + f32(k) * (s.x - 1.1) / 6.0, 1.10, 0.9 + 0.5 * h.y), vec3f(0.27, 1.08, 0.045), mix(c, vec3f(0.62), 0.45), 0.0); }
            boxAt(o, d, w, vec3f(s.x * 0.7, 1.06, 3.4), vec3f(1.3, 0.42, 0.24), vec3f(0.3), 2, id + 0.13); plain(o, d, w, vec3f(s.x * 0.25, 0.45, 3.2), vec3f(0.9, 0.45, 0.45), vec3f(0.34, 0.22, 0.12)); boxAt(o, d, w, vec3f(s.x * 0.5, 1.25, back), vec3f(s.x * 0.5, 1.25, 0.2), vec3f(0.3), 1, floor(id * 9.0) + 0.08);
        }
        case 4: {                                       // tables, white cloths
            for (var k = 0; k < select(3, 6, rich); k++) { let h = hash22(vec2f(f32(k) * 5.0, id * 13.0)); table(o, d, w, vec3f((f32(k % 3) + 0.5) * s.x / 3.0 + (h.x - 0.5) * 0.4, 0.0, 1.05 + f32(k / 3) * 1.9 + h.y * 0.3), id, vec3f(0.62, 0.60, 0.56)); }
            for (var k = 0.0; k < 3.0; k += 1.0) { ballAt(o, d, w, vec3f((k + 0.5) * s.x / 3.0, 2.35, 1.9), vec3f(0.24, 0.16, 0.24), vec3f(1.0, 0.70, 0.38), 3.5); plain(o, d, w, vec3f((k + 0.5) * s.x / 3.0, 3.3, 1.9), vec3f(0.008, 0.9, 0.008), vec3f(0.03)); }
            plain(o, d, w, vec3f(s.x * 0.5, 0.52, 5.4), vec3f(s.x * 0.3, 0.52, 0.3), vec3f(0.17, 0.09, 0.05)); plant(o, d, w, vec3f(0.5, 0.0, 0.9), id);
        }
        default: {                                      // the lobby of a hotel
            plain(o, d, w, vec3f(s.x * 0.62, 0.55, 5.0), vec3f(1.9, 0.55, 0.32), vec3f(0.22, 0.12, 0.06)); plain(o, d, w, vec3f(s.x * 0.62, 1.12, 4.95), vec3f(2.0, 0.03, 0.42), vec3f(0.55, 0.53, 0.49));
            let c = dye(id + 0.66, id) + 0.04; for (var k = 0.0; k < 2.0; k += 1.0) { let x = s.x * (0.24 + 0.42 * k); plain(o, d, w, vec3f(x, 0.24, 1.7), vec3f(1.05, 0.20, 0.42), c); plain(o, d, w, vec3f(x, 0.62, 2.04), vec3f(1.05, 0.28, 0.10), c * 0.9); plain(o, d, w, vec3f(x - 1.0, 0.44, 1.7), vec3f(0.10, 0.18, 0.42), c * 0.9); plain(o, d, w, vec3f(x + 1.0, 0.44, 1.7), vec3f(0.10, 0.18, 0.42), c * 0.9); }
            plant(o, d, w, vec3f(0.55, 0.0, 0.7), id); plant(o, d, w, vec3f(s.x - 0.6, 0.0, 1.0), id + 0.4); ballAt(o, d, w, vec3f(s.x * 0.46, 3.0, 2.6), vec3f(0.42, 0.26, 0.42), vec3f(1.0, 0.76, 0.48), 3.5);
        }
    }
}
fn homeOf(o: vec3f, d: vec3f, w: ptr<function, Met>, r: Room) {
    let s = r.size; let id = r.id; let h = hash22(vec2f(id * 71.0, id * 13.0)); let c = dye(h.x, id);
    if (h.y < 0.55) {                                   // a bed, its lamp
        let x = s.x * (0.35 + 0.3 * h.x); plain(o, d, w, vec3f(x, 0.28, s.z - 1.15), vec3f(0.82, 0.28, 1.05), vec3f(0.58, 0.56, 0.52)); plain(o, d, w, vec3f(x, 0.40, s.z - 1.55), vec3f(0.84, 0.18, 0.70), c); plain(o, d, w, vec3f(x, 0.80, s.z - 0.06), vec3f(0.95, 0.75, 0.06), vec3f(0.24, 0.14, 0.08)); ballAt(o, d, w, vec3f(x + 1.15, 0.95, s.z - 0.4), vec3f(0.15, 0.14, 0.15), vec3f(1.0, 0.70, 0.40), 4.0);
    } else {                                            // a table or a sofa, a tall lamp, something high against the wall
        plain(o, d, w, vec3f(s.x * 0.45, 0.24, s.z - 0.8), vec3f(1.0, 0.22, 0.42), c); plain(o, d, w, vec3f(s.x * 0.45, 0.60, s.z - 0.45), vec3f(1.0, 0.30, 0.10), c); plain(o, d, w, vec3f(s.x - 0.35, 1.0, s.z * 0.55), vec3f(0.30, 1.0, 0.55), vec3f(0.26, 0.16, 0.09)); ballAt(o, d, w, vec3f(s.x * 0.18, 1.62, s.z - 0.6), vec3f(0.19, 0.17, 0.19), vec3f(1.0, 0.72, 0.42), 4.0); plain(o, d, w, vec3f(s.x * 0.18, 0.8, s.z - 0.6), vec3f(0.012, 0.8, 0.012), vec3f(0.05));
    }
}
/* What the eye gets from a room, through a point of its pane */
fn seenIn(o: vec3f, d0: vec3f, r: Room, shop: bool) -> vec3f {
    let d = select(d0, vec3f(1e-4), abs(d0) < vec3f(1e-4)); let s = r.size; let far = (select(vec3f(0.0), s, d > vec3f(0.0)) - o) / d; var w = Met(min(far.x, min(far.y, far.z)), vec3f(0.0), vec3f(0.0), vec3f(0.0), 0, r.id);
    let tint = hash22(vec2f(r.id * 37.0, 3.0)); let paper = mix(vec3f(0.60, 0.57, 0.51), dye(tint.x * 0.4 + 0.6, r.id) + 0.18, select(0.45, 0.20, shop));
    if (w.t == far.y) { w.n = vec3f(0.0, -sign(d.y), 0.0); w.c = select(select(vec3f(0.26, 0.16, 0.09), vec3f(0.34, 0.32, 0.29), tint.y > 0.5), vec3f(0.62, 0.61, 0.58), d.y > 0.0); w.m = select(4, 5, d.y > 0.0); }
    else if (w.t == far.x) { w.n = vec3f(-sign(d.x), 0.0, 0.0); w.c = paper; w.m = 3; } else { w.n = vec3f(0.0, 0.0, -1.0); w.c = paper; w.m = 3; }
    if (shop) { shopOf(o, d, &w, r); } else { homeOf(o, d, &w, r); }
    let p = o + d * w.t; var c = w.c; var e = w.e * min(r.on, 1.0);
    switch (w.m) {
        case 1: { c = onShelves(p, d, w, r); }
        case 2: { c = hanging(p, w, r); }
        case 3: { c = pictures(p, w) * select(0.72, 1.0, p.y > 0.12); }
        case 4: { let q = select(p.xz / vec2f(0.6, 0.6), vec2f(p.x / 0.14, p.z / 1.4 + floor(p.x / 0.14) * 0.37), tint.y < 0.5); let g = abs(fract(q) - 0.5); let one = hash21(floor(q)); c *= (0.82 + 0.3 * one) * (1.0 - 0.45 * step(0.475, max(g.x, g.y)) * clamp(1.0 - r.px * 30.0, 0.0, 1.0)); }
        case 5: { if (shop) { let g = abs(fract(vec2f(p.x / 1.5, p.z / 1.6)) - 0.5) * vec2f(1.5, 1.6); let lamp = select(step(length(g), 0.075), step(max(abs(g.x) - 0.11, abs(g.y) - 0.55), 0.0), tint.x > 0.62); e = vec3f(7.0) * lamp * r.on; c *= 0.85; } }
        default: {}
    }
    // The lamps of the ceiling, brighter on what looks up and next to the walls; the day that comes in by the pane
    let warm = mix(vec3f(1.0, 0.70, 0.42), vec3f(0.92, 0.95, 1.0), select(step(0.86, tint.y), smoothstep(0.35, 0.8, tint.y), shop)); let bowl = 0.62 + 0.38 * sin(p.x * 4.19 + 1.0) * step(0.5, abs(w.n.z)); let corner = min(min(p.x, s.x - p.x), min(p.y, s.y - p.y)); let hidden = 0.62 + 0.38 * smoothstep(0.0, 0.45, corner);
    let lamps = r.on * (0.42 + 0.62 * max(w.n.y, 0.0) + 0.30 * abs(w.n.z) * bowl * smoothstep(0.3, 2.4, p.y)) * hidden * select(0.55, 1.0, shop);
    let fall = 1.0 / (1.0 + sq(p.z / 2.0)); let sky1 = r.day * (0.32 + 0.45 * max(-w.n.z, 0.0) + 0.35 * max(w.n.y, 0.0)) * fall * hidden;
    var sun = vec3f(0.0); if (r.l.z < -0.02) { let q = p - r.l * (p.z / r.l.z); let k = abs(q.xy - r.hole.xy) - r.hole.zw; let b = 0.01 + p.z * 0.02; sun = r.sun * max(dot(w.n, r.l), 0.0) * smoothstep(b, -b, max(k.x, k.y)); }
    return c * (warm * lamps + sky1 + sun) + e * warm;
}
`;
