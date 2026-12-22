/*
 * Matrices of 4 by 4, column major as WGSL has them. Each function writes in the array it is given.
 */

export type Mat4 = Float32Array;

export function identity(): Mat4 {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
}

export function multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
    for (let c = 0; c < 16; c += 4) {
        const x = b[c], y = b[c + 1], z = b[c + 2], w = b[c + 3];
        out[c] = a[0] * x + a[4] * y + a[8] * z + a[12] * w;
        out[c + 1] = a[1] * x + a[5] * y + a[9] * z + a[13] * w;
        out[c + 2] = a[2] * x + a[6] * y + a[10] * z + a[14] * w;
        out[c + 3] = a[3] * x + a[7] * y + a[11] * z + a[15] * w;
    }
    return out;
}

/* Reversed depth, no far plane: 1 at the near plane, 0 infinitely far */
export function perspective(out: Mat4, fovY: number, aspect: number, near: number): Mat4 {
    const f = 1 / Math.tan(fovY / 2);
    out.fill(0);
    out[0] = f / aspect; out[5] = f; out[11] = -1; out[14] = near;
    return out;
}

/* Depth 0 (near) to 1 (far), for the shadows */
export function orthographic(out: Mat4, r: number, near: number, far: number): Mat4 {
    out.fill(0);
    out[0] = 1 / r; out[5] = 1 / r; out[10] = -1 / (far - near); out[14] = -near / (far - near); out[15] = 1;
    return out;
}

/* The camera at (ex, ey, ez), looking along the unit vector (fx, fy, fz) */
export function lookAlong(
    out: Mat4, ex: number, ey: number, ez: number, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number
): Mat4 {
    let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const l = 1 / Math.hypot(rx, ry, rz);
    rx *= l; ry *= l; rz *= l;
    const vx = ry * fz - rz * fy, vy = rz * fx - rx * fz, vz = rx * fy - ry * fx;
    out[0] = rx; out[4] = ry; out[8] = rz; out[12] = -(rx * ex + ry * ey + rz * ez);
    out[1] = vx; out[5] = vy; out[9] = vz; out[13] = -(vx * ex + vy * ey + vz * ez);
    out[2] = -fx; out[6] = -fy; out[10] = -fz; out[14] = fx * ex + fy * ey + fz * ez;
    out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
    return out;
}

export function invert(out: Mat4, a: Mat4): Mat4 {
    const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4],
        b03 = a[1] * a[6] - a[2] * a[5], b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6],
        b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12], b08 = a[8] * a[15] - a[11] * a[12],
        b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
    const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
    const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7], a8 = a[8],
        a9 = a[9], a10 = a[10], a11 = a[11], a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
    out[0] = (a5 * b11 - a6 * b10 + a7 * b09) * d; out[1] = (a2 * b10 - a1 * b11 - a3 * b09) * d;
    out[2] = (a13 * b05 - a14 * b04 + a15 * b03) * d; out[3] = (a10 * b04 - a9 * b05 - a11 * b03) * d;
    out[4] = (a6 * b08 - a4 * b11 - a7 * b07) * d; out[5] = (a0 * b11 - a2 * b08 + a3 * b07) * d;
    out[6] = (a14 * b02 - a12 * b05 - a15 * b01) * d; out[7] = (a8 * b05 - a10 * b02 + a11 * b01) * d;
    out[8] = (a4 * b10 - a5 * b08 + a7 * b06) * d; out[9] = (a1 * b08 - a0 * b10 - a3 * b06) * d;
    out[10] = (a12 * b04 - a13 * b02 + a15 * b00) * d; out[11] = (a9 * b02 - a8 * b04 - a11 * b00) * d;
    out[12] = (a5 * b07 - a4 * b09 - a6 * b06) * d; out[13] = (a0 * b09 - a1 * b07 + a2 * b06) * d;
    out[14] = (a13 * b01 - a12 * b03 - a14 * b00) * d; out[15] = (a8 * b03 - a9 * b01 + a10 * b00) * d;
    return out;
}
