/*
 * Meridian Exchange: the market. 1024 tickers in 12 sectors, each with its place on a sphere (the heat map), moved
 * by a market factor, a sector factor and their own noise. One of them is in focus: it has an order book (the
 * resting size of each price level, walls of large orders that hold the price until they are eaten) and candles.
 * 20 ticks per second. Nothing here draws: the views read the state, and what happens is said on the bus
 * (news, trade, wall, wall:break, candle, focus).
 */
"use strict";

const SECTORS = ["TECH", "ENERGY", "FINANCE", "HEALTH", "INDUSTRY", "MATERIALS", "UTILITIES", "CONSUMER", "TELECOM", "REALTY", "DEFENSE", "TRANSPORT"];
// The 12 vertices of an icosahedron: the center of each sector on the sphere
const ICO = (() => {
    const t = (1 + Math.sqrt(5)) / 2;
    return [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(V3.norm);
})();
const TICKERS = 1024, BOOK_W = 128, BOOK_D = 160, CANDLES = 73, CANDLE_TICKS = 24, LEVELS = 16384, TICK = 0.05;

const NEWS = [
    [1, "{S} BEATS ESTIMATES, RAISES FULL-YEAR GUIDANCE"], [1, "{S} WINS {N} BN CONTRACT"], [1, "{S} TO BUY BACK {N} BN OF SHARES"],
    [1, "{S} UPGRADED TO OVERWEIGHT"], [1, "{S} IN MERGER TALKS, SOURCES SAY"], [1, "{S} GETS APPROVAL FOR NEW PRODUCT LINE"],
    [-1, "{S} CUTS OUTLOOK ON WEAK DEMAND"], [-1, "REGULATOR OPENS PROBE INTO {S}"], [-1, "{S} HALTS OUTPUT AFTER PLANT FAILURE"],
    [-1, "{S} DOWNGRADED TO SELL"], [-1, "{S} CHIEF EXECUTIVE STEPS DOWN"], [-1, "{S} RECALLS FLAGSHIP PRODUCT"],
    [2, "{K} RALLIES AS RATES EASE"], [-2, "{K} SLIDES ON SUPPLY FEARS"], [2, "{K} JUMPS ON STIMULUS PLAN"], [-2, "{K} HIT BY NEW TARIFFS"]
];

class Market {
    constructor(seed) {
        const r = this.r = rng(seed || 11);
        this.gauss = () => r() + r() + r() + r() - 2;
        this.ticks = 0;
        this.quiet = true;
        this.mkt = 0;
        this.sectors = SECTORS.map((name, id) => ({ name, id, dir: ICO[id], f: 0, change: 0, count: 0 }));
        this.tickers = [];
        const cons = "BCDFGHKLMNPRSTVXZ", vow = "AEIOU", used = new Set();
        for (let i = 0; i < TICKERS; i++) {
            // A Fibonacci sphere: the tickers of a sector are the ones nearest to its center
            const y = 1 - (i + 0.5) / (TICKERS / 2), rad = Math.sqrt(1 - y * y), a = i * 2.39996323;
            const dir = [Math.cos(a) * rad, y, Math.sin(a) * rad];
            let sector = 0, bd = -2;
            ICO.forEach((c, k) => { const d = V3.dot(c, dir); if (d > bd) { bd = d; sector = k; } });
            let sym;
            do {
                const n = r() < 0.45 ? 3 : 4;
                sym = "";
                for (let k = 0; k < n; k++) { const set = k % 2 == (n == 3 ? 1 : 0) ? vow : cons; sym += set[Math.floor(r() * set.length)]; }
            } while (used.has(sym));
            used.add(sym);
            const price = 8 + Math.pow(r(), 2) * 600;
            this.tickers.push({ id: i, sym, dir, sector, cap: Math.pow(r(), 3), price, close: price, change: 0, vol: 0.0004 + r() * 0.0008,
                beta: 0.5 + r(), act: 0, flash: 0, shock: 0, volume: 0 });
            this.sectors[sector].count++;
        }
        this.index = { base: 4200, change: 0, value: 4200 };
        this.breadth = { up: 0, down: 0, act: 0 };
        this.book = { size: new Float32Array(LEVELS), rows: new Float32Array(BOOK_W * BOOK_D * 4), walls: [], tape: [], v: 0, view: 0 };
        this.candles = [];
        this.candleShift = 0;
        this.closes = [];
        for (let i = 0; i < 1500; i++) this.tick();
        let big = this.tickers[0];
        for (const t of this.tickers) if (t.cap > big.cap) big = t;
        this.setFocus(big);
        this.quiet = false;
    }

    emit(type, detail) { return this.quiet ? null : Helios.emit(type, detail); }

    /* ------------------------------------------------------------------------------------- All the tickers */
    tick() {
        const g = this.gauss, r = this.r;
        this.ticks++;
        this.mkt = this.mkt * 0.9 + g() * 0.00004;
        for (const s of this.sectors) s.f = s.f * 0.92 + g() * 0.00005;
        for (const t of this.tickers) {
            t.flash *= 0.7;
            if (t == this.focus) continue;
            const ret = t.beta * this.mkt + this.sectors[t.sector].f + g() * t.vol + t.shock - t.change * 0.001;
            t.shock *= 0.86;
            t.price *= 1 + ret;
            t.change = t.price / t.close - 1;
            t.act += (Math.min(1, Math.abs(ret) / (t.vol * 2.4)) - t.act) * 0.05;
        }
        // Prints: a few tickers trade at each tick
        for (let k = 0; k < 12; k++) {
            const t = this.tickers[Math.floor(r() * TICKERS)];
            t.flash = 1;
            t.act = Math.min(1, t.act + 0.12);
            t.volume += 1;
        }
        if (this.focus) this.tickFocus();
        if (this.ticks % 10 == 0) this.measure();
    }

    measure() {
        let up = 0, down = 0, w = 0, sum = 0, act = 0;
        for (const s of this.sectors) s.change = 0;
        for (const t of this.tickers) {
            if (t.change > 0) up++; else down++;
            const c = 0.05 + t.cap;
            w += c;
            sum += c * t.change;
            act += t.act;
            this.sectors[t.sector].change += t.change;
        }
        for (const s of this.sectors) s.change /= s.count;
        this.index.change = sum / w;
        this.index.value = this.index.base * (1 + sum / w);
        this.breadth = { up, down, act: act / TICKERS };
    }
    // The n tickers that gained (dir 1) or lost (dir -1) the most
    movers(n, dir) { return this.tickers.slice().sort((a, b) => (b.change - a.change) * dir).slice(0, n); }

    /* ------------------------------------------------------------------------------- The ticker in focus */
    setFocus(t) {
        const b = this.book, g = this.gauss, r = this.r, quiet = this.quiet;
        this.quiet = true;
        this.focus = t;
        b.tick = t.price * 0.0005;
        b.L0 = Math.round(t.price / b.tick) - LEVELS / 2;
        b.win = Math.round(t.price / b.tick);
        b.view = b.win;
        b.v = 0;
        b.walls = [];
        b.tape = [];
        b.rows.fill(0);
        for (let i = 0; i < LEVELS; i++) b.size[i] = this.levelTarget(i + b.L0, t.price / b.tick);
        // Candles: a history walked backwards from the price, then 160 ticks of the real thing to fill the book
        this.candles = [];
        let c = t.price, trend = g() * 0.002;
        const sd = Math.max(t.vol, 0.0007) * 6.5;
        for (let k = 0; k < CANDLES; k++) {
            if (r() < 0.12) trend = g() * 0.003;
            const o = c / (1 + g() * sd + trend);
            const h = Math.max(o, c) * (1 + Math.abs(g()) * sd * 0.5), l = Math.min(o, c) * (1 - Math.abs(g()) * sd * 0.5);
            this.candles.unshift({ o, h, l, c, v: 0.25 + r() * 0.5 + Math.abs(c / o - 1) / sd * 0.12 });
            c = o;
        }
        this.candles.push({ o: t.price, h: t.price, l: t.price, c: t.price, v: 0, n: 0 });
        this.candles.shift();
        for (let i = 0; i < BOOK_D; i++) this.tickFocus();
        this.candleShift = 0;
        this.quiet = quiet;
        this.emit("focus", { sym: t.sym, sector: SECTORS[t.sector], price: t.price });
    }

    // What a price level holds when it is left alone: less near the touch, more on round prices
    levelTarget(L, mid) {
        const d = Math.abs(L - mid);
        const h = Math.sin(L * 127.1) * 43758.5453, noise = 0.55 + 0.9 * (h - Math.floor(h));
        let s = (0.25 + 1 - Math.exp(-d / 5)) * noise * (L % 50 == 0 ? 3 : L % 10 == 0 ? 1.8 : 1);
        return s * smooth(0.3, 1.6, d);
    }

    tickFocus() {
        const f = this.focus, b = this.book, g = this.gauss, r = this.r, vol = Math.max(f.vol, 0.0007);
        let mid = f.price / b.tick;
        // The price: a walk with momentum, held by the walls it comes near
        b.v = b.v * 0.86 + g() * vol * 0.26 + (this.mkt * f.beta + this.sectors[f.sector].f) * 0.2 + f.shock * 0.14 - f.change * 0.00005;
        f.shock *= 0.86;
        for (let i = b.walls.length - 1; i >= 0; i--) {
            const w = b.walls[i], d = w.level - mid;
            w.life -= TICK;
            if (Math.abs(d) < 5 && Math.sign(d) == Math.sign(b.v)) b.v *= 0.55 + 0.09 * Math.abs(d);
            if (Math.abs(d) < 1.6) {
                // The price is at the wall: it is eaten, print after print
                w.size -= 0.25 + r() * 0.5;
                if (w.size <= 0.5) {
                    this.emit("wall:break", { side: w.side > 0 ? "ask" : "bid", price: w.level * b.tick, size: w.size0 });
                    b.v += w.side * vol * 1.6;
                    b.walls.splice(i, 1);
                    continue;
                }
            }
            if (w.life <= 0) b.walls.splice(i, 1);
        }
        if (b.walls.length < 5 && r() < 0.014) {
            const side = r() < 0.5 ? -1 : 1, level = Math.round(mid + side * (9 + r() * 32)), size = 6 + r() * 10;
            b.walls.push({ side, level, size, size0: size, life: 7 + r() * 16 });
            this.emit("wall", { side: side > 0 ? "ask" : "bid", price: level * b.tick, size });
        }
        f.price *= 1 + b.v;
        f.change = f.price / f.close - 1;
        f.act += (Math.min(1, Math.abs(b.v) / (vol * 0.8)) - f.act) * 0.05;
        mid = f.price / b.tick;

        // The window of prices follows, by whole levels: the history moves with it
        if (Math.abs(mid - b.win) > 26) this.recenter(Math.round(mid - b.win));
        if (b.win - BOOK_W < b.L0 + 8 || b.win + BOOK_W > b.L0 + LEVELS - 8) return this.setFocus(f);

        // The levels of the window relax towards what they hold; the walls add theirs
        const first = b.win - BOOK_W / 2, row = b.rows;
        row.copyWithin(BOOK_W * 4, 0, BOOK_W * 4 * (BOOK_D - 1));
        for (let i = -16; i < BOOK_W + 16; i++) {
            const L = first + i, k = L - b.L0;
            let target = this.levelTarget(L, mid);
            for (const w of b.walls) { const d = Math.abs(w.level - L); if (d < 2) target += w.size * (d == 0 ? 1 : 0.35); }
            b.size[k] += (target - b.size[k]) * 0.16 + g() * 0.02;
            if (b.size[k] < 0) b.size[k] = 0;
            if (Math.abs(L - mid) < 0.5) b.size[k] *= 0.4;
        }
        // The row of now: what is to cross to reach each price (the depth), the size of the level, where the mid is
        const top = Math.floor(mid);
        let cum = 0;
        for (let L = top; L >= first; L--) {
            const i = L - first, s = b.size[L - b.L0];
            cum += s;
            if (i < BOOK_W) { row[i * 4] = Math.pow(cum / 80, 0.82); row[i * 4 + 1] = s / 10; row[i * 4 + 2] = L - mid; row[i * 4 + 3] = 0; }
        }
        cum = 0;
        for (let L = top + 1; L < first + BOOK_W; L++) {
            const i = L - first, s = b.size[L - b.L0];
            cum += s;
            if (i >= 0) { row[i * 4] = Math.pow(cum / 80, 0.82); row[i * 4 + 1] = s / 10; row[i * 4 + 2] = L - mid; row[i * 4 + 3] = 0; }
        }
        // Prints
        const last = this.candles[this.candles.length - 1];
        const n = r() < 0.55 ? 1 : r() < 0.5 ? 0 : 2;
        for (let k = 0; k < n; k++) {
            const side = r() < 0.5 + clamp(b.v / vol, -0.4, 0.4) ? 1 : -1, size = Math.exp(g() * 1.5) * 1.2;
            const i = clamp(top + (side > 0 ? 1 : 0) - first, 0, BOOK_W - 1);
            row[i * 4 + 3] = Math.min(1, row[i * 4 + 3] + size / 7);
            last.v += size * 0.02;
            f.volume += size;
            b.tape.unshift({ price: f.price * (1 + side * 0.00025), size, side, tick: this.ticks });
            if (b.tape.length > 12) b.tape.pop();
            if (size > 7) this.emit("trade", { side: side > 0 ? "buy" : "sell", size, price: f.price });
        }
        f.flash = n ? 1 : f.flash;

        // Candles
        last.c = f.price;
        last.h = Math.max(last.h, f.price);
        last.l = Math.min(last.l, f.price);
        if (++last.n >= CANDLE_TICKS) {
            this.emit("candle", { up: last.c >= last.o, open: last.o, close: last.c, volume: last.v });
            this.candles.push({ o: f.price, h: f.price, l: f.price, c: f.price, v: 0, n: 0 });
            this.candles.shift();
            this.candleShift += 1;
        }
    }

    // Shifts the window by k levels: every row of the history too, the levels that come in get what the edge had
    recenter(k) {
        const b = this.book, row = b.rows, tmp = new Float32Array(BOOK_W * 4);
        for (let z = 0; z < BOOK_D; z++) {
            const o = z * BOOK_W * 4;
            for (let i = 0; i < BOOK_W; i++) {
                const j = clamp(i + k, 0, BOOK_W - 1);
                tmp[i * 4] = row[o + j * 4];
                tmp[i * 4 + 1] = i + k == j ? row[o + j * 4 + 1] : 0;
                tmp[i * 4 + 2] = row[o + j * 4 + 2] - (j - i - k);
                tmp[i * 4 + 3] = i + k == j ? row[o + j * 4 + 3] : 0;
            }
            row.set(tmp, o);
        }
        b.win += k;
    }

    // The best resting orders of a side (1: asks, -1: bids), nearest first: [{ price, size, level }]
    ladder(side, n) {
        const b = this.book, mid = this.focus.price / b.tick, out = [];
        let L = side > 0 ? Math.floor(mid) + 1 : Math.floor(mid);
        for (let i = 0; i < n; i++, L += side) out.push({ level: L, price: L * b.tick, size: b.size[L - b.L0] });
        return out;
    }

    /* --------------------------------------------------------------------------------------------- News */
    news() {
        const r = this.r, n = NEWS[Math.floor(r() * NEWS.length)], strong = 0.02 + r() * 0.05;
        let t = this.tickers[Math.floor(r() * TICKERS)];
        if (r() < 0.2 && this.focus) t = this.focus;
        const sector = this.sectors[t.sector], impact = Math.sign(n[0]) * strong;
        const text = n[1].replace("{S}", t.sym).replace("{K}", sector.name).replace("{N}", (1 + Math.floor(r() * 9)).toString());
        if (Math.abs(n[0]) == 2) {
            for (const o of this.tickers) if (o.sector == t.sector) o.shock += impact * 0.14 * (0.3 + 0.5 * r());
        } else {
            t.shock += impact * 0.14;
            t.act = 1;
        }
        return this.emit("news", { sym: Math.abs(n[0]) == 2 ? sector.name : t.sym, ticker: t.id, sector: sector.name, wide: Math.abs(n[0]) == 2, impact, text });
    }
}
