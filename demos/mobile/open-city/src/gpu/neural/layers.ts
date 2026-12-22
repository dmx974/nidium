/*
 * The network of tools/neural/network.py, as compute shaders: one per layer. What a layer makes is a buffer, pixel after
 * pixel, four channels in each vector. The numbers have 16 bits where the GPU has them, 32 otherwise.
 */
import { WGSL_FRAME } from "../shaders/frame.ts";

export type Size = "small" | "large";
export const CHANNELS: Record<Size, readonly [number, number, number]> = { small: [16, 32, 64], large: [16, 32, 48] };
/* What the network is told of the 4 pixels, of itself and of the frame; what it tells: for each of the 4 pixels, then for itself */
const TOLD = 56, TELLS = 36;
export const TELLS_VECTORS = TELLS / 4;

/*
 * taps: 1 or 9. The numbers of a layer: a matrix for 4 channels to 4, then what is added. One that is split looks around
 * in each channel alone, with a number for each, and then mixes the channels: a quarter of the work, for a phone.
 */
export interface Layer { readonly name: string; readonly inputs: number; readonly outputs: number; readonly taps: 1 | 9; readonly split: boolean }

/* In the order of the file of the weights */
export function layersOf(size: Size): Layer[] {
    const [a, b, c] = CHANNELS[size], layer = (name: string, inputs: number, outputs: number, taps: 1 | 9): Layer => ({ name, inputs, outputs, taps, split: taps == 9 && size == "small" });
    return [
        layer("enter", TOLD, a, 1), layer("a0", a, a, 9), layer("down1", a, b, 9), layer("a1", b, b, 9), layer("down2", b, c, 9), layer("a2", c, c, 9),
        layer("b2", c, c, 9), layer("up1", c, b, 1), layer("b1", b, b, 9), layer("up0", b, a, 1), layer("b0", a, a, 9), layer("leave", a, TELLS, 1)
    ];
}

/* How many numbers a layer has: what is added is kept by whole matrices too */
export function numbersOf(layer: Layer): number {
    const { inputs, outputs, taps, split } = layer;
    return (split ? alone(layer) + inputs * outputs : inputs * outputs * taps) + Math.ceil(outputs / 16) * 16;
}
function alone({ inputs }: Layer): number {
    return Math.ceil(inputs * 9 / 16) * 16;
}

/* A shader has the numbers of its layers alone. Memory that is known to stay as it is reads faster, but has a limit */
const MOST_UNIFORM = 65536;
export function isUniform(numbers: number, half: boolean): boolean {
    return numbers * (half ? 2 : 4) <= MOST_UNIFORM;
}
function weights(group: 0 | 1, half: boolean, ...layers: readonly Layer[]): string {
    const numbers = layers.reduce((sum, layer) => sum + numbersOf(layer), 0);
    return `@group(${group}) @binding(0) var<${isUniform(numbers, half) ? "uniform" : "storage, read"}> W: array<M, ${numbers / 16}>;`;
}

function types(half: boolean): string {
    return half ? "enable f16;\nalias F = f16; alias V = vec4<f16>; alias M = mat4x4<f16>;\n" : "alias F = f32; alias V = vec4f; alias M = mat4x4f;\n";
}

/*
 * out[k] of a layer whose input vectors are what read(k) gives; the pixel around which it looks is q, its size s. Nothing
 * is a loop: each number is then read at a place the compiler knows, without a check.
 */
function sums(layer: Layer, at: number, read: (vector: number, tap: string) => string): string {
    const { inputs, outputs, taps } = layer;
    if (layer.split) {
        const vectors = Array.from({ length: inputs / 4 }, (_, i) => i), number = (k: number): string => `W[${at + (k >> 2)}][${k & 3}]`;
        const each = Array.from({ length: 9 }, (_, tap) => `{ let n = q + vec2i(${tap % 3 - 1}, ${Math.floor(tap / 3) - 1}); if (all(n >= vec2i(0)) && all(n < s)) {
        let k = u32(n.y * s.x + n.x) * ${vectors.length}u; ${vectors.map((i) => `d${i} += ${number(tap * vectors.length + i)} * ${read(i, "k")};`).join(" ")} } }`);
        return [...vectors.map((i) => `var d${i} = V(0.0);`), ...each, sums({ ...layer, taps: 1, split: false }, at + alone(layer) / 16, (i) => `d${i}`)].join("\n    ");
    }
    const from = inputs / 4, to = outputs / 4, added = at + inputs * outputs * taps / 16, lines: string[] = [];
    for (let o = 0; o < to; o++) lines.push(`var o${o} = W[${added + (o >> 2)}][${o & 3}];`);
    const add = (tap: string, skipped: number): string => {
        const inner: string[] = [];
        for (let i = 0; i < from; i++) {
            inner.push(`{ let x = ${read(i, tap)};`);
            for (let o = 0; o < to; o++) inner.push(`o${o} += W[${at + skipped + i * to + o}u] * x;`);
            inner.push("}");
        }
        return inner.join(" ");
    };
    if (taps == 1) lines.push(add("", 0));
    else for (let tap = 0; tap < 9; tap++) lines.push(`{ let n = q + vec2i(${tap % 3 - 1}, ${Math.floor(tap / 3) - 1}); if (all(n >= vec2i(0)) && all(n < s)) {
        let k = u32(n.y * s.x + n.x) * ${from}u; ${add("k", tap * from * to)} } }`);
    return lines.join("\n    ");
}

const HEAD = `
@group(0) @binding(1) var<storage, read> A: array<V>;
@group(0) @binding(2) var<storage, read_write> O: array<V>;
@group(0) @binding(3) var<uniform> u: vec4i;                // size of the first level
`;

/* A layer that looks around; level: of its input, stride: 2 when what it makes is half as wide */
export function wgslAround(layer: Layer, level: number, stride: 1 | 2, half: boolean, then?: Layer): string {
    const to = layer.outputs / 4, relu = Array.from({ length: to }, (_, k) => `let y${k} = max(o${k}, V(0.0));`).join(" ");
    let end: string;
    if (then) {
        const made = then.outputs / 4;
        end = `{ ${sums(then, numbersOf(layer) / 16, (i) => `y${i}`)}
    let k = u32(g.y * u32(t.x) + g.x) * ${made}u; ${Array.from({ length: made }, (_, k) => `O[k + ${k}u] = ${k == made - 1 ? `tanh(clamp(o${k}, V(-8.0), V(8.0)))` : `o${k}`};`).join(" ")} }`;
    } else end = `let k = u32(g.y * u32(t.x) + g.x) * ${to}u; ${Array.from({ length: to }, (_, k) => `O[k + ${k}u] = y${k};`).join(" ")}`;
    return `${types(half)}${weights(0, half, layer, ...(then ? [then] : []))}${HEAD}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    let s = u.xy >> vec2u(${level}u); let t = s / ${stride}; if (any(vec2i(g.xy) >= t)) { return; }
    let q = vec2i(g.xy) * ${stride};
    ${sums(layer, 0, (i, k) => `A[${k} + ${i}u]`)}
    ${relu}
    ${end}
}`;
}

/* What was found with half the width, added to what was there before it was halved (B); level: of what is made */
export function wgslUp(layer: Layer, level: number, half: boolean): string {
    const to = layer.outputs / 4, from = layer.inputs / 4;
    return `${types(half)}${weights(0, half, layer)}${HEAD}
@group(0) @binding(4) var<storage, read> B: array<V>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    let s = u.xy >> vec2u(${level}u); if (any(vec2i(g.xy) >= s)) { return; }
    let k = ((g.y >> 1u) * u32(s.x >> 1u) + (g.x >> 1u)) * ${from}u; let b = (g.y * u32(s.x) + g.x) * ${to}u;
    ${sums(layer, 0, (i) => `A[k + ${i}u]`)}
    ${Array.from({ length: to }, (_, k) => `O[b + ${k}u] = max(o${k} + B[b + ${k}u], V(0.0));`).join(" ")}
}`;
}

const TONE = `
fn seen(c: vec3f) -> vec3f { let e = max(c, vec3f(0.0)) * expo.x; let t = sqrt(max(e / (1.0 + lum(e)), vec3f(1e-6)));
    return vec3f(dot(t, vec3f(0.25, 0.5, 0.25)), (t.x - t.z) * 0.5, t.y * 0.5 - (t.x + t.z) * 0.25); }
`;

/* The first layer, with what it's told: read from the textures of the frame, 4 pixels at once */
export function wgslEnter(layer: Layer, half: boolean): string {
    const to = layer.outputs / 4;
    return `${types(half)}${WGSL_FRAME}
${weights(1, half, layer)}
@group(1) @binding(1) var<storage, read> told: array<V>;    // of the frame before: what the network wrote for itself
@group(1) @binding(2) var<storage, read_write> O: array<V>;
@group(1) @binding(3) var<storage, read_write> moves: array<vec2f>;
@group(1) @binding(4) var<storage, read> expo: vec4f;
@group(1) @binding(5) var colTex: texture_2d<f32>;
@group(1) @binding(6) var velTex: texture_2d<f32>;
@group(1) @binding(7) var depthTex: texture_depth_2d;
@group(1) @binding(8) var histTex: texture_2d<f32>;
@group(1) @binding(9) var smp: sampler;
@group(1) @binding(10) var toned: texture_storage_2d<rgba16float, write>;      // for add-up.ts, which reads each pixel 36 times
${TONE}
struct Pixel { x: V, y: V, z: V, shift: vec2f, valid: f32 };
fn pixel(p: vec2i) -> Pixel {
    let last = vec2i(fr.size.xy) - 1; var near = -1.0; var far = 2.0; var at = p;
    for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
        let n = clamp(p + vec2i(i, j), vec2i(0), last); let d = textureLoad(depthTex, n, 0); if (d > near) { near = d; at = n; } far = min(far, d);
    } }
    let d = textureLoad(depthTex, p, 0); let v = textureLoad(velTex, at, 0).xy; let color = max(textureLoad(colTex, p, 0).rgb, vec3f(0.0)) * expo.x; let t = color / (1.0 + lum(color));
    textureStore(toned, p, vec4f(dot(t, vec3f(0.25, 0.5, 0.25)), (t.x - t.z) * 0.5, t.y * 0.5 - (t.x + t.z) * 0.25, d)); let now = seen(textureLoad(colTex, p, 0).rgb);
    let uv = (vec2f(p) + 0.5) * fr.size.zw - v; let there = fr.jitter.w > 0.5 && all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
    var was = vec4f(now.x); var tint = now.yz; var hidden = 1.0;
    if (there) {
        let e = fr.size.zw * 0.25; let a = textureSampleLevel(histTex, smp, uv - e, 0.0); let b = textureSampleLevel(histTex, smp, uv + vec2f(e.x, -e.y), 0.0);
        let c = textureSampleLevel(histTex, smp, uv + vec2f(-e.x, e.y), 0.0); let f = textureSampleLevel(histTex, smp, uv + e, 0.0);
        let sa = seen(a.rgb); let sb = seen(b.rgb); let sc = seen(c.rgb); let sf = seen(f.rgb);
        was = vec4f(sa.x, sb.x, sc.x, sf.x); tint = (sa.yz + sb.yz + sc.yz + sf.yz) * 0.25;
        hidden = clamp(log2((textureSampleLevel(histTex, smp, uv, 0.0).a + 1e-4) / (d + 1e-4)), -1.0, 1.0);
    }
    var o: Pixel; let speed = v * fr.size.xy; o.shift = v; o.valid = f32(there);
    was -= now.x; tint = (tint - now.yz) * 2.0;
    o.x = V(vec4f(now.x - 0.5, now.yz * 2.0, was.x)); o.y = V(vec4f(was.yzw, tint.x));
    o.z = V(vec4f(tint.y, hidden, min(length(speed) / 8.0, 1.0), clamp(log2((near + 1e-4) / (far + 1e-4)), 0.0, 1.0)));
    return o;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
    let size = vec2i(fr.size.xy); let s = size / 2; let q = vec2i(g.xy); if (any(q >= s)) { return; }
    var p: array<Pixel, 4>;
    for (var n = 0; n < 4; n++) { let at = q * 2 + vec2i(n & 1, n >> 1u); p[n] = pixel(at); moves[at.y * size.x + at.x] = select(vec2f(9.0), p[n].shift, p[n].valid > 0.5); }
    // What it wrote for itself, where it was
    let w = vec2f(q) - p[0].shift * vec2f(s); let f = fract(w); let b = vec2i(floor(w)); let h = V(vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y));
    var mine = V(0.0);
    if (p[0].valid > 0.5) { for (var n = 0; n < 4; n++) { let r = clamp(b + vec2i(n & 1, n >> 1u), vec2i(0), s - 1); mine += told[u32(r.y * s.x + r.x) * ${TELLS_VECTORS}u + ${TELLS_VECTORS - 1}u] * h[n]; } }
    let frame = V(vec4f(fr.jitter.xy * fr.size.xy, log2(expo.x) * 0.25, 1.0));
    ${sums(layer, 0, (i) => (i < 12 ? `p[${Math.floor(i / 3)}].${"xyz"[i % 3]}` : i == 12 ? "mine" : "frame"))}
    let k = (g.y * u32(s.x) + g.x) * ${to}u; ${Array.from({ length: to }, (_, k) => `O[k + ${k}u] = max(o${k}, V(0.0));`).join(" ")}
}`;
}
