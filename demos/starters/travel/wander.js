/*
    Wander : a travel booking app. Everything that isn't a kit component is a
    single painted canvas : the range calendar, the guest counter, the results
    list, the procedural map with its price pins and the seat map.
*/
(function() {
    const DAY = 86400000;
    const CITIES = [
        { name: "Lisbon", country: "Portugal", base: 96, seed: 11 },
        { name: "Kyoto", country: "Japan", base: 140, seed: 23 },
        { name: "Reykjavik", country: "Iceland", base: 160, seed: 37 },
        { name: "Marrakesh", country: "Morocco", base: 70, seed: 41 },
        { name: "Valparaiso", country: "Chile", base: 82, seed: 53 },
        { name: "Copenhagen", country: "Denmark", base: 175, seed: 61 },
        { name: "Hanoi", country: "Vietnam", base: 48, seed: 71 },
        { name: "Cape Town", country: "South Africa", base: 88, seed: 83 }
    ];
    const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    const parse = (s) => { const p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); };
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const short = (s) => { const d = parse(s); return MONTHS[d.getMonth()].slice(0, 3) + " " + d.getDate(); };
    const money = (n) => "$" + Math.round(n).toLocaleString("en-US");

    /* The state shared by the panes */
    const W = window.Wander = {
        city: CITIES[0], start: "", end: "", adults: 2, children: 0, rooms: 1,
        minPrice: 0, maxPrice: 400, free: false, hotel: null, seats: [], listeners: [],
        on(fn) { this.listeners.push(fn); },
        changed(what) { for (const fn of this.listeners) fn(what); },
        nights() { return this.start && this.end ? Math.max(1, Math.round((parse(this.end) - parse(this.start)) / DAY)) : 0; },
        guests() { return this.adults + this.children; },
        /* 24 hotels around the city centre, the same ones for a destination */
        hotels(city) {
            const r = rng(city.seed * 7919), out = [];
            const names = ["Casa", "Maison", "Hotel", "Villa", "Lodge", "House", "Atelier", "Palace"];
            const tags = ["Garden", "Harbor", "Old Town", "Rooftop", "Courtyard", "Riverside", "Lantern", "Moss"];
            for (let i = 0; i < 24; i++) {
                const a = r() * 6.283, d = Math.sqrt(r()) * 0.4;
                out.push({
                    id: i, name: names[Math.floor(r() * 8)] + " " + tags[Math.floor(r() * 8)],
                    price: Math.round(city.base * (0.5 + r() * 1.7) / 5) * 5,
                    rating: Math.round((3.8 + r() * 1.2) * 10) / 10, reviews: 40 + Math.floor(r() * 900),
                    free: r() > 0.45, x: 0.5 + Math.cos(a) * d * 1.2, y: 0.5 + Math.sin(a) * d * 0.9, hue: Math.floor(r() * 360)
                });
            }
            return out;
        },
        visible() {
            return this.hotels(this.city).filter((h) => h.price >= this.minPrice && h.price <= this.maxPrice && (!this.free || h.free));
        },
        stayTotal() { return this.hotel ? this.hotel.price * this.nights() * this.rooms : 0; },
        flightFare() { return Math.round(this.city.base * 2.2 + 90) * (this.adults + this.children * 0.75); },
        seatFee(s) { return s.exit ? 35 : s.row <= 4 ? 25 : (s.col === "A" || s.col === "F") ? 12 : 0; },
        seatTotal() { return this.seats.reduce((a, s) => a + this.seatFee(s), 0); },
        taxes() { return Math.round((this.flightFare() + this.seatTotal() + this.stayTotal()) * 0.12); },
        total() { return this.flightFare() + this.seatTotal() + this.stayTotal() + this.taxes(); }
    };
    W.CITIES = CITIES; W.money = money; W.short = short; W.iso = iso;

    const setFont = (ctx, size, strong) => UI.setFont(ctx, { fontSize: size, fontFamily: strong ? UI.theme.fontFamilyStrong : UI.theme.fontFamily });
    const text = (ctx, s, x, y, color, size, strong, align) => {
        setFont(ctx, size, strong); ctx.fillStyle = color; ctx.textBaseline = "middle"; ctx.textAlign = align || "left"; ctx.fillText(s, x, y);
    };
    const place = (el, w, h) => { el.style.width = w; el.style.height = h; };

    /* ---- the date range : two months, a start then an end */
    class Range extends UI.Component {
        get interactive() { return true; }
        constructor(a) {
            super(a);
            const n = new Date(); this.month = new Date(n.getFullYear(), n.getMonth(), 1);
            this.picking = false; this.hit = [];
            place(this, 600, 330);
        }
        paint(ctx, w, h) {
            const t = UI.theme; this.hit = [];
            text(ctx, "Prev", 16, 22, t.mutedForeground, 13);
            text(ctx, "Next", w - 16, 22, t.mutedForeground, 13, false, "right");
            this.hit.push({ x: 0, y: 0, w: 80, h: 44, nav: -1 }, { x: w - 80, y: 0, w: 80, h: 44, nav: 1 });
            const today = iso(new Date());
            for (let k = 0; k < 2; k++) {
                const m = new Date(this.month.getFullYear(), this.month.getMonth() + k, 1);
                const ox = 20 + k * 292;
                text(ctx, MONTHS[m.getMonth()] + " " + m.getFullYear(), ox + 126, 22, t.foreground, 15, true, "center");
                "MTWTFSS".split("").forEach((c, i) => text(ctx, c, ox + i * 36 + 18, 56, t.mutedForeground, 12, false, "center"));
                const lead = (m.getDay() + 6) % 7, days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
                for (let d = 1; d <= days; d++) {
                    const idx = lead + d - 1, cx = ox + (idx % 7) * 36, cy = 76 + Math.floor(idx / 7) * 40;
                    const s = iso(new Date(m.getFullYear(), m.getMonth(), d)), past = s < today;
                    const edge = s === W.start || s === W.end, mid = W.start && W.end && s > W.start && s < W.end;
                    if (mid || (edge && W.start && W.end)) {
                        ctx.fillStyle = UI.alpha(t.primary, 0.16);
                        const l = s === W.start ? cx + 18 : cx, r = s === W.end ? cx + 18 : cx + 36;
                        ctx.fillRect(l, cy + 2, r - l, 32);
                    }
                    if (edge) { ctx.fillStyle = t.primary; ctx.beginPath(); ctx.arc(cx + 18, cy + 18, 16, 0, 6.283); ctx.fill(); }
                    text(ctx, String(d), cx + 18, cy + 18, edge ? t.primaryForeground : past ? UI.alpha(t.foreground, 0.3) : t.foreground, 13, edge, "center");
                    if (!past) this.hit.push({ x: cx, y: cy, w: 36, h: 36, date: s });
                }
            }
            text(ctx, W.start ? (W.end ? short(W.start) + " - " + short(W.end) + "  (" + W.nights() + " nights)" : "Pick the check-out day") : "Pick the check-in day", 20, h - 18, t.mutedForeground, 13);
        }
        onPointerDown(e) {
            const h = this.hit.find((q) => e.layerX >= q.x && e.layerX < q.x + q.w && e.layerY >= q.y && e.layerY < q.y + q.h);
            if (!h) return;
            if (h.nav) { this.month = new Date(this.month.getFullYear(), this.month.getMonth() + h.nav, 1); }
            else if (!W.start || W.end || h.date <= W.start) { W.start = h.date; W.end = ""; }
            else { W.end = h.date; }
            this.requestPaint(); W.changed("dates");
            if (h.date && W.end) this.emit("done", {});
        }
    }

    /* ---- guests : three counters */
    class Counter extends UI.Component {
        get interactive() { return true; }
        constructor(a) { super(a); place(this, 260, 168); this.rows = [["adults", "Adults", "Age 13 or more", 1, 8], ["children", "Children", "Under 13", 0, 6], ["rooms", "Rooms", "", 1, 4]]; }
        paint(ctx, w, h) {
            const t = UI.theme;
            this.rows.forEach((r, i) => {
                const y = 14 + i * 50;
                text(ctx, r[1], 16, y + 14, t.foreground, 14, true);
                if (r[2]) text(ctx, r[2], 16, y + 32, t.mutedForeground, 11);
                [[w - 112, "-"], [w - 40, "+"]].forEach((b, k) => {
                    const on = k ? W[r[0]] < r[4] : W[r[0]] > r[3];
                    ctx.strokeStyle = on ? t.border : UI.alpha(t.border, 0.4); ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.arc(b[0] + 14, y + 22, 14, 0, 6.283); ctx.stroke();
                    text(ctx, b[1], b[0] + 14, y + 22, on ? t.foreground : UI.alpha(t.foreground, 0.3), 16, true, "center");
                });
                text(ctx, String(W[r[0]]), w - 62, y + 22, t.foreground, 15, true, "center");
            });
        }
        onPointerDown(e) {
            this.rows.forEach((r, i) => {
                const y = 14 + i * 50;
                if (e.layerY < y || e.layerY > y + 44) return;
                const d = e.layerX >= this.getDimensions().width - 126 && e.layerX < this.getDimensions().width - 82 ? -1 : e.layerX >= this.getDimensions().width - 54 ? 1 : 0;
                if (d) W[r[0]] = Math.max(r[3], Math.min(r[4], W[r[0]] + d));
            });
            this.requestPaint(); W.changed("guests");
        }
    }

    /* ---- the results list */
    class Results extends UI.Component {
        get interactive() { return true; }
        constructor(a) {
            super(a);
            this.offset = 0; this._h = 500; this.list = [];
            this.scrollableY = true;
            this.on("scroll", (e) => { this.scrollTop = 0; this.scrollBy(-(e.relY || 0)); });
            this.style.flexGrow = 1; this.style.flexShrink = 1; this.style.flexBasis = 0;
            W.on((what) => { if (what === "filters" || what === "city") { this.offset = 0; this.requestPaint(); } else if (what === "hotel") this.requestPaint(); });
        }
        scrollBy(dy) { this.offset = Math.max(0, Math.min(Math.max(0, this.list.length * 112 - this._h + 8), this.offset + dy)); this.requestPaint(); }
        paint(ctx, w, h) {
            const t = UI.theme; this._h = h; this.list = W.visible();
            if (!this.list.length) { text(ctx, "No stay in this price range", w / 2, 80, t.mutedForeground, 14, false, "center"); return; }
            this.list.forEach((s, i) => {
                const y = 4 + i * 112 - this.offset;
                if (y > h || y + 104 < 0) return;
                const sel = W.hotel && W.hotel.id === s.id;
                ctx.fillStyle = sel ? UI.alpha(t.primary, 0.08) : t.card; ctx.fillRect(4, y, w - 8, 104, 12);
                ctx.strokeStyle = sel ? t.primary : t.border; ctx.lineWidth = sel ? 2 : 1; ctx.strokeRect(4, y, w - 8, 104, 12);
                /* the photo : a gradient sky over hills */
                const g = ctx.createLinearGradient(0, y, 0, y + 104);
                g.addColorStop(0, "hsl(" + s.hue + ", 70, 72)"); g.addColorStop(1, "hsl(" + ((s.hue + 40) % 360) + ", 55, 42)");
                ctx.save(); ctx.beginPath(); ctx.rect(14, y + 10, 128, 84); ctx.clip();
                ctx.fillStyle = g; ctx.fillRect(14, y + 10, 128, 84);
                ctx.fillStyle = "rgba(255,255,255,0.35)"; ctx.beginPath(); ctx.arc(110, y + 36, 11, 0, 6.283); ctx.fill();
                ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.beginPath(); ctx.moveTo(14, y + 94); ctx.lineTo(60, y + 52); ctx.lineTo(100, y + 94); ctx.fill();
                ctx.restore();
                text(ctx, s.name, 158, y + 26, t.foreground, 16, true);
                text(ctx, W.city.name + ", " + W.city.country, 158, y + 48, t.mutedForeground, 12);
                text(ctx, s.rating.toFixed(1) + "  (" + s.reviews + " reviews)", 158, y + 70, t.foreground, 12);
                if (s.free) text(ctx, "Free cancellation", 158, y + 90, "#16a34a", 12);
                text(ctx, money(s.price), w - 22, y + 36, t.foreground, 22, true, "right");
                text(ctx, "per night", w - 22, y + 58, t.mutedForeground, 11, false, "right");
                if (W.nights()) text(ctx, money(s.price * W.nights() * W.rooms) + " total", w - 22, y + 80, t.mutedForeground, 12, false, "right");
            });
        }
        onPointerDown(e) {
            const i = Math.floor((e.layerY + this.offset - 4) / 112);
            if (this.list[i]) { W.hotel = this.list[i]; W.changed("hotel"); }
        }
    }

    /* ---- the map : coast, river, parks and streets from the seed of the city */
    class MapPane extends UI.Component {
        get interactive() { return true; }
        constructor(a) { super(a); this.pins = []; this.style.width = 420; W.on(() => this.requestPaint()); }
        paint(ctx, w, h) {
            const t = UI.theme, r = rng(W.city.seed);
            const dark = t.background < "#888888" || (UI.parseColor && false);
            ctx.fillStyle = UI.mix(t.background, t.mutedForeground, 0.08); ctx.fillRect(0, 0, w, h);
            /* water : a bay on one side and a river */
            ctx.fillStyle = "rgba(96,165,250,0.35)";
            ctx.beginPath(); ctx.moveTo(0, h * (0.62 + r() * 0.2));
            for (let x = 0; x <= w; x += 20) ctx.lineTo(x, h * 0.78 + Math.sin(x / 55 + W.city.seed) * 24 + x * 0.12);
            ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.fill();
            ctx.strokeStyle = "rgba(96,165,250,0.5)"; ctx.lineWidth = 12; ctx.beginPath();
            const rx = w * (0.3 + r() * 0.3); ctx.moveTo(rx, 0);
            for (let y = 0; y <= h * 0.8; y += 16) ctx.lineTo(rx + Math.sin(y / 60 + W.city.seed) * 40, y); ctx.stroke();
            /* parks */
            ctx.fillStyle = "rgba(74,200,120,0.28)";
            for (let i = 0; i < 4; i++) ctx.fillRect(r() * (w - 90), r() * h * 0.6, 50 + r() * 60, 40 + r() * 50, 14);
            /* streets */
            ctx.strokeStyle = UI.alpha(t.foreground, 0.1); ctx.lineWidth = 3; ctx.beginPath();
            for (let i = 0; i < 9; i++) { const a = r() * h * 0.7; ctx.moveTo(0, a); ctx.lineTo(w, a + (r() - 0.5) * 160); const b = r() * w; ctx.moveTo(b, 0); ctx.lineTo(b + (r() - 0.5) * 140, h); }
            ctx.stroke();
            /* pins, the cheapest ones first so the selected is on top */
            const list = W.visible().sort((a, b) => b.price - a.price);
            this.pins = [];
            setFont(ctx, 12, true);
            for (const s of list.concat(W.hotel ? [W.hotel] : [])) {
                const sel = W.hotel && W.hotel.id === s.id, label = money(s.price);
                const pw = UI.measureText(label, { fontSize: 12, fontFamily: t.fontFamilyStrong }) + 18;
                const px = 24 + s.x * (w - 48), py = 30 + s.y * (h - 70);
                ctx.fillStyle = sel ? t.primary : t.card; ctx.strokeStyle = sel ? t.primary : t.border; ctx.lineWidth = 1;
                ctx.fillRect(px - pw / 2, py - 13, pw, 26, 13); ctx.strokeRect(px - pw / 2, py - 13, pw, 26, 13);
                text(ctx, label, px, py, sel ? t.primaryForeground : t.foreground, 12, true, "center");
                this.pins.push({ s, x: px - pw / 2, y: py - 13, w: pw, h: 26 });
            }
            text(ctx, W.city.name, 14, 18, t.mutedForeground, 12, true);
        }
        onPointerDown(e) {
            for (let i = this.pins.length - 1; i >= 0; i--) {
                const p = this.pins[i];
                if (e.layerX >= p.x && e.layerX < p.x + p.w && e.layerY >= p.y && e.layerY < p.y + p.h) { W.hotel = p.s; W.changed("hotel"); return; }
            }
        }
    }

    /* ---- the seat map : 3 + 3, an aisle, two exit rows, some seats taken */
    const ROWS = 30, COLS = ["A", "B", "C", "D", "E", "F"], EXITS = [12, 13];
    class Seats extends UI.Component {
        get interactive() { return true; }
        constructor(a) {
            super(a);
            this.offset = 0; this._h = 600; this.hit = [];
            this.scrollableY = true;
            this.on("scroll", (e) => { this.scrollTop = 0; this.scrollBy(-(e.relY || 0)); });
            const r = rng(2026); this.taken = new Set();
            for (let row = 1; row <= ROWS; row++) for (const c of COLS) if (r() < 0.38) this.taken.add(row + c);
            this.style.width = 380; this.style.flexGrow = 0; this.style.flexShrink = 0;
        }
        scrollBy(dy) { this.offset = Math.max(0, Math.min(ROWS * 36 + 120 - this._h, this.offset + dy)); this.requestPaint(); }
        seat(row, col) { return { row, col, exit: EXITS.includes(row), id: row + col }; }
        paint(ctx, w, h) {
            const t = UI.theme; this._h = h; this.hit = [];
            ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
            /* the fuselage */
            ctx.fillStyle = UI.mix(t.card, t.mutedForeground, 0.06); ctx.fillRect(40, -this.offset + 20, w - 80, ROWS * 36 + 160, 90);
            text(ctx, "FRONT", w / 2, 50 - this.offset, t.mutedForeground, 11, true, "center");
            for (let row = 1; row <= ROWS; row++) {
                const y = 90 + (row - 1) * 36 - this.offset + (row > 13 ? 0 : 0);
                if (y < -30 || y > h) continue;
                text(ctx, String(row), w / 2, y + 14, t.mutedForeground, 11, false, "center");
                if (EXITS.includes(row)) text(ctx, "EXIT", row === 12 ? 20 : w - 20, y + 14, "#ef4444", 10, true, "center");
                COLS.forEach((c, i) => {
                    const x = i < 3 ? 70 + i * 40 : w - 70 - (5 - i) * 40 - 28;
                    const id = row + c, taken = this.taken.has(id), sel = W.seats.some((s) => s.id === id);
                    ctx.fillStyle = taken ? UI.alpha(t.mutedForeground, 0.25) : sel ? t.primary : EXITS.includes(row) ? "rgba(34,197,94,0.28)" : UI.alpha(t.primary, 0.1);
                    ctx.fillRect(x, y, 30, 28, 7);
                    if (!sel && !taken) { ctx.strokeStyle = EXITS.includes(row) ? "#22c55e" : UI.alpha(t.primary, 0.4); ctx.lineWidth = 1; ctx.strokeRect(x, y, 30, 28, 7); }
                    text(ctx, taken ? "x" : c, x + 15, y + 14, sel ? t.primaryForeground : taken ? UI.alpha(t.foreground, 0.3) : t.foreground, 11, sel, "center");
                    if (!taken) this.hit.push({ x, y, w: 30, h: 28, s: this.seat(row, c) });
                });
            }
            ctx.restore();
        }
        onPointerDown(e) {
            const q = this.hit.find((p) => e.layerX >= p.x && e.layerX < p.x + p.w && e.layerY >= p.y && e.layerY < p.y + p.h);
            if (!q) return;
            const i = W.seats.findIndex((s) => s.id === q.s.id);
            if (i >= 0) W.seats.splice(i, 1);
            else { W.seats.push(q.s); while (W.seats.length > W.guests()) W.seats.shift(); }
            this.requestPaint(); W.changed("seats");
        }
    }

    /* ---- the fare summary, repainted when anything it shows changes */
    class Fare extends UI.Component {
        constructor(a) { super(a); place(this, 300, 330); W.on(() => this.requestPaint()); }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.card; ctx.fillRect(0, 0, w, h, 14); ctx.strokeStyle = t.border; ctx.lineWidth = 1; ctx.strokeRect(0, 0, w, h, 14);
            text(ctx, "Fare summary", 18, 26, t.foreground, 16, true);
            const g = W.guests(), rows = [
                ["Flight x" + g, money(W.flightFare())],
                ["Seats (" + (W.seats.length ? W.seats.map((s) => s.id).join(", ") : "none") + ")", money(W.seatTotal())],
                [W.hotel ? W.hotel.name + " x" + W.nights() + "n" : "No stay chosen", money(W.stayTotal())],
                ["Taxes and fees", money(W.taxes())]
            ];
            rows.forEach((r, i) => { text(ctx, r[0], 18, 66 + i * 32, t.mutedForeground, 13); text(ctx, r[1], w - 18, 66 + i * 32, t.foreground, 13, false, "right"); });
            ctx.fillStyle = t.border; ctx.fillRect(18, 206, w - 36, 1);
            text(ctx, "Total", 18, 236, t.foreground, 16, true); text(ctx, money(W.total()), w - 18, 236, t.foreground, 22, true, "right");
            const need = W.guests() - W.seats.length;
            text(ctx, need > 0 ? "Choose " + need + " more seat" + (need > 1 ? "s" : "") : "All seats chosen", 18, 280, need > 0 ? "#f59e0b" : "#16a34a", 12, true);
        }
    }

    UI.define("wander-fare", Fare);
    UI.define("wander-range", Range);
    UI.define("wander-counter", Counter);
    UI.define("wander-results", Results);
    UI.define("wander-map", MapPane);
    UI.define("wander-seats", Seats);
})();
