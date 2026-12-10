/*
 * Photoreal: procedural geometry, in the format of the glTF primitives (attributes as typed arrays, indices).
 */

import { computeTangents } from "./gltf.js";

function finish(pos, nrm, uv, idx) {
    const P = new Float32Array(pos), N = new Float32Array(nrm), U = new Float32Array(uv);
    const I = pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
    const T = computeTangents(P, N, U, I);
    const b = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { b[0][k] = Math.min(b[0][k], P[i + k]); b[1][k] = Math.max(b[1][k], P[i + k]); }
    return { mode: 4, attributes: { POSITION: P, NORMAL: N, TEXCOORD_0: U, TANGENT: T }, indices: I, box: b };
}

// A plane on XZ, facing +Y, of size w x d, uv in meters times uvScale
export function plane(w, d, segments = 1, uvScale = 1) {
    const pos = [], nrm = [], uv = [], idx = [];
    for (let j = 0; j <= segments; j++) for (let i = 0; i <= segments; i++) {
        const x = (i / segments - 0.5) * w, z = (j / segments - 0.5) * d;
        pos.push(x, 0, z); nrm.push(0, 1, 0); uv.push(x * uvScale, z * uvScale);
    }
    for (let j = 0; j < segments; j++) for (let i = 0; i < segments; i++) {
        const a = j * (segments + 1) + i, b = a + 1, c = a + segments + 1, e = c + 1;
        idx.push(a, c, b, b, c, e);
    }
    return finish(pos, nrm, uv, idx);
}

// A box of size (sx, sy, sz) centered on the origin; uv in meters times uvScale
export function cube(sx, sy, sz, uvScale = 1) {
    const pos = [], nrm = [], uv = [], idx = [];
    const faces = [
        [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
        [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
        [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ];
    const s = [sx / 2, sy / 2, sz / 2];
    for (const [n, u, v] of faces) {
        const base = pos.length / 3;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const p = [0, 1, 2].map((k) => (n[k] + u[k] * a + v[k] * b) * s[k]);
            pos.push(...p); nrm.push(...n);
            const du = Math.abs(u[0]) * sx + Math.abs(u[1]) * sy + Math.abs(u[2]) * sz;
            const dv = Math.abs(v[0]) * sx + Math.abs(v[1]) * sy + Math.abs(v[2]) * sz;
            uv.push((a + 1) / 2 * du * uvScale, (1 - (b + 1) / 2) * dv * uvScale);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return finish(pos, nrm, uv, idx);
}

export function sphere(r, seg = 64) {
    const pos = [], nrm = [], uv = [], idx = [];
    for (let j = 0; j <= seg; j++) {
        const t = j / seg * Math.PI;
        for (let i = 0; i <= seg * 2; i++) {
            const p = i / (seg * 2) * Math.PI * 2;
            const n = [Math.sin(t) * Math.sin(p), Math.cos(t), Math.sin(t) * Math.cos(p)];
            pos.push(n[0] * r, n[1] * r, n[2] * r); nrm.push(...n); uv.push(i / (seg * 2), j / seg);
        }
    }
    const row = seg * 2 + 1;
    for (let j = 0; j < seg; j++) for (let i = 0; i < seg * 2; i++) {
        const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, c, b, b, c, d);
    }
    return finish(pos, nrm, uv, idx);
}

// A cylinder along Y (open ends when caps is false), for the neon tubes and the posts
export function cylinder(r, h, seg = 32, caps = true) {
    const pos = [], nrm = [], uv = [], idx = [];
    for (let j = 0; j <= 1; j++) for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2, n = [Math.sin(a), 0, Math.cos(a)];
        pos.push(n[0] * r, j * h, n[2] * r); nrm.push(...n); uv.push(i / seg * 2 * Math.PI * r, j * h);
    }
    for (let i = 0; i < seg; i++) idx.push(i, i + 1, i + seg + 1, i + 1, i + seg + 2, i + seg + 1);
    if (caps) {
        for (const [y, ny] of [[0, -1], [h, 1]]) {
            const c = pos.length / 3;
            pos.push(0, y, 0); nrm.push(0, ny, 0); uv.push(0, 0);
            for (let i = 0; i <= seg; i++) {
                const a = i / seg * Math.PI * 2;
                pos.push(Math.sin(a) * r, y, Math.cos(a) * r); nrm.push(0, ny, 0); uv.push(Math.sin(a) * r, Math.cos(a) * r);
            }
            for (let i = 0; i < seg; i++) ny > 0 ? idx.push(c, c + 1 + i, c + 2 + i) : idx.push(c, c + 2 + i, c + 1 + i);
        }
    }
    return finish(pos, nrm, uv, idx);
}
export { finish as mesh };
