/*
 * Clustered lights: hundreds of small point lights (candles, bulbs) without shadows. Each frame the lights are binned
 * in froxels: X x Y tiles of the screen, Z slices of the depth (logarithmic, from near to far). The fragment shader
 * finds its cluster and loops on its list only (MESH_FS, #ifdef CLUSTERED).
 *
 * Three float textures (sampled with texelFetch):
 *   lights   RGBA32F, 2 texels per light: position, range / color * intensity, radius
 *   grid     RG32F, X * Y wide, Z high: the first index of the list of the cluster, its count
 *   index    R32F, 1024 wide: the lists, one after the other
 */

import { GL } from "./gl.js";

const X = 16, Y = 9, Z = 24, ROW = 1024;

export class Clusters {
    constructor(ctx, maxLights = 1024) {
        this.ctx = ctx;
        this.maxLights = maxLights;
        const gl = ctx.gl;
        const make = (internal, format, w, h) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, 0x1406, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return { tex: t, target: gl.TEXTURE_2D, width: w, height: h };
        };
        this.lightTex = make(GL.RGBA32F, 0x1908, maxLights * 2, 1);
        this.gridTex = make(GL.RG32F, GL.RG, X * Y, Z);
        this.indexRows = 16;
        this.indexTex = make(GL.R32F, GL.RED, ROW, this.indexRows);
        this.lightData = new Float32Array(maxLights * 8);
        this.grid = new Float32Array(X * Y * Z * 2);
        this.counts = new Uint32Array(X * Y * Z);
        this.ranges = new Int16Array(maxLights * 6);
        this.index = new Float32Array(ROW * this.indexRows);
        this.stats = { lights: 0, entries: 0, maxPerCluster: 0 };
        // Nothing is allocated per frame: the same arrays and the same uniforms each time (but when the index grows)
        this.uniforms = {
            uClusterLights: this.lightTex, uClusterGrid: this.gridTex, uClusterIndex: this.indexTex,
            uClusterDims: [X, Y, Z], uClusterZ: [0, 0], uClusterOn: 1,
        };
    }

    // lights: [{ position, color, intensity, range, radius }]. view, proj: the camera (proj without the TAA jitter)
    update(lights, view, proj, near, far) {
        const gl = this.ctx.gl;
        const n = Math.min(lights.length, this.maxLights);
        const logScale = Z / Math.log(far / near);
        const slice = (z) => Math.max(0, Math.min(Z - 1, Math.floor(Math.log(Math.max(z, near) / near) * logScale)));
        const counts = this.counts, ranges = this.ranges, L = this.lightData;
        counts.fill(0);
        let used = 0;
        for (let i = 0; i < n; i++) {
            const l = lights[i], p = l.position, r = l.range || 1;
            const k = l.intensity === undefined ? 1 : l.intensity, c = l.color || [1, 1, 1];
            const o = i * 8;
            L[o] = p[0]; L[o + 1] = p[1]; L[o + 2] = p[2]; L[o + 3] = r;
            L[o + 4] = c[0] * k; L[o + 5] = c[1] * k; L[o + 6] = c[2] * k; L[o + 7] = l.radius || 0.02;
            ranges[i * 6] = -1;
            if (k <= 0) continue;
            // In view space
            const vx = view[0] * p[0] + view[4] * p[1] + view[8] * p[2] + view[12];
            const vy = view[1] * p[0] + view[5] * p[1] + view[9] * p[2] + view[13];
            const vz = view[2] * p[0] + view[6] * p[1] + view[10] * p[2] + view[14];
            const depth = -vz;
            if (depth + r < near || depth - r > far) continue;
            // Its rectangle on screen: the projected corners of its box (all the screen if it crosses the near plane)
            let x0 = 0, x1 = X - 1, y0 = 0, y1 = Y - 1;
            if (depth - r > near) {
                let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
                for (let cz = -1; cz <= 1; cz += 2) {
                    const z = vz + cz * r;
                    for (let cx = -1; cx <= 1; cx += 2) for (let cy = -1; cy <= 1; cy += 2) {
                        const x = vx + cx * r, y = vy + cy * r;
                        const w = proj[3] * x + proj[7] * y + proj[11] * z + proj[15];
                        const sx = (proj[0] * x + proj[4] * y + proj[8] * z + proj[12]) / w;
                        const sy = (proj[1] * x + proj[5] * y + proj[9] * z + proj[13]) / w;
                        if (sx < mnx) mnx = sx; if (sx > mxx) mxx = sx;
                        if (sy < mny) mny = sy; if (sy > mxy) mxy = sy;
                    }
                }
                if (mxx < -1 || mnx > 1 || mxy < -1 || mny > 1) continue;
                x0 = Math.max(0, Math.floor((mnx * 0.5 + 0.5) * X)); x1 = Math.min(X - 1, Math.floor((mxx * 0.5 + 0.5) * X));
                y0 = Math.max(0, Math.floor((mny * 0.5 + 0.5) * Y)); y1 = Math.min(Y - 1, Math.floor((mxy * 0.5 + 0.5) * Y));
            }
            const z0 = slice(depth - r), z1 = slice(depth + r);
            const q = i * 6;
            ranges[q] = x0; ranges[q + 1] = x1; ranges[q + 2] = y0; ranges[q + 3] = y1; ranges[q + 4] = z0; ranges[q + 5] = z1;
            for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) counts[x + y * X + z * X * Y]++;
            used++;
        }
        // The lists: offsets, then the indices
        const grid = this.grid;
        let total = 0, maxc = 0;
        for (let c = 0; c < counts.length; c++) {
            grid[c * 2] = total;
            grid[c * 2 + 1] = counts[c];
            total += counts[c];
            if (counts[c] > maxc) maxc = counts[c];
            counts[c] = 0;
        }
        if (total > this.index.length) {
            this.indexRows = Math.ceil(total * 1.5 / ROW);
            this.index = new Float32Array(ROW * this.indexRows);
            gl.bindTexture(gl.TEXTURE_2D, this.indexTex.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, GL.R32F, ROW, this.indexRows, 0, GL.RED, 0x1406, null);
            this.indexTex.height = this.indexRows;
        }
        const index = this.index;
        for (let i = 0; i < n; i++) {
            if (ranges[i * 6] < 0) continue;
            const q = i * 6, x0 = ranges[q], x1 = ranges[q + 1], y0 = ranges[q + 2], y1 = ranges[q + 3], z0 = ranges[q + 4], z1 = ranges[q + 5];
            for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const c = x + y * X + z * X * Y;
                index[grid[c * 2] + counts[c]++] = i;
            }
        }
        // Upload
        gl.bindTexture(gl.TEXTURE_2D, this.lightTex.tex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, Math.max(1, n) * 2, 1, 0x1908, 0x1406, L, 0);
        gl.bindTexture(gl.TEXTURE_2D, this.gridTex.tex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, X * Y, Z, GL.RG, 0x1406, grid);
        const rows = Math.max(1, Math.ceil(total / ROW));
        gl.bindTexture(gl.TEXTURE_2D, this.indexTex.tex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, rows, GL.RED, 0x1406, index, 0);
        const st = this.stats, u = this.uniforms;
        st.lights = used; st.entries = total; st.maxPerCluster = maxc;
        u.uClusterZ[0] = near; u.uClusterZ[1] = logScale;
        return u;
    }
}
