/*
 * The cars: the skin and the parts the mesher made (src/gpu/shaders/vehicles), drawn for the eye, for the shadows, and
 * the glass over them.
 */
import { WGSL_FRAME } from "./frame.ts";
import { WGSL_LIGHT } from "./light.ts";
import { WGSL_BODY, WGSL_CAR_DATA } from "./vehicles/body.ts";
import { WGSL_PAINT } from "./vehicles/paint.ts";
import { Stuff } from "./vehicles/parts.ts";
import { WGSL_SHAPE } from "./vehicles/shape.ts";

/* An instance: the car, how much of it is drawn while a level of detail replaces another (7 bits), and which of the two it is */
const WGSL_FADE = `
fn carOf(id: u32) -> u32 { return id & 0xffffu; }
fn faded(id: u32, px: vec2f) -> bool { let k = f32((id >> 16u) & 127u) / 127.0; let t = ign(px); return select(t >= k, t < 1.0 - k, (id >> 31u) == 1u); }
// The helicopter: its hull is cut where its glass begins, and the other way. The boat: its windshield ends at its rim
fn offCraft(what: u32, p: vec3f, s: Shape) -> bool {
    if (s.more.w > 1.5 && s.more.w < 2.5) { return what == ${Stuff.Glass}u && boatPane(p).x > 0.0; }
    if (s.more.w < 2.5 || (what != ${Stuff.Hull}u && what != ${Stuff.Lining}u && what != ${Stuff.Glass}u)) { return false; }
    return (heliGlass(p) < 0.0) != (what == ${Stuff.Glass}u);
}
`;

const VS = `
@vertex fn vs(v: CIn) -> COut {
    let id = carOf(v.id); let c = cars[id]; let what = whatOf(v, c); let s = shapes[what.w]; let ln = octDecode(v.n); let p = placeOf(v);
    let m = moved(p, ln, what.x, c, s, c.q.w); let w = rotY(m.p, c.p.w) + c.p.xyz;
    var o: COut; o.wp = w; o.pos = fr.viewProj * vec4f(w, 1.0); o.cur = fr.viewProjU * vec4f(w, 1.0); o.prev = fr.prevViewProj * vec4f(rotY(m.p, c.pp.w) + c.pp.xyz, 1.0);
    o.n = rotY(m.n, c.p.w); o.lp = p; o.ln = ln; o.ao = f32(what.z) / 31.0; o.id = v.id; o.what = what; return o;
}`;

export const WGSL_CARS_DEPTH = WGSL_FRAME + WGSL_SHAPE + WGSL_CAR_DATA + WGSL_BODY + WGSL_FADE + `
struct DOut { @builtin(position) pos: vec4f, @location(0) lp: vec3f, @location(1) @interpolate(flat) what: vec4u };
@vertex fn vs(v: CIn) -> DOut {
    let c = cars[carOf(v.id)]; let what = whatOf(v, c); let p = placeOf(v); let m = moved(p, vec3f(0.0, 1.0, 0.0), what.x, c, shapes[what.w], c.q.w);
    return DOut(fr.viewProj * vec4f(rotY(m.p, c.p.w) + c.p.xyz, 1.0), p, what);
}
// The sun comes in by the windows of the near ones
@fragment fn fsNear(i: DOut) { if (i.what.y == ${Stuff.Skin}u && min(glassCut(i.lp, shapes[i.what.w]), cockpit(i.lp, shapes[i.what.w])) < 0.0) { discard; } if (offCraft(i.what.y, i.lp, shapes[i.what.w])) { discard; } }`;

export const WGSL_CARS = WGSL_LIGHT + WGSL_SHAPE + WGSL_CAR_DATA + WGSL_BODY + WGSL_FADE + WGSL_PAINT + VS + `
@fragment fn fs(i: COut, @builtin(front_facing) front: bool) -> GOut {
    let c = cars[carOf(i.id)]; let s = shapes[i.what.w]; let what = i.what.y & 127u; let coarse = i.what.y > 127u;
    if (faded(i.id, i.pos.xy)) { discard; }
    if (offCraft(what, i.lp, s)) { discard; }
    var r: Surf; var hole = 4u; var found = Found(i, what, 0.0);
    if (what == ${Stuff.Skin}u) {
        if (coarse) { if (archCut(i.lp, s) < 0.0) { discard; } } else if (cutSkin(i.lp, i.what.x, s)) { discard; }
        r = paint(i, c, s, coarse, front, &hole);
        if (hole < 3u) { found = behind(i, c, s, hole); } else if (hole == 3u) { found.what = ${Stuff.Plate}u; }
    }
    if (what != ${Stuff.Skin}u || hole < 4u) { r = part(found.at, c, s, found.what); }
    if (hole < 3u) { r = glazed(r, found.what, found.deep, c, normalize(i.n), hole); }
    if (what != ${Stuff.Skin}u && !front) { r.n = -r.n; }
    let rain = fr.env.y; let out = front && (what == ${Stuff.Skin}u || what == ${Stuff.Painted}u || what == ${Stuff.Hull}u);
    if (rain > 0.05 && out && r.coat > 0.0) { let n = drops(i.lp, i.ln, rain); r.n = normalize(r.n + rotY(n - i.ln, c.p.w)); r.rough = mix(r.rough, 0.25, rain * 0.5); r.albedo *= 1.0 - 0.15 * rain; }
    return gout(r, i.wp, i.pos.xy, i.cur, i.prev);
}
// The glass: what it mirrors over what is behind it, which it darkens
@fragment fn fsGlass(i: COut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let c = cars[carOf(i.id)]; let s = shapes[i.what.w]; let p = i.lp;
    if (faded(i.id, i.pos.xy)) { discard; }
    let craft = s.more.w > 0.5; let d = select(glassCut(p, s), -1.0, craft); if (d > 0.004 || offCraft(i.what.y & 127u, p, s)) { discard; }
    let a0 = frontDoor(p, s); let b0 = rearDoor(p, s); if (!craft && select(select(min(a0, b0) < 0.0, b0 > 0.0, i.what.x == 2u), a0 > 0.0, i.what.x == 1u)) { discard; }
    var n = normalize(i.n); if (!front) { n = -n; }
    let hit = max(max(c.e.x * step(0.0, p.z), c.e.y * step(p.z, 0.0)), max(c.e.z * step(0.0, p.x), c.e.w * step(p.x, 0.0)));
    if (hit > 0.80 && abs(i.ln.x) > 0.6) { discard; }
    let v = normalize(fr.cam.xyz - i.wp); let px = max(length(fr.detail.w * fwidth(p)), 1e-5);
    var alpha = select(0.18, 0.34, p.z < s.more.x && s.more.x > -5.0); var body = vec3f(0.004, 0.006, 0.006);
    if (fr.env.y > 0.05 && front) { n = normalize(n + rotY(drops(p, i.ln, fr.env.y) - i.ln, c.p.w)); }
    // The black band around it, with its dots; what the wipers don't reach
    let front2 = step(abs(i.ln.x), 0.6); let size = 0.46 * ramp(-0.062, -0.026, d); let ink = ramp(size + 0.5 * px / 0.0042, size - 0.5 * px / 0.0042, length(fract(p.xy / 0.0042) - 0.5));
    let band = front2 * (ramp(-0.030, -0.022, d) + mix(ink * step(0.02, size), 3.1416 * size * size, ramp(0.0010, 0.0024, px))); alpha = mix(alpha, 1.0, clamp(band, 0.0, 1.0));
    let dust = c.f.w * 0.10 * tnoise(p.xy * 0.7 + p.zz).r; body += dust * vec3f(0.5, 0.45, 0.38) * irradiance(n); alpha = max(alpha, dust);
    if (hit > 0.10) {
        let q = select(p.xy, p.zy, abs(i.ln.x) > 0.5) * 9.0; let k = floor(q); var a = 9.0; var b = 9.0;
        for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let o = vec2f(f32(x), f32(y)); let t = length(o + hash22(k + o) - fract(q)); if (t < a) { b = a; a = t; } else { b = min(b, t); } } }
        let crack = (1.0 - ramp(0.02, 0.05 + px * 9.0, b - a)) * ramp(0.1, 0.4, hit); body += crack * 0.35 * irradiance(n); alpha = max(alpha, crack * 0.8); n = normalize(n + (hash22(k).xyx - 0.5) * 0.10 * hit);
    }
    let nov = max(dot(n, v), 0.0); let f = 0.04 + 0.96 * pow(1.0 - nov, 5.0); let r = reflect(-v, n); let h = normalize(v + fr.key.xyz); let nol = max(dot(n, fr.key.xyz), 0.0);
    var col = mirrored(r, 0.02, 0.0) * f * select(0.5, 1.0, front) + body * alpha;
    if (nol > 0.0 && light.key.w > 0.0) { col += light.key.rgb * nol * f * min(ggx(max(dot(n, h), 0.0), max(nov, 0.02), nol, 0.10), 60.0) * sunShadow(i.wp + n * 0.05, n, i.pos.xy); }
    let a = clamp(alpha + f * (1.0 - alpha), 0.0, 1.0);
    return vec4f(min(col, vec3f(300.0)), a);
}`;
