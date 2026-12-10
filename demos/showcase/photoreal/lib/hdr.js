/*
 * Photoreal: Radiance .hdr (RGBE) files, as the HDRIs of Poly Haven are.
 *
 * parseHDR(arrayBuffer) gives { width, height, data } where data is the RGBE pixels (Uint8Array, 4 bytes each,
 * top row first): they are uploaded as they are in an RGBA8 texture and decoded by the shader that converts the
 * panorama to a cube map (a quarter of the memory of floats, and no float texture needed for the upload).
 */

export function parseHDR(buffer) {
    const bytes = new Uint8Array(buffer);
    let pos = 0;
    const line = () => {
        let s = "";
        while (pos < bytes.length && bytes[pos] !== 0x0a) s += String.fromCharCode(bytes[pos++]);
        pos++;
        return s;
    };

    const magic = line();
    if (!magic.startsWith("#?RADIANCE") && !magic.startsWith("#?RGBE")) throw new Error("Not a Radiance HDR file");
    let format = "";
    for (let l = line(); l !== ""; l = line()) {
        if (l.startsWith("FORMAT=")) format = l.slice(7);
        if (pos >= bytes.length) throw new Error("HDR: no end of header");
    }
    if (format && format !== "32-bit_rle_rgbe") throw new Error(`HDR: unsupported format ${format}`);
    const res = line().match(/^-Y (\d+) \+X (\d+)$/);
    if (!res) throw new Error("HDR: unsupported orientation");
    const height = +res[1], width = +res[2];

    const data = new Uint8Array(width * height * 4);
    const scan = new Uint8Array(width * 4);
    for (let y = 0; y < height; y++) {
        const out = y * width * 4;
        // New RLE: 2, 2, width (16 bits), then the 4 channels one after the other
        if (width < 8 || width > 0x7fff || bytes[pos] !== 2 || bytes[pos + 1] !== 2 || (bytes[pos + 2] & 0x80)) {
            // Flat (or old RLE, which Poly Haven doesn't use): the pixels as they are
            data.set(bytes.subarray(pos, pos + width * 4), out);
            pos += width * 4;
            continue;
        }
        if (((bytes[pos + 2] << 8) | bytes[pos + 3]) !== width) throw new Error("HDR: bad scanline width");
        pos += 4;
        for (let c = 0; c < 4; c++) {
            let x = 0;
            const base = c * width;
            while (x < width) {
                let n = bytes[pos++];
                if (n > 128) {
                    n -= 128;
                    const v = bytes[pos++];
                    scan.fill(v, base + x, base + x + n);
                    x += n;
                } else {
                    scan.set(bytes.subarray(pos, pos + n), base + x);
                    pos += n;
                    x += n;
                }
            }
        }
        for (let x = 0; x < width; x++) {
            const o = out + x * 4;
            data[o] = scan[x]; data[o + 1] = scan[width + x]; data[o + 2] = scan[2 * width + x]; data[o + 3] = scan[3 * width + x];
        }
    }
    return { width, height, data };
}

// The linear color of a RGBE pixel
export function rgbe(data, i) {
    const e = data[i + 3];
    if (!e) return [0, 0, 0];
    const f = Math.pow(2, e - 136);
    return [data[i] * f, data[i + 1] * f, data[i + 2] * f];
}

/*
 * The direction and color of the sun of a panorama: the centroid of its brightest pixels (the 0.05% of the most
 * luminous ones), and their average radiance times their solid angle. Used to cast the shadows of the HDRI.
 */
export function findSun(hdr, step = 4) {
    const { width, height, data } = hdr, samples = [];
    for (let y = 0; y < height; y += step) {
        const el = Math.PI / 2 - (y + 0.5) / height * Math.PI;
        for (let x = 0; x < width; x += step) {
            const c = rgbe(data, (y * width + x) * 4);
            samples.push([0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], x, y, c, el]);
        }
    }
    samples.sort((a, b) => b[0] - a[0]);
    const n = Math.max(4, Math.floor(samples.length * 0.0005));
    let dir = [0, 0, 0], col = [0, 0, 0], solid = 0;
    for (let i = 0; i < n; i++) {
        const [, x, y, c, el] = samples[i];
        const az = (x + 0.5) / width * 2 * Math.PI;
        // Equirectangular: u = 0.5 + atan(d.x, -d.z) / 2pi (the convention of the cube map conversion)
        const d = [Math.sin(az - Math.PI) * Math.cos(el), Math.sin(el), -Math.cos(az - Math.PI) * Math.cos(el)];
        const w = Math.cos(el) * (2 * Math.PI / width * step) * (Math.PI / height * step);
        for (let k = 0; k < 3; k++) { dir[k] += d[k] * samples[i][0]; col[k] += c[k] * w; }
        solid += w;
    }
    const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    return { direction: dir.map((v) => v / l), color: col, solidAngle: solid, peak: samples[0][0] };
}
