/*
 * What a surface does with light, for every shader of the scene. A shader fills a Surf (surf() gives everything its
 * default) and ends with gout(). Energy is conserved: what a layer of varnish mirrors doesn't reach the paint, and the
 * light that bounces several times in a rough metal isn't lost.
 */

export const WGSL_MATERIAL = `
struct Surf {
    albedo: vec3f, rough: f32,
    n: vec3f, metal: f32,
    emit: vec3f, ao: f32,       // ao: of the sky and of what is around
    cn: vec3f, coatRough: f32,  // the normal of the varnish (none: n)
    t: vec3f, coat: f32,        // the direction of the hair; how much varnish there is
    f0: f32, leaf: f32,         // leaf: light goes through (leaves, ears, awnings)
    ssr: f32,                   // mirrors what is in the picture (puddles, water)
    lit: f32,                   // 0: the sun doesn't get there, whatever its shadow says; the lamps neither for hair
    sky: f32,                   // 1: mirrors the sky of its own place, not what is around the player
    skin: f32, curve: f32,      // light spreads under it; how bent it is (1 / m)
    hair: f32, cloth: f32,      // fibers; fuzz that catches the light at grazing angles
    porous: f32                 // how much darker water makes it
};
fn surf(albedo: vec3f, rough: f32, n: vec3f) -> Surf {
    return Surf(albedo, rough, n, 0.0, vec3f(0.0), 1.0, vec3f(0.0), 0.08, vec3f(0.0, 1.0, 0.0), 0.0, 0.04, 0.0, 0.0, 1.0, 0.0, 0.0, 12.0, 0.0, 0.0, 0.5);
}
// Rain on a surface: amount, a film of water; puddle, the ground is under it
fn wet(sIn: Surf, amount: f32, puddle: f32) -> Surf {
    var s = sIn; let w = clamp(amount, 0.0, 1.0); let q = clamp(puddle, 0.0, 1.0); let film = max(w, q);
    let dark = film * s.porous * (1.0 - s.metal);
    // Water in the pores: light bounces more inside before it leaves, colors get deeper
    s.albedo = mix(s.albedo, s.albedo * s.albedo * 0.55 + s.albedo * 0.24, dark);
    s.rough = mix(s.rough, mix(max(s.rough * 0.45, 0.16), 0.24, s.porous * 0.5), w * 0.85); s.rough = mix(s.rough, 0.035, q);
    s.f0 = mix(s.f0, 0.022, q); s.n = normalize(mix(s.n, vec3f(0.0, 1.0, 0.0), q * 0.97));
    s.ssr = max(s.ssr, max(q, w * 0.35 * smoothstep(0.45, 0.2, s.rough) * smoothstep(0.5, 0.9, s.n.y))); return s;
}

fn ggx(noh: f32, nov: f32, nol: f32, rough: f32) -> f32 {       // D * V
    let a = max(rough * rough, 0.002); let a2 = a * a;
    let d = noh * noh * (a2 - 1.0) + 1.0;
    let g = 0.5 / mix(2.0 * nol * nov, nol + nov, a);
    return min(a2 / (3.14159265 * d * d) * g, 400.0);
}
fn schlick(f0: vec3f, voh: f32) -> vec3f { let k = 1.0 - voh; let k2 = k * k; return f0 + (1.0 - f0) * (k2 * k2 * k); }
// How much of the light around a surface sends back: x times f0 plus y (B. Karis' fit)
fn envAB(rough: f32, nov: f32) -> vec2f {
    let r = rough * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
    let a = min(r.x * r.x, exp2(-9.28 * nov)) * r.x + r.y;
    return vec2f(-1.04, 1.04) * a + r.zw;
}
fn envBRDF(f0: vec3f, rough: f32, nov: f32) -> vec3f { let k = envAB(rough, nov); return f0 * k.x + k.y; }

// What doesn't change from one light to the next
struct Prep { v: vec3f, nov: f32, f0: vec3f, more: vec3f, diff: vec3f, cn: vec3f, cnov: f32, base: f32, ab: vec2f };
fn prepare(s: Surf, v: vec3f) -> Prep {
    var k: Prep; k.v = v; k.nov = max(dot(s.n, v), 0.02); k.f0 = mix(vec3f(s.f0), s.albedo, s.metal); k.diff = s.albedo * (1.0 - s.metal);
    k.ab = envAB(s.rough, k.nov);
    k.more = 1.0 + k.f0 * (1.0 / max(k.ab.x + k.ab.y, 0.1) - 1.0);              // several bounces (E. Turquin)
    k.cn = select(s.n, s.cn, dot(s.cn, s.cn) > 0.5); k.cnov = max(dot(k.cn, v), 0.02);
    k.base = 1.0 - s.coat * (0.04 + 0.96 * pow(1.0 - k.cnov, 5.0));
    return k;
}
fn strand(t: vec3f, h: vec3f, shift: f32, n: vec3f, power: f32) -> f32 {
    let q = dot(normalize(t + n * shift), h); return pow(max(1.0 - q * q, 0.0), power * 0.5) * smoothstep(-1.0, 0.0, q);
}
// The light a surface sends to the eye, for a light of 1 from a direction: what passes a shadow apart, light spreads in skin
fn lightOn(s: Surf, k: Prep, l: vec3f, vis: f32) -> vec3f {
    let raw = dot(s.n, l); let nol = max(raw, 0.0); let h = normalize(l + k.v); let voh = max(dot(k.v, h), 0.0); let noh = max(dot(s.n, h), 0.0);
    var c = vec3f(0.0);
    if (s.hair > 0.5) {
        // Two lobes along the fibers: one off their surface, one tinted that went through
        let lit = sqrt(max(1.0 - sq(dot(s.t, l)), 0.0)) * (0.35 + 0.65 * smoothstep(-0.35, 0.6, raw));
        let a = strand(s.t, h, -0.09, s.n, 90.0) * 0.35; let b = strand(s.t, h, 0.13, s.n, 22.0) * 0.55;
        let through = pow(max(dot(-k.v, l), 0.0), 6.0) * 0.6;
        return vis * lit * (k.diff * (0.24 + through) + vec3f(0.045) * a * 6.0 + sqrt(k.diff) * b * 0.35);
    }
    if (nol > 0.0) {
        let f = schlick(k.f0, voh);
        // What the surface mirrored on the way in and on the way out isn't there to be diffused
        let i5 = pow(1.0 - nol, 5.0); let o5 = pow(1.0 - k.nov, 5.0);
        if (s.skin <= 0.0) { c += k.diff * (0.3183 * 1.05 * (1.0 - i5) * (1.0 - o5) * (1.0 - s.f0) * nol); }
        var g = ggx(noh, k.nov, nol, s.rough);
        if (s.skin > 0.0) { g = mix(g, ggx(noh, k.nov, nol, s.rough * 0.55), 0.3 * s.skin); }
        c += f * k.more * (g * nol);
        if (s.cloth > 0.0) {
            let sin2 = max(1.0 - noh * noh, 0.0078); let d = (2.0 + 3.3) * pow(sin2, 1.65) * 0.1592;
            c = c * (1.0 - 0.25 * s.cloth) + mix(vec3f(0.06), s.albedo, 0.6) * (s.cloth * d * nol / (4.0 * (nol + k.nov - nol * k.nov)));
        }
        c *= vis;
    }
    if (s.skin > 0.0) {
        // The red goes the furthest under the skin: it's what is left where the light ends
        let w = clamp(vec3f(0.0032, 0.0011, 0.0006) * s.curve * 9.0, vec3f(0.0), vec3f(0.6)) * s.skin;
        let d = max((vec3f(raw) + w) / (1.0 + w), vec3f(0.0));
        c += k.diff * 0.3183 * (d * sqrt(d) * (1.0 + 0.5 * w) * 0.5 + d * 0.5) * mix(vec3f(vis), sqrt(vec3f(vis)), vec3f(0.55, 0.12, 0.05));
    }
    if (s.leaf > 0.0) {
        let t = max(-raw, 0.0) * 0.6 + pow(max(dot(-k.v, l), 0.0), 4.0) * 0.5;
        c += k.diff * select(vec3f(1.25, 1.1, 0.45), vec3f(1.3, 0.35, 0.2), s.skin > 0.0) * (t * s.leaf * 0.3183 * vis);
    }
    if (s.coat > 0.0) {
        let cl = max(dot(k.cn, l), 0.0); let fc = s.coat * (0.04 + 0.96 * pow(1.0 - voh, 5.0));
        c = c * k.base * (1.0 - s.coat * (0.04 + 0.96 * pow(1.0 - cl, 5.0)))
            + fc * ggx(max(dot(k.cn, h), 0.0), k.cnov, max(cl, 1e-3), s.coatRough) * cl * vis;
    }
    return c;
}

// The lamps and the spots that light a place, one after the other: var g = lightsAt(p); while (nextLight(&g)) { g.l, g.e }
struct Lights { p: vec3f, cell: i32, k: i32, l: vec3f, e: vec3f };           // l: to the light; e: what gets there, without the cosine
fn lightsAt(p: vec3f) -> Lights {
    return Lights(p, select(-1, lampCell(p.xz), fr.more.z > 0.0), 0, vec3f(0.0, 1.0, 0.0), vec3f(0.0));
}
// While there is light in the sky a lamp adds hardly anything to it
fn lampsNow() -> f32 { return mix(0.07, 1.0, fr.env.x); }
fn nextLight(g: ptr<function, Lights>) -> bool {
    if ((*g).cell >= 0) {
        while ((*g).k < LAMPS_PER_CELL) {
            let id = lampGrid[(*g).cell + (*g).k]; (*g).k++;
            if (id == 0u) { break; }
            let a = lamps[(id - 1u) * 2u]; let d = a.xyz - (*g).p; let r2 = dot(d, d);
            if (r2 > a.w * a.w) { continue; }
            let b = lamps[(id - 1u) * 2u + 1u]; let l = d * inverseSqrt(r2); let w = sq(1.0 - sq(r2 / (a.w * a.w)));
            // A lamp lights what is under it; a neon sign is meters wide, so it has no hot spot next to it, and is much weaker
            let given = select(0.4 / (r2 + 7.0), smoothstep(0.15, 0.75, l.y) / (r2 + 1.0), b.w < 0.5);
            (*g).l = l; (*g).e = b.rgb * (w * given * fr.more.z * lampsNow());
            return true;
        }
        (*g).cell = -1; (*g).k = 0;
    }
    while ((*g).k < i32(spots.count.x)) {
        let q = spots.list[(*g).k]; (*g).k++;
        let d = q.pos.xyz - (*g).p; let r2 = dot(d, d);
        if (r2 > q.pos.w * q.pos.w) { continue; }
        let l = d * inverseSqrt(r2); let w = sq(1.0 - r2 / (q.pos.w * q.pos.w));
        let cone = select(smoothstep(q.dir.w, q.dir.w + 0.12, dot(-l, q.dir.xyz)), 1.0, q.dir.w < -0.5);
        if (cone <= 0.0) { continue; }
        (*g).l = l; (*g).e = q.col.rgb * (w * cone / (r2 + 2.0) * mix(0.3, 1.0, fr.env.x));
        return true;
    }
    return false;
}
fn lampLight(p: vec3f, n: vec3f, v: vec3f, s: Surf, diff: vec3f, f0: vec3f) -> vec3f {
    var c = vec3f(0.0); var g = lightsAt(p); let nov = max(dot(n, v), 0.05); let rough = max(s.rough, 0.12);
    while (nextLight(&g)) {
        let nol = max(dot(n, g.l), 0.0); let h = normalize(g.l + v);
        c += g.e * nol * (diff * 0.3183 + f0 * ggx(max(dot(n, h), 0.0), nov, nol, rough));
    }
    return c;
}

// What leaves a surface to the eye. amb and key: the parts of it (0 to 1) that come from all around and from the sun: what
// the occlusion and the shadows found in the picture take away
struct Lit { c: vec3f, amb: f32, key: f32 };
fn shade(s: Surf, p: vec3f, v: vec3f, px: vec2f) -> Lit {
    let k = prepare(s, v); let l = fr.key.xyz; let raw = dot(s.n, l); var direct = vec3f(0.0);
    if ((raw > 0.0 || s.leaf + s.hair > 0.0 || s.skin * raw > -0.4 * s.skin) && light.key.w > 0.0) {
        let sh = sunShadow(p, s.n, px) * s.lit;
        if (sh > 0.0) { direct = light.key.rgb * lightOn(s, k, l, sh); }
    }
    var near = vec3f(0.0); var q = s; q.rough = max(s.rough, 0.12); var g = lightsAt(p);
    // The strands hide each other from a lamp too; elsewhere lit is about the sun alone (the walls it doesn't reach)
    let reached = select(1.0, s.lit, s.hair > 0.5);
    while (nextLight(&g)) { near += g.e * lightOn(q, k, g.l, reached); }
    // From everywhere: what the sky and the walls send, then what is mirrored
    let r = reflect(-v, s.n); let f = k.f0 * k.ab.x + k.ab.y;
    var amb = ambient(p, s.n) * s.ao;
    if (s.skin > 0.0) { amb *= mix(vec3f(1.0), vec3f(1.0, 0.94, 0.9) + vec3f(0.12, 0.0, 0.0) * (1.0 - s.ao), s.skin); }
    if (s.leaf > 0.0) { amb = mix(amb, ambient(p, -s.n) * vec3f(1.1, 1.05, 0.6), 0.35 * s.leaf); }
    amb *= k.diff * (1.0 - f * (1.0 - s.metal));
    if (s.cloth > 0.0) { amb *= 1.0 + s.cloth * 0.5 * pow(1.0 - k.nov, 3.0); }
    let hidden = clamp(pow(k.nov + s.ao, exp2(-16.0 * s.rough - 1.0)) - 1.0 + s.ao, 0.0, 1.0);       // S. Lagarde
    var spec = mirrored(r, s.rough, s.sky) * f * k.more * hidden * select(1.0, 0.25, s.hair > 0.5);
    if (s.coat > 0.0) { amb *= k.base; spec = spec * k.base + mirrored(reflect(-v, k.cn), s.coatRough * 0.6, s.sky) * (1.0 - k.base) * mix(s.ao, 1.0, 0.4); }
    let all = direct + near + amb + spec + s.emit; let whole = max(lum(all), 1e-4);
    return Lit(all, clamp((lum(amb) + lum(spec) * 0.4) / whole, 0.0, 1.0), clamp(lum(direct) / whole, 0.0, 1.0));
}
`;
