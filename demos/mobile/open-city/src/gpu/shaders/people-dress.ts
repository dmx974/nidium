/*
 * What is known of somebody for its own look (meshes/people/wardrobe.ts), and the shape it gives to the body and to the
 * face it shares with others: the whole mesh follows, the hair and the glasses with the skin.
 */
export const WGSL_DRESS = `
struct Dress { eyes: vec4f, mouth: vec4f, belt: vec4f, top: vec4f, bottom: vec4f, print: vec4f, headTone: vec4f, bodyTone: vec4f, hair: vec4f, face: vec4f, shape: vec4f };
@group(1) @binding(3) var<storage, read> dresses: array<Dress>;
fn bell(x: f32, w: f32) -> f32 { let k = x / w; return exp(-k * k); }
fn shaped(p: vec3f, who: u32) -> vec3f {
    let belt = dresses[who].belt.x; let shape = dresses[who].shape; var o = p; let h = p.y - belt;
    if (h > 0.40) {
        let face = dresses[who].face; let m = p - dresses[who].mouth.xyz; let front = smoothstep(-0.12, -0.03, m.z); let side = sign(p.x);
        if (m.y > -0.13) {
            o.x += p.x * 0.09 * face.x * smoothstep(0.05, -0.02, m.y) * smoothstep(-0.13, -0.06, m.y);
            o.y -= 0.006 * face.y * smoothstep(0.0, -0.045, m.y) * smoothstep(-0.12, -0.07, m.y) * front;
            // The nose, then its wings; the cheeks
            o.z += 0.0035 * face.z * bell(m.x, 0.014) * bell(m.y - 0.038, 0.016) * front; o.x += p.x * 0.20 * face.w * bell(m.x, 0.022) * bell(m.y - 0.028, 0.013) * front;
            o += vec3f(side * 0.7, 0.0, 0.7) * (0.005 * shape.z * bell(abs(m.x) - 0.046, 0.022) * bell(m.y - 0.022, 0.034) * front);
        }
        return o;
    }
    if (shape.x == 0.0 || abs(p.x) > 0.26) { return o; }
    // The trunk around its axis, each leg around its own, and the belly
    let trunk = smoothstep(-0.16, 0.0, h) * smoothstep(0.40, 0.22, h) * smoothstep(0.26, 0.19, abs(p.x)); let leg = smoothstep(0.0, -0.16, h) * smoothstep(-0.75, -0.25, h);
    o.x += (p.x * 0.10 * trunk + (p.x - sign(p.x) * 0.095) * 0.12 * leg) * shape.x; o.z += (p.z * 0.14 * trunk + p.z * 0.12 * leg) * shape.x;
    o.z += 0.055 * shape.y * bell(h - 0.09, 0.12) * bell(p.x, 0.13) * smoothstep(0.0, 0.08, p.z); return o;
}
`;
