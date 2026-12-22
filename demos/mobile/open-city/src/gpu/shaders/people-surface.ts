/*
 * What the people are made of: from the pictures of a part, and from where the point is on the body, a surface for the
 * light (material.ts): skin with its pores, its lips and its ears, cloth with its weave, hair along its strands, eyes
 * with an iris under a cornea.
 */
import { Material } from "../meshes/people/body-file.ts";
import { Print } from "../meshes/people/closet.ts";

export const WGSL_PEOPLE_SURFACE = `
@group(2) @binding(0) var colorTex: texture_2d<f32>;
@group(2) @binding(1) var bumpTex: texture_2d<f32>;                     // normal; how much it shines: under a half cloth, over it skin
var<private> dress: Dress;                                              // of the person of this pixel (people-dress.ts)
// The axes of the picture on the surface (C. Schuler)
struct Axes { t: vec3f, b: vec3f };
fn axesOf(n: vec3f, p: vec3f, uv: vec2f) -> Axes {
    let px = dpdx(p); let py = dpdy(p); let ux = dpdx(uv); let uy = dpdy(uv); let a = cross(py, n); let b = cross(n, px);
    let t = a * ux.x + b * uy.x; let q = a * ux.y + b * uy.y; let k = inverseSqrt(max(max(dot(t, t), dot(q, q)), 1e-20)); return Axes(t * k, q * k);
}
// Under a chin and in a collar the pictures have the shadows of the body they were made for: most of it goes
fn unshaded(c: vec3f, skin: f32, much: f32) -> vec3f { return c * mix(1.0, clamp(skin / max(lum(c), 0.01), 1.0, 2.2), much); }
struct Point { turn: mat3x3f, lp: vec3f,       // turn: from the mesh to the world
    uv: vec2f, wp: vec3f, n: vec3f, who: u32, near: f32, px: vec2f };       // near: 1 where a pixel is under a millimeter
fn skinOf(i: Point, tone: vec3f, colorIn: vec3f, shine: f32, n0: vec3f, a: Axes) -> Surf {
    // The pictures of the library are more orange than a skin: a part of their color goes, then it gets the one of who it is
    let color = mix(vec3f(lum(colorIn)), colorIn, 0.86) * tone;
    // Pores and fine lines, which a picture of a face hasn't the pixels for
    let q = i.uv * 21.0; let d1 = tnoise(q); let d2 = tnoise(q * 3.1 + 0.37); let grains = (vec2f(d1.r, tnoise(q + 0.53).r) - 0.5) * 0.16 + (vec2f(d2.r, tnoise(q * 3.1 + 0.81).r) - 0.5) * 0.14;
    let n = normalize(n0 + (a.t * grains.x + a.b * grains.y) * i.near);
    var s = surf(color * (1.0 + (d2.r - 0.5) * 0.10 * i.near), mix(0.64, 0.46, shine) + (d1.r - 0.5) * 0.12, n);
    s.f0 = 0.028; s.skin = 1.0; s.curve = 7.0; s.porous = 0.2;
    let m = i.lp - dress.mouth.xyz; let e = i.lp - dress.eyes.xyz; let head = step(-0.12, m.y);
    // The nose is thin, the ears are thinner: light goes through
    let nose = head * smoothstep(0.022, 0.006, abs(e.x)) * smoothstep(0.012, 0.024, m.y) * smoothstep(-0.005, -0.025, e.y);
    let ear = head * smoothstep(0.066, 0.074, abs(e.x)) * smoothstep(0.03, 0.0, abs(e.y + 0.02) - 0.035);
    s.curve = mix(mix(s.curve, 16.0, nose), 60.0, ear); s.leaf = 0.7 * ear;
    // Under the jaw there is a neck in the way, and a hood around a face hides the sky too
    s.ao *= 1.0 - head * smoothstep(-0.03, -0.055, m.y) * smoothstep(0.1, -0.7, dot(i.turn[1], n0)) * 0.65;
    s.ao *= 1.0 - 0.6 * head * dress.mouth.w * smoothstep(0.032, 0.058, abs(m.x)) * smoothstep(0.05, 0.0, m.y);
    s.rough -= 0.07 * head * smoothstep(0.03, 0.0, abs(e.x)) * smoothstep(-0.06, 0.0, m.y);       // the forehead, the nose and the chin shine more
    let lip = smoothstep(1.0, 0.75, length(m.xy / vec2f(0.027, 0.0125))) * step(-0.045, m.z);
    if (lip > 0.0) { s.rough = mix(s.rough, 0.36, lip); s.coat = 0.22 * lip; s.coatRough = 0.28; s.curve = mix(s.curve, 24.0, lip); }
    return s;
}
fn rained(s: Surf, w: f32) -> Surf { if (w < 0.01) { return s; } return wet(s, w, 0.0); }
// What is printed on a cloth, 0 to 1, along the body for the lines and along the picture for the flowers
fn printed(i: Point) -> f32 {
    let p = i.lp; let kind = u32(dress.belt.y); let k = dress.belt.z; let along = select(p.y, abs(p.x), abs(p.x) > 0.21); let soft = fwidth(along) + 0.0004;
    if (kind == ${Print.Stripes}u) { let w = mix(0.014, 0.05, k * k); let s = abs(fract(along / w) - 0.5) * w; return 1.0 - smoothstep(-soft, soft, s - w * mix(0.12, 0.25, fract(k * 7.0))); }
    if (kind == ${Print.Checks}u) {
        let w = mix(0.03, 0.07, k); let c = select(vec2f(p.x, p.y), vec2f(p.y, p.x), abs(p.x) > 0.21) / w; let q = abs(fract(c) - 0.5) * w; let e = vec2f(soft); let band = vec2f(1.0) - smoothstep(-e, e, q - w * 0.22); let line = vec2f(1.0) - smoothstep(-e, e, abs(q - w * 0.40) - 0.0009);
        return clamp((band.x + band.y) * 0.38 + (line.x + line.y) * 0.3, 0.0, 1.0);
    }
    // Flowers: one a cell, here and there, turned its own way
    let g = i.uv * mix(16.0, 26.0, k); var much = 0.0; let blur = fwidth(g.x) + 0.02;
    for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) {
        let cell = floor(g) + vec2f(f32(a), f32(b)); let r = hash22(cell + k * 31.0); let d = g - cell - 0.2 - 0.6 * r; let size = 0.30 + 0.22 * fract(r.x * 7.0); let l = length(d) / size; let turn = atan2(d.y, d.x) + r.y * 6.3;
        much = max(much, (1.0 - smoothstep(-blur, blur, (l - 0.55 - 0.42 * abs(cos(turn * 2.5))) * size)) * (1.0 - 0.8 * (1.0 - smoothstep(0.14, 0.24, l))) * (0.75 + 0.25 * r.x));
    } }
    return much;
}
fn clothOf(i: Point, colorIn: vec3f, shine: f32, n0: vec3f, a: Axes, wetness: f32) -> Surf {
    var color = colorIn; let up = select(i.lp.y > dress.belt.x, color.r > color.b * 1.12, dress.print.w < 0.0 && abs(i.lp.y - dress.belt.x) < 0.12); var dye = select(dress.bottom, dress.top, up);
    if (up && dress.belt.y > 0.5) { dye = vec4f(mix(dye.rgb, dress.print.rgb, printed(i)), dye.w); }
    if (dye.w > 0.0 && i.lp.y > 0.11) {
        // The folds and the weave of the picture stay, its color goes. Near the edge of a piece the mean has the black around it
        let mean = max(lum(textureSampleLevel(colorTex, smpR, i.uv, 5.5).rgb), 0.01); color = mix(color, dye.rgb * clamp(lum(color) / mean, 0.25, 1.45), dye.w);
    }
    let q = i.uv * 34.0; let fibers = (vec2f(tnoise(q).r, tnoise(q + 0.53).r) - 0.5) * 0.30 * i.near; let fuzz = tnoise(i.uv * 9.0).r - 0.5;
    var s = surf(color * (1.0 + fuzz * 0.12), clamp(0.88 - shine * 0.55, 0.3, 0.95), normalize(n0 + a.t * fibers.x + a.b * fibers.y));
    // The fuzz of a dark cloth is as dark as it: all of it would turn navy into cream in the sun
    s.cloth = 0.45 * (1.0 - shine) * clamp(0.12 + lum(color) * 5.0, 0.0, 1.0); s.f0 = 0.03; s.porous = 0.8; return rained(s, wetness);
}
// Hair on a head: whatever the cards that carry it look at, light falls on it as on a ball, and it runs down from the crown
struct Lock { n: vec3f, t: vec3f };
fn lockOf(i: Point, n0: vec3f, much: f32) -> Lock {
    let c = dress.eyes.xyz + vec3f(0.0, 0.028, -0.085); let o = i.lp - c; let a = normalize(i.turn * (o * vec3f(1.0, 0.85, 1.0)));
    let crown = i.lp - (c + vec3f(0.0, 0.11, -0.03)); let down = i.turn * normalize(crown + vec3f(0.0, -0.05, 0.0));
    let n = normalize(mix(n0, a, much)); return Lock(n, normalize(down - n * dot(down, n)));
}
// Tight curls, 0 to 1: the ridges of a noise, on the sides of a box around the head
fn curls(i: Point) -> f32 {
    let o = (i.lp - dress.eyes.xyz - vec3f(0.0, 0.028, -0.085)) * 9.0; let a = pow(abs(normalize(o)), vec3f(4.0)); let w = a / (a.x + a.y + a.z);
    let r = tnoise(o.zy).rg * w.x + tnoise(o.xz + 0.31).rg * w.y + tnoise(o.xy + 0.67).rg * w.z; let f = tnoise(o.zy * 2.3 + 0.2).r * w.x + tnoise(o.xz * 2.3 + 0.5).r * w.y + tnoise(o.xy * 2.3 + 0.9).r * w.z;
    return clamp((1.0 - abs(r.x - 0.5) * 5.0) * 0.6 + (1.0 - abs(f - 0.5) * 5.0) * 0.4, 0.0, 1.0);
}
fn hairOf(i: Point, color: vec3f, n0: vec3f, much: f32) -> Surf {
    let k = lockOf(i, n0, much); let side = cross(k.n, k.t); let q = i.uv * vec2f(7.0, 1.1);
    let w = vec3f(tnoise(q + 0.4).r, tnoise(q + 0.71).r, tnoise(q.yx + 0.13).r);
    // The strands are in the picture: a light one is over the others, and each one leans its own way
    let mean = max(lum(textureSampleLevel(colorTex, smpR, i.uv, 4.5).rgb), 0.004); var strand = clamp(lum(color) / mean - 1.0, -0.8, 0.8); let bend = (w.r - 0.5) * 0.5;
    if (dress.hair.w > 0.5) { strand = clamp(strand * 0.5 + curls(i) * 1.7 - 1.15, -0.8, 0.8); }
    // The highlight of the light (material.ts) is the one of a clean fiber: a head of hair, which isn't combed, has a third of it
    var s = surf(color * dress.hair.rgb * (3.0 * (0.85 + 0.25 * strand)), 0.5, normalize(k.n + side * (strand * 0.16 + bend)));
    s.hair = 1.0; s.f0 = 0.02; s.t = normalize(k.t + side * (strand * 0.10 + (w.g - 0.5) * 0.35) + k.n * (strand * 0.16 + (w.b - 0.5) * 0.22));
    // Under the others a strand has less light, and so has what hangs on the neck
    let open = smoothstep(-0.7, 0.4, strand); s.lit = 0.30 * (0.35 + 0.65 * open);
    s.ao = 0.36 * mix(0.45, 1.0, open) * mix(0.5, 1.0, smoothstep(-0.10, 0.06, i.lp.y - dress.eyes.y));
    // Curls lie in every direction: little of the light comes back at once, and more of it is lost between them
    if (dress.hair.w > 0.5) { s.lit *= 0.42; s.ao *= 0.55; }
    return s;
}
// A normal that looks away from the eye mirrors the whole sky on the edge of a mesh: it's turned back
fn facing(n: vec3f, v: vec3f) -> vec3f { return normalize(n + v * max(0.22 - dot(n, v), 0.0)); }
fn glassesOf(i: Point, n: vec3f) -> Surf {
    let k = hash11(men[i.who].v[P_Seed] * 5.1 + 2.0);
    if (i.uv.x > 0.5) { var s = surf(mix(vec3f(0.004), vec3f(0.018, 0.009, 0.004), k) , 0.06, n); s.f0 = 0.06; s.coat = 1.0; s.coatRough = 0.03; return s; }
    if (k > 0.7) { var s = surf(vec3f(0.75, 0.60, 0.36), 0.28, n); s.metal = 1.0; return s; }
    return surf(select(vec3f(0.010), vec3f(0.10, 0.035, 0.012), k > 0.45), 0.25, n);
}
fn eyeOf(i: Point, n: vec3f, v: vec3f) -> Surf {
    let c = vec3f(select(-1.0, 1.0, i.lp.x > dress.eyes.x) * dress.eyes.w + dress.eyes.x, dress.eyes.yz); let o = i.lp - c; let k = men[i.who].v[P_Seed];
    let r = length(o.xy); let R = 0.0061; let ring = r / R; let a = atan2(o.y, o.x);
    let h = hash11(k * 3.3 + 0.9); var iris = mix(vec3f(0.10, 0.048, 0.018), vec3f(0.035, 0.018, 0.010), h); if (h > 0.72) { iris = mix(vec3f(0.10, 0.15, 0.17), vec3f(0.09, 0.12, 0.05), fract(h * 9.0)); }
    let rays = 0.55 + 0.9 * tnoise(vec2f(a * 0.9549, ring * 0.22)).r + 0.35 * smoothstep(0.75, 0.42, ring);
    var color = vec3f(0.60, 0.545, 0.51); let vein = tnoise(o.xy * 60.0); color *= mix(vec3f(1.0), vec3f(1.0, 0.72, 0.66), smoothstep(0.9, 2.1, ring) * (0.45 + 0.8 * abs(vein.r - 0.5)));
    color = mix(color, iris * rays * 1.05, smoothstep(1.06, 0.92, ring)); color *= 1.0 - 0.75 * smoothstep(0.16, 0.0, abs(ring - 0.98)) * step(ring, 1.1);
    color = mix(color, vec3f(0.003), smoothstep(0.40, 0.34, ring));
    var s = surf(color, 0.35, n); s.coat = 1.0; s.coatRough = 0.05; s.f0 = 0.02;
    // The cornea bulges over the iris: it's what catches the sun
    s.cn = normalize(n + i.turn * vec3f(o.xy * smoothstep(1.25, 0.9, ring) * 95.0, 0.0));
    // The lids and the lashes leave it in the shade, from above and in the corners
    s.ao = clamp(1.0 - smoothstep(0.0015, 0.0066, o.y) * 0.7 - smoothstep(0.008, 0.014, abs(o.x)) * 0.5, 0.15, 1.0); s.lit = mix(0.2, 1.0, s.ao); return s;
}
`;

const PICTURES = `
    let color = textureSample(colorTex, smpR, i.uv).rgb; let bump = textureSample(bumpTex, smpR, i.uv).xyz; let axes = axesOf(n, i.wp, i.uv);
    let e = (bump.xy * 2.0 - 1.0) * vec2f(1.0, BUMP_Y); let nn = normalize(n * sqrt(max(1.0 - dot(e, e), 0.04)) + axes.t * e.x + axes.b * e.y);
    let isSkin = smoothstep(0.46, 0.54, bump.z); let shine = select(bump.z * 2.2, (bump.z - 0.549) * 2.2, isSkin > 0.5);`;

/* How the fragment of each material makes its surface */
export function surfaceOf(material: Material): string {
    switch (material) {
        case Material.Eye: return "let s = eyeOf(i, n, v);";
        case Material.Glasses: return "let s = glassesOf(i, n);";
        case Material.Hair: return `
    let there = textureSample(bumpTex, smpR, i.uv).r * smoothstep(0.02, 0.22, abs(dot(normalize(cross(dpdx(i.wp), dpdy(i.wp))), v)));
    if (there < 0.10 + 0.74 * ign(i.px)) { discard; }
    let s = hairOf(i, textureSample(colorTex, smpR, i.uv).rgb, n, 0.85);`;
        case Material.Skin: return PICTURES + `
    // On the head, what isn't skin is what it wears (the pictures say it: bake-textures.py), hair, or on the face the
    // brows, the lips and the beard. On its edge the hair is thin: what is as light as a skin is one
    let m = i.lp - dress.mouth.xyz; let high = i.lp.y - dress.eyes.y; let face = step(length((m.xy - vec2f(0.0, 0.035)) / vec2f(0.052, 0.085)), 1.0) * step(-0.05, m.z);
    let beard = dress.belt.w > 0.5 && high < select(0.022, mix(-0.045, 0.022, smoothstep(-0.075, -0.045, m.z)), dress.hair.r > 1.0) && (m.z > -0.105 || m.y < 0.015);
    var s: Surf;
    if (bump.z < 0.26) { s = clothOf(i, color, bump.z * 5.0, nn, axes, wetness); }
    else if (max(isSkin, face) > 0.5 || beard || m.y < -0.09 || lum(color) > 0.12) {
        // A beard has the color of the hair, less its hue: there is skin under it
        let own = mix(vec3f(1.0), min(mix(vec3f(lum(dress.hair.rgb)), dress.hair.rgb, 0.4), vec3f(1.0)), (1.0 - smoothstep(0.05, 0.17, lum(color))) * step(isSkin, 0.5) * step(-0.09, m.y) * (1.0 - face));
        s = skinOf(i, dress.headTone.rgb, unshaded(color * own, abs(dress.print.w), isSkin * 0.75 * smoothstep(-0.10, -0.16, m.y)), select(0.2, shine, isSkin > 0.5), nn, axes); if (isSkin < 0.5 && lum(color) < 0.05) { s.rough = 0.66; }
    } else { s = hairOf(i, color, nn, 0.6); }
    s.n = facing(s.n, v);`;
        default: return PICTURES + `
    // Past the wrists there are hands, whatever the shadows between the fingers look like
    let hand = abs(i.lp.x) > select(0.555, 0.618, dress.belt.w > 0.5) && i.lp.y > 0.8;
    // The trunk of a man is dressed in every look: what passes for skin there is a shirt of that color in its picture
    let dressed = dress.belt.w > 0.5 && abs(i.lp.x) < 0.20;
    var s: Surf; if ((isSkin > 0.5 && !dressed) || hand) { s = skinOf(i, dress.bodyTone.rgb, unshaded(color, dress.bodyTone.w, 0.75 * isSkin * smoothstep(-0.38, -0.24, i.lp.y - dress.mouth.y) * smoothstep(0.16, 0.10, abs(i.lp.x))), select(0.25, shine, isSkin > 0.5), nn, axes); } else { s = clothOf(i, color, shine, nn, axes, wetness); }
    s.n = facing(s.n, v);`;
    }
}
