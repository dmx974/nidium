/*
 * Photoreal: vectors, quaternions and 4x4 matrices (column major, Float32Array), as WebGL wants them.
 */

export const v3 = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    dist2: (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2,
    norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    // A point of a sphere: azimuth around +Y from +Z, elevation from the horizon (radians)
    fromAngles: (az, el, r = 1) => [r * Math.cos(el) * Math.sin(az), r * Math.sin(el), r * Math.cos(el) * Math.cos(az)],
};

export const m4 = {
    identity() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    copy: (a) => new Float32Array(a),
    perspective(fovy, aspect, near, far) {
        const f = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
        m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = 2 * far * near / (near - far);
        return m;
    },
    ortho(l, r, b, t, n, f) {
        const m = new Float32Array(16);
        m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
        m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); m[15] = 1;
        return m;
    },
    lookAt(e, t, u = [0, 1, 0]) {
        let z = v3.norm(v3.sub(e, t));
        let x = v3.cross(u, z);
        if (v3.len(x) < 1e-6) x = v3.cross([0, 0, 1], z);
        x = v3.norm(x);
        const y = v3.cross(z, x), m = new Float32Array(16);
        m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[12] = -v3.dot(x, e);
        m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[13] = -v3.dot(y, e);
        m[2] = z[0]; m[6] = z[1]; m[10] = z[2]; m[14] = -v3.dot(z, e);
        m[15] = 1;
        return m;
    },
    multiply(a, b, out = new Float32Array(16)) {
        const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
        const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
        for (let c = 0; c < 4; c++) {
            const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
            out[c * 4] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
            out[c * 4 + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
            out[c * 4 + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
            out[c * 4 + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
        }
        return out;
    },
    invert(a, out = new Float32Array(16)) {
        const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
        const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
        const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
        const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
        const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
        const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
        let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
        if (!det) return m4.identity();
        det = 1 / det;
        out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
        out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
        out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
        out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
        out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
        out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
        out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
        out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
        return out;
    },
    // The 3x3 matrix of the normals (inverse transpose of the upper left part), as a mat3 Float32Array(9)
    normalMatrix(a) {
        const i = m4.invert(a);
        return new Float32Array([i[0], i[4], i[8], i[1], i[5], i[9], i[2], i[6], i[10]]);
    },
    compose(t, q, s) {
        const [x, y, z, w] = q, m = new Float32Array(16);
        const x2 = x + x, y2 = y + y, z2 = z + z;
        const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
        m[0] = (1 - (yy + zz)) * s[0]; m[1] = (xy + wz) * s[0]; m[2] = (xz - wy) * s[0];
        m[4] = (xy - wz) * s[1]; m[5] = (1 - (xx + zz)) * s[1]; m[6] = (yz + wx) * s[1];
        m[8] = (xz + wy) * s[2]; m[9] = (yz - wx) * s[2]; m[10] = (1 - (xx + yy)) * s[2];
        m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
        return m;
    },
    translation: (x, y, z) => m4.compose([x, y, z], [0, 0, 0, 1], [1, 1, 1]),
    scaling: (x, y, z) => m4.compose([0, 0, 0], [0, 0, 0, 1], [x, y, z]),
    rotationY(a) { const m = m4.identity(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    rotationX(a) { const m = m4.identity(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
    rotationZ(a) { const m = m4.identity(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
    transformPoint(m, p) {
        const x = p[0], y = p[1], z = p[2], w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
        return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
    },
    transformDir: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]],
};

export const quat = {
    fromAxisAngle(axis, a) { const s = Math.sin(a / 2), n = v3.norm(axis); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a / 2)]; },
    multiply: (a, b) => [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ],
};

// Axis aligned boxes: [min, max]
export const box = {
    empty: () => [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]],
    expand(b, p) { for (let i = 0; i < 3; i++) { b[0][i] = Math.min(b[0][i], p[i]); b[1][i] = Math.max(b[1][i], p[i]); } return b; },
    transform(b, m) {
        const out = box.empty();
        for (let i = 0; i < 8; i++) box.expand(out, m4.transformPoint(m, [b[i & 1][0], b[(i >> 1) & 1][1], b[(i >> 2) & 1][2]]));
        return out;
    },
    union(a, b) { return [[0, 1, 2].map((i) => Math.min(a[0][i], b[0][i])), [0, 1, 2].map((i) => Math.max(a[1][i], b[1][i]))]; },
    center: (b) => [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2],
    size: (b) => [b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]],
};

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
