/* The few 3D operations the camera and the light need, writing into arrays that exist (column major, as WGSL). */

export function perspective(out: Float32Array, tanY: number, aspect: number, near: number, far: number): Float32Array {
    out.fill(0);
    out[0] = 1 / (tanY * aspect);
    out[5] = 1 / tanY;
    out[10] = far / (near - far);
    out[11] = -1;
    out[14] = near * far / (near - far);
    return out;
}

export function ortho(out: Float32Array, half: number, near: number, far: number): Float32Array {
    out.fill(0);
    out[0] = out[5] = 1 / half;
    out[10] = 1 / (near - far);
    out[14] = near / (near - far);
    out[15] = 1;
    return out;
}

/* The view from eye to target. basis receives right, up, forward (9 numbers). */
export function lookAt(out: Float32Array, basis: Float32Array, ex: number, ey: number, ez: number, tx: number, ty: number, tz: number, ux: number, uy: number, uz: number): Float32Array {
    let fx = tx - ex, fy = ty - ey, fz = tz - ez;
    let l = 1 / Math.hypot(fx, fy, fz);
    fx *= l; fy *= l; fz *= l;
    let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    l = 1 / Math.hypot(rx, ry, rz);
    rx *= l; ry *= l; rz *= l;
    const vx = ry * fz - rz * fy, vy = rz * fx - rx * fz, vz = rx * fy - ry * fx;
    out[0] = rx; out[1] = vx; out[2] = -fx; out[3] = 0;
    out[4] = ry; out[5] = vy; out[6] = -fy; out[7] = 0;
    out[8] = rz; out[9] = vz; out[10] = -fz; out[11] = 0;
    out[12] = -(rx * ex + ry * ey + rz * ez);
    out[13] = -(vx * ex + vy * ey + vz * ez);
    out[14] = fx * ex + fy * ey + fz * ez;
    out[15] = 1;
    basis[0] = rx; basis[1] = ry; basis[2] = rz;
    basis[3] = vx; basis[4] = vy; basis[5] = vz;
    basis[6] = fx; basis[7] = fy; basis[8] = fz;
    return out;
}

export function multiply(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
    for (let c = 0; c < 16; c += 4) {
        const b0 = b[c], b1 = b[c + 1], b2 = b[c + 2], b3 = b[c + 3];
        out[c] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        out[c + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        out[c + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        out[c + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
}

export function invert(o: Float32Array, m: Float32Array): Float32Array {
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7];
    const i = m[8], j = m[9], k = m[10], l = m[11], n = m[12], p = m[13], q = m[14], r = m[15];
    const s0 = a * f - b * e, s1 = a * g - c * e, s2 = a * h - d * e, s3 = b * g - c * f;
    const s4 = b * h - d * f, s5 = c * h - d * g;
    const c0 = i * p - j * n, c1 = i * q - k * n, c2 = i * r - l * n, c3 = j * q - k * p;
    const c4 = j * r - l * p, c5 = k * r - l * q;
    let det = s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;
    det = 1 / det;
    o[0] = (f * c5 - g * c4 + h * c3) * det;
    o[1] = (-b * c5 + c * c4 - d * c3) * det;
    o[2] = (p * s5 - q * s4 + r * s3) * det;
    o[3] = (-j * s5 + k * s4 - l * s3) * det;
    o[4] = (-e * c5 + g * c2 - h * c1) * det;
    o[5] = (a * c5 - c * c2 + d * c1) * det;
    o[6] = (-n * s5 + q * s2 - r * s1) * det;
    o[7] = (i * s5 - k * s2 + l * s1) * det;
    o[8] = (e * c4 - f * c2 + h * c0) * det;
    o[9] = (-a * c4 + b * c2 - d * c0) * det;
    o[10] = (n * s4 - p * s2 + r * s0) * det;
    o[11] = (-i * s4 + j * s2 - l * s0) * det;
    o[12] = (-e * c3 + f * c1 - g * c0) * det;
    o[13] = (a * c3 - b * c1 + c * c0) * det;
    o[14] = (-n * s3 + p * s1 - q * s0) * det;
    o[15] = (i * s3 - j * s1 + k * s0) * det;
    return o;
}
