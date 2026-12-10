/*
 * Cathedral: the stained glass, painted in JS (RGBA8, sRGB). The rose is also the cookie of the sun: the light that
 * goes through it takes its colors, so its black lines are where the stone tracery of the geometry is (ROSE).
 */

// The tracery of the rose, in units of its radius (shared with the geometry)
export const ROSE = {
    hub: 0.17, petals: 0.62, rim: 0.975, spokes: 16, oculus: { r: 0.8, size: 0.11 }, bar: 0.026,
};

const PALETTE = {
    blue: [28, 58, 168], deep: [16, 30, 110], sky: [60, 120, 210], ruby: [178, 22, 34], gold: [236, 176, 48],
    green: [36, 128, 70], white: [176, 178, 152], purple: [104, 44, 128], amber: [214, 120, 30],
};
const hash = (a, b, c = 0) => {
    let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// A cheap streaky texture of old glass (bubbles, uneven thickness)
const streak = (x, y) => 0.88 + 0.12 * Math.sin(x * 61.0 + Math.sin(y * 23.0) * 2.0) * Math.sin(y * 37.0 + x * 7.0);

function put(D, i, c, k) {
    D[i] = Math.min(255, c[0] * k); D[i + 1] = Math.min(255, c[1] * k); D[i + 2] = Math.min(255, c[2] * k); D[i + 3] = 255;
}

// The rose: N x N, row 0 at the top
export function roseImage(N = 1024) {
    const D = new Uint8Array(N * N * 4);
    const R = ROSE, TAU = Math.PI * 2, sector = TAU / R.spokes;
    for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
        const i = (py * N + px) * 4;
        const x = (px + 0.5) / N * 2 - 1, y = 1 - (py + 0.5) / N * 2;
        const r = Math.hypot(x, y);
        let a = Math.atan2(y, x); if (a < 0) a += TAU;
        if (r > R.rim - R.bar) { put(D, i, [0, 0, 0], 0); continue; }
        // Stone: the rings and the spokes
        const sec = Math.floor(a / sector), fa = a - (sec + 0.5) * sector;   // angle from the middle of the sector
        const dSpoke = Math.abs(Math.sin(Math.min(a - sec * sector, (sec + 1) * sector - a))) * r;
        const ox = Math.cos((sec + 0.5) * sector) * R.oculus.r, oy = Math.sin((sec + 0.5) * sector) * R.oculus.r;
        const dOc = Math.hypot(x - ox, y - oy);
        const bar = R.bar;
        let stone = Math.abs(r - R.hub) < bar || Math.abs(r - R.petals) < bar || (r > R.hub && dSpoke < bar && !(r > R.petals + bar && dOc < R.oculus.size - bar));
        if (r > R.petals && Math.abs(dOc - R.oculus.size) < bar * 0.8) stone = true;
        if (stone) { put(D, i, [0, 0, 0], 0); continue; }
        let col, lead = false, cell = 0;
        const lw = 0.0055;
        if (r < R.hub) {
            // The hub: a gold star on ruby
            const star = r < 0.07 + 0.03 * Math.cos(a * 8);
            col = star ? PALETTE.gold : PALETTE.ruby;
            lead = Math.abs(r - 0.07 - 0.03 * Math.cos(a * 8)) < lw;
            cell = star ? 1 : 2 + Math.floor(a / (TAU / 8));
        } else if (r < R.petals) {
            // The petals: a medallion (a figure, ruby/green/gold) on a blue mosaic
            const mr = 0.4, mx = Math.cos((sec + 0.5) * sector) * mr, my = Math.sin((sec + 0.5) * sector) * mr;
            const dm = Math.hypot(x - mx, y - my), msize = 0.075;
            if (dm < msize) {
                const kinds = [PALETTE.ruby, PALETTE.green, PALETTE.gold, PALETTE.purple];
                const inner = dm < msize * 0.55;
                col = inner ? (sec % 2 ? PALETTE.white : PALETTE.gold) : kinds[sec % 4];
                lead = Math.abs(dm - msize * 0.55) < lw;
                cell = 100 + sec * 2 + (inner ? 1 : 0);
            } else {
                lead = Math.abs(dm - msize) < lw;
                // A mosaic of small cells: rings and angular steps
                const ring = Math.floor((r - R.hub) / 0.055), step = Math.floor((fa / sector + 0.5) * (3 + ring));
                cell = 200 + sec * 64 + ring * 8 + step;
                const h = hash(sec, ring, step);
                col = h < 0.62 ? PALETTE.blue : h < 0.78 ? PALETTE.deep : h < 0.9 ? PALETTE.ruby : PALETTE.sky;
                const fr = (r - R.hub) / 0.055 - ring, fs = (fa / sector + 0.5) * (3 + ring) - step;
                if (fr < 0.08 || fs < 0.06 * (3 + ring) / 3) lead = true;
            }
        } else {
            // The outer ring: the oculi (ruby or blue with a gold center), deep blue between them
            if (dOc < R.oculus.size) {
                const inner = dOc < R.oculus.size * 0.45;
                col = inner ? PALETTE.gold : sec % 2 ? PALETTE.ruby : PALETTE.sky;
                lead = Math.abs(dOc - R.oculus.size * 0.45) < lw || (!inner && Math.abs(Math.sin(Math.atan2(y - oy, x - ox) * 3)) < 0.06);
                cell = 5000 + sec * 4 + (inner ? 1 : 0);
            } else {
                const ring = Math.floor((r - R.petals) / 0.06), step = Math.floor(a / (sector / 4));
                cell = 6000 + ring * 512 + step;
                const h = hash(step, ring, 7);
                col = h < 0.55 ? PALETTE.deep : h < 0.8 ? PALETTE.purple : h < 0.92 ? PALETTE.blue : PALETTE.amber;
                const fr = (r - R.petals) / 0.06 - ring, fs = a / (sector / 4) - step;
                if (fr < 0.1 || fs < 0.07) lead = true;
            }
        }
        if (lead) { put(D, i, [8, 8, 8], 1); continue; }
        put(D, i, col, (0.8 + 0.35 * hash(cell, 3, 9)) * streak(x, y));
    }
    return D;
}

// A lancet: W x H, a border, grisaille (pale glass with a lattice), and medallions stacked in the middle
export function lancetImage(W = 256, H = 1024, seed = 0) {
    const D = new Uint8Array(W * H * 4);
    const nMed = Math.round(H / W * 1.4);
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
        const i = (py * W + px) * 4;
        const u = (px + 0.5) / W, v = (py + 0.5) / H;     // v = 0 at the top
        const ax = u * W / 256, ay = v * H / 256;          // in units of the width
        let col, lead = false, cell;
        const border = Math.min(u, 1 - u) * W / 256;
        if (border < 0.09) {
            // The border: alternating ruby and blue pieces
            const k = Math.floor(ay / 0.12);
            col = (k + seed) % 2 ? PALETTE.ruby : PALETTE.blue;
            lead = Math.abs(border - 0.09) < 0.008 || (ay / 0.12 - k) < 0.07;
            cell = k;
        } else {
            // Medallions: circles along the axis
            const m = Math.floor(v * nMed), cy = (m + 0.5) / nMed * (H / 256), cx = 0.5 * W / 256;
            const dm = Math.hypot(ax - cx, ay - cy), size = 0.3 * W / 256;
            if (dm < size) {
                // A medallion: a ground of small pieces (blue or ruby) around a figure (a quatrefoil of gold, green, white)
                const ang = Math.atan2(ay - cy, ax - cx), rr = dm / size;
                const foil = 0.5 + 0.14 * Math.cos(ang * 4);
                const ring = Math.floor(rr * 5), step = Math.floor((ang + Math.PI) / (Math.PI * 2) * (6 + ring * 4));
                if (rr < foil) {
                    const kinds = [PALETTE.gold, PALETTE.green, PALETTE.white, PALETTE.amber];
                    col = rr < foil * 0.45 ? PALETTE.ruby : kinds[(m + seed + step) % 4];
                    lead = Math.abs(rr - foil * 0.45) < 0.03 || Math.abs(Math.sin(ang * 4 + 0.785)) < 0.04 * (1 / Math.max(rr, 0.2));
                    cell = 1000 + m * 64 + (rr < foil * 0.45 ? 0 : 1 + step);
                } else {
                    col = (m + seed) % 2 ? (hash(m, step, ring) < 0.8 ? PALETTE.blue : PALETTE.deep) : (hash(m, step, ring) < 0.75 ? PALETTE.ruby : PALETTE.purple);
                    const fr = rr * 5 - ring, fs = (ang + Math.PI) / (Math.PI * 2) * (6 + ring * 4) - step;
                    lead = Math.abs(rr - foil) < 0.025 || fr < 0.09 || fs < 0.08;
                    cell = 1500 + m * 256 + ring * 32 + step;
                }
            } else {
                lead = Math.abs(dm - size) < 0.009;
                // Grisaille: pale greenish glass, a diamond lattice
                const d1 = (ax + ay) / 0.16, d2 = (ax - ay) / 0.16;
                const f1 = d1 - Math.floor(d1), f2 = d2 - Math.floor(d2);
                if (f1 < 0.06 || f2 < 0.06) lead = true;
                cell = 2000 + Math.floor(d1) * 64 + Math.floor(d2);
                col = hash(Math.floor(d1), Math.floor(d2), seed) < 0.08 ? PALETTE.amber : PALETTE.white;
            }
        }
        if (lead) { put(D, i, [8, 8, 8], 1); continue; }
        put(D, i, col, (0.82 + 0.3 * hash(cell, seed, 5)) * streak(u * 3, v * 9));
    }
    return D;
}
