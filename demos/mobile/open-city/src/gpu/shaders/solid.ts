/*
 * Makes a mesh of a solid that a function describes (its distance to a point), on the GPU: the surface nets of a grid.
 * Each cell the surface goes through has a vertex, brought onto the surface with the slope of the function, which is
 * its normal too; each edge of the grid that is crossed is a face. A solid can have several layers: parts of the same
 * surface that overlap at their borders by a cell, for the shader that draws them to cut them where they really end.
 *
 * What describes a solid is WGSL that has:
 *   fn solid(p: vec3f) -> f32             the distance, negative inside
 *   fn layers(p: vec3f, cell: f32) -> u32 the layers there, a bit each; the ones from 4 on are glass
 *   fn stuff(p: vec3f, n: vec3f, layer: u32) -> vec2u     the part and the material of a vertex
 * and can read vol.kind (which solid), vol.type and vol.more.
 */

/* The furthest a vertex can be from the middle of a solid, in meters */
export const SOLID_REACH = 8;

const HEAD = `
struct Volume { origin: vec3f, cell: f32, size: vec3u, kind: u32, first: u32, room: u32, firstIndex: u32, roomIndex: u32, kindOf: u32, mirror: u32, slot: u32, coarse: u32, more: vec4f };
@group(0) @binding(0) var<uniform> vol: Volume;
@group(0) @binding(1) var<storage, read_write> field: array<f32>;
@group(0) @binding(2) var<storage, read_write> cells: array<u32>;
@group(0) @binding(3) var<storage, read_write> vertices: array<u32>;
@group(0) @binding(4) var<storage, read_write> indices: array<u32>;
@group(0) @binding(5) var<storage, read_write> counts: array<atomic<u32>>;      // for each volume: vertices, indices, indices of the glass
fn cornerAt(c: vec3u) -> u32 { return (c.z * (vol.size.y + 1u) + c.y) * (vol.size.x + 1u) + c.x; }
fn placeOf(c: vec3f) -> vec3f { return vol.origin + c * vol.cell; }
`;

const FIELD = `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) c: vec3u) {
    if (any(c > vol.size)) { return; }
    field[cornerAt(c)] = solid(placeOf(vec3f(c)));
}`;

const VERTICES = `
// Four corners of a cube: the slope of a function is worked out from its values there
fn cornerOf(k: i32) -> vec3f { return select(vec3f(-1.0), vec3f(1.0), vec3<bool>(k == 0 || k == 3, k > 1, k == 1 || k == 3)); }
fn oct(n: vec3f) -> vec2f {
    let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
    return select((1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)), p, n.z >= 0.0);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) c: vec3u) {
    if (any(c >= vol.size)) { return; }
    var d: array<f32, 8>; var inside = 0u;
    for (var i = 0u; i < 8u; i++) { d[i] = field[cornerAt(c + vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u))]; inside += u32(d[i] < 0.0); }
    let here = cornerAt(c);
    if (inside == 0u || inside == 8u) { cells[here] = 0u; return; }
    var sum = vec3f(0.0); var n = 0.0;
    for (var i = 0u; i < 8u; i++) {
        for (var a = 0u; a < 3u; a++) {
            let j = i | (1u << a);
            if (j == i || (d[i] < 0.0) == (d[j] < 0.0)) { continue; }
            var q = vec3f(f32(i & 1u), f32((i >> 1u) & 1u), f32(i >> 2u)); q[a] = d[i] / (d[i] - d[j]);
            sum += q; n += 1.0;
        }
    }
    let middle = placeOf(vec3f(c) + sum / n); var p = middle; var e = vol.cell * 0.12;
    // solid() is called from one place: a compiler writes it again for each call, and FXC took half a minute for ten.
    // Three steps to the surface (the slope, then the distance), the slope there, then four places over it
    var g = vec3f(0.0); var normal = vec3f(0.0); var mask = 0u; var hidden = 0.0;
    for (var k = 0; k < 23; k++) {
        let step = select(k % 5, k - 15, k > 14); let h = f32(k - 18) * 0.035; var away = vec3f(0.0);
        if (step < 4) { away = cornerOf(step) * e; } else if (k > 18) { away = normal * h; }
        let far = solid(p + away);
        if (step < 4) {
            g += cornerOf(step) * far / (4.0 * e);
            if (k == 18) { normal = normalize(g + vec3f(0.0, 1e-6, 0.0)); mask = layers(p, vol.cell); if (mask == 0u) { break; } }
        } else if (k < 15) {
            p -= g * (far / max(dot(g, g), 0.05)); g = vec3f(0.0);
            if (k == 14) { p = middle + clamp(p - middle, vec3f(-0.75 * vol.cell), vec3f(0.75 * vol.cell)); e = vol.cell * 0.3; }
        } else { hidden += clamp(h - far, 0.0, h) / h * 0.3 / f32(k - 18); }       // how much of the sky the solid itself hides
    }
    if (mask == 0u) { cells[here] = 0u; return; }
    let ao = u32(31.0 * clamp(1.0 - hidden, 0.0, 1.0) + 0.5);
    let sides = 1u + vol.mirror; let each = countOneBits(mask);
    let at = atomicAdd(&counts[vol.slot * 4u], each * sides);
    if (at + each * sides > vol.room) { cells[here] = 0u; return; }
    cells[here] = ((at + 1u) << 8u) | mask;
    var k = 0u;
    for (var b = 0u; b < 8u; b++) {
        if ((mask & (1u << b)) == 0u) { continue; }
        let what = stuff(p, normal, b);
        for (var m = 0u; m < sides; m++) {
            let turn = select(vec3f(1.0), vec3f(-1.0, 1.0, 1.0), m == 1u);
            let q = p * turn / ${SOLID_REACH}.0; let o = (vol.first + at + k + m * each) * 3u;
            vertices[o] = pack2x16snorm(q.xy); vertices[o + 1u] = (pack2x16snorm(vec2f(q.z, 0.0)) & 0xffffu) | ((what.x | (((what.y & 63u) | ((what.y >> 7u) << 6u)) << 4u) | (ao << 11u)) << 16u);
            vertices[o + 2u] = pack2x16snorm(oct(normal * turn));
        }
        k++;
    }
}`;

/* The indices grow from both ends of the room of the volume: what is opaque from its start, the glass from its end */
const INDICES = `
fn vertexOf(cell: u32, layer: u32) -> u32 { return (cell >> 8u) - 1u + countOneBits(cell & ((1u << layer) - 1u)); }
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) c: vec3u) {
    if (any(c >= vol.size) || any(c == vec3u(0u))) { return; }
    let d0 = field[cornerAt(c)];
    for (var a = 0u; a < 3u; a++) {
        var step = vec3u(0u); step[a] = 1u;
        let d1 = field[cornerAt(c + step)];
        if ((d0 < 0.0) == (d1 < 0.0)) { continue; }
        var u = vec3u(0u); u[(a + 1u) % 3u] = 1u; var v = vec3u(0u); v[(a + 2u) % 3u] = 1u;
        let q = array<u32, 4>(cells[cornerAt(c - u - v)], cells[cornerAt(c - v)], cells[cornerAt(c)], cells[cornerAt(c - u)]);
        let shared0 = q[0] & q[1] & q[2] & q[3] & 255u;
        for (var b = 0u; b < 8u; b++) {
            if ((shared0 & (1u << b)) == 0u) { continue; }
            for (var m = 0u; m <= vol.mirror; m++) {
                var w: array<u32, 4>;
                for (var i = 0u; i < 4u; i++) { w[i] = vertexOf(q[i], b) + m * countOneBits(q[i] & 255u); }
                let flip = (d0 < 0.0) != (m == 1u);
                let one = select(w[3], w[1], flip); let two = select(w[1], w[3], flip);
                var at = 0u;
                if (b < 4u) { at = vol.firstIndex + atomicAdd(&counts[vol.slot * 4u + 1u], 6u); }
                else { at = vol.firstIndex + vol.roomIndex - 6u - atomicAdd(&counts[vol.slot * 4u + 2u], 6u); }
                if (at + 6u > vol.firstIndex + vol.roomIndex || at < vol.firstIndex) { continue; }
                indices[at] = w[0]; indices[at + 1u] = one; indices[at + 2u] = w[2];
                indices[at + 3u] = w[0]; indices[at + 4u] = w[2]; indices[at + 5u] = two;
            }
        }
    }
}`;

export interface SolidShaders { readonly field: string; readonly vertices: string; readonly indices: string }

export function solidShaders(description: string): SolidShaders {
    return { field: HEAD + description + FIELD, vertices: HEAD + description + VERTICES, indices: HEAD + INDICES };
}

/* Puts the indices of a volume behind the ones before, counted from the first vertex of the buffer */
export const WGSL_GATHER = `
struct Move { start: u32, to: u32, count: u32, add: u32 };
@group(0) @binding(0) var<uniform> m: Move;
@group(0) @binding(1) var<storage, read> source: array<u32>;
@group(0) @binding(2) var<storage, read_write> into: array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
    let i = id.y * 65535u * 64u + id.x;
    if (i < m.count) { into[m.to + i] = source[m.start + i] + m.add; }
}`;
