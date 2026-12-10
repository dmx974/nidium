/*
 * Meridian Exchange: the 2D layers. The glass panels, cards, overlay and station bar are the ones of Helios
 * Command (../command-3d/hud.js); this adds what a trading floor has: the tape that runs under the top bar (one
 * long canvas painted twice a second and moved by its translateX), and the news, glass cards that fly in from
 * their ticker on the sphere and stack on the left.
 */
"use strict";

const MC = { up: "#3dfb9e", down: "#ff4d5e", flat: "rgba(200,240,250,0.92)" };
const sign = (v) => (v >= 0 ? "+" : "-");
const pct = (v) => sign(v) + Math.abs(v * 100).toFixed(2) + " %";
const money = (v) => (v >= 1000 ? v.toFixed(1) : v >= 100 ? v.toFixed(2) : v.toFixed(3));
const tone = (v) => (v > 0.0002 ? MC.up : v < -0.0002 ? MC.down : MC.flat);

/* The tape: the largest tickers, their price and change, running to the left */
class Tape {
    constructor(parent, market) {
        this.market = market;
        this.list = market.tickers.slice().sort((a, b) => b.cap - a.cap).slice(0, 40);
        this.item = 138;
        this.first = 0;
        this.canvas = new Canvas(16, 22);
        Object.assign(this.canvas, { position: "relative", left: 0, top: 44, pointerEvents: false });
        parent.add(this.canvas);
        this.ctx = this.canvas.getContext("2d");
        this.ctx.fontFamily = HC.font;
        this.x = 0;
        this.next = 0;
    }
    resize(W) {
        this.count = Math.ceil(W / this.item) + 2;
        this.canvas.width = this.count * this.item;
        this.next = 0;
    }
    paint() {
        const ctx = this.ctx, w = this.count * this.item;
        ctx.clearRect(0, 0, w, 22);
        ctx.fillStyle = "rgba(0,8,14,0.55)";
        ctx.fillRect(0, 0, w, 22);
        for (let i = 0; i < this.count; i++) {
            const t = this.list[(this.first + i) % this.list.length], x = i * this.item, col = tone(t.change);
            htext(ctx, t.sym, x + 8, 11, 11, HC.hi);
            htext(ctx, money(t.price), x + 46, 11, 10, HC.text);
            htext(ctx, sign(t.change) + Math.abs(t.change * 100).toFixed(2), x + 128, 11, 10, col, "right");
            ctx.fillStyle = HC.dimLine;
            ctx.fillRect(x + this.item - 1, 5, 1, 12);
        }
    }
    tick(t, dt) {
        this.x += dt * 42;
        // An item left the window: the list starts one further, the canvas comes back by one item
        if (this.x >= this.item) { this.x -= this.item; this.first++; this.next = 0; }
        if (t > this.next) { this.next = t + 0.5; this.paint(); }
        this.canvas.translateX = -this.x;
    }
}

/* The news: a pool of glass cards. The newest comes from its ticker, the others move down, the last one fades */
class NewsStack {
    constructor(parent, n, x, y) {
        this.x = x;
        this.y = y;
        this.step = 64;
        this.cards = [];
        for (let i = 0; i < n + 1; i++) {
            const p = new GlassPanel(parent, 340, 58, { x, y, tone: 0.5 });
            this.cards.push({ panel: p, slot: 99, px: 0, py: 0, vx: 0, vy: 0, scale: 1, e: null, born: -99 });
        }
        this.visible = n;
    }
    // from: where it starts in the window, or null (it then comes from the right)
    push(e, from, t, W) {
        let c = this.cards[0];
        for (const o of this.cards) { if (o.slot > c.slot) c = o; }
        for (const o of this.cards) o.slot++;
        Object.assign(c, { slot: 0, e, born: t, vx: 0, vy: 0, scale: 0.3 });
        c.px = from ? from[0] - this.x - 170 : W;
        c.py = from ? from[1] - this.y - 29 : 120;
        c.panel.fade = 0;
        c.panel.hot = 1;
        c.panel.title = e.sym;
        c.panel.paint((ctx, w) => {
            htext(ctx, pct(e.impact), w - 12, 16, 11, e.impact > 0 ? MC.up : MC.down, "right");
            // Two lines of 46 characters
            const words = e.text.split(" "), lines = [""];
            for (const s of words) {
                if ((lines[lines.length - 1] + " " + s).length > 46 && lines.length < 2) lines.push(s);
                else lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + s;
            }
            lines.forEach((l, i) => htext(ctx, l, 14, 39 + i * 12, 10, HC.text));
        });
        return c;
    }
    tick(t, dt) {
        for (const c of this.cards) {
            if (!c.e) continue;
            const ty = c.slot * this.step, k = 70, damp = 14;
            c.vx += ((0 - c.px) * k - c.vx * damp) * dt;
            c.vy += ((ty - c.py) * k - c.vy * damp) * dt;
            c.px += c.vx * dt;
            c.py += c.vy * dt;
            c.scale += (1 - c.scale) * (1 - Math.exp(-dt * 6));
            const cv = c.panel.canvas;
            cv.translateX = c.px;
            cv.translateY = c.py;
            cv.scale = c.scale;
            cv.rotate = clamp(c.vx * 0.01, -14, 14);
            c.panel.fadeGoal = c.slot < this.visible ? 1 - c.slot * 0.1 : 0;
            c.panel.tick(t, dt);
        }
    }
    // The card of the latest news, and the middle of its right side in the window
    newest() { return this.cards.find((c) => c.slot == 0 && c.e); }
    corner(c) { return [this.x + c.px + 340 * (0.5 + 0.5 * c.scale), this.y + c.py + 29]; }
}

class Desk {
    constructor(root, room) {
        this.root = root;
        this.room = room;
        const W = room.cam.w, H = room.cam.h, m = room.market;
        this.overlay = new Overlay(root, W, H);
        this.top = new TopBar(root, W, ["MERIDIAN", "EXCHANGE"]);
        this.tape = new Tape(root, m);
        this.news = new NewsStack(root, 5, 16, 80);
        this.gauges = new GlassPanel(root, 340, 128, { title: "MARKET" });
        this.inst = new GlassPanel(root, 340, 236, { title: "INSTRUMENT" });
        this.side = new GlassPanel(root, 340, 236, {});
        this.bar = new StationBar(root, room.stations);
        this.cards = [];
        this.gainers = m.movers(24, 1);
        this.losers = m.movers(24, -1);
        this.hover = null;
        this.candle = -1;
        this.userPick = 0;
        this.tick5 = 0;
        this.n5 = 0;
        this.slide = 0;
        this.shown = "";
        this.nextNews = 3;
        this.lastSwitch = 0;
        this.buildCards();
        this.layout(W, H);

        Helios.on("news", (e) => this.onNews(e));
        Helios.on("wall:break", () => { room.book.flash = 0.5; });
        Helios.on("focus", () => { room.book.flash = 1; this.inst.hot = 1; });
    }

    layout(W, H) {
        this.W = W;
        this.H = H;
        this.overlay.resize(W, H);
        this.top.resize(W);
        this.tape.resize(W);
        this.gauges.moveTo(16, 80 + 5 * 64 + 6);
        this.inst.moveTo(W - 356, 80);
        this.side.moveTo(W - 356, 326);
        this.bar.layout(W, H);
    }

    /* ------------------------------------------------------------------------------------------ The news */
    onNews(e) {
        const R = this.room, t = R.market.tickers[e.ticker], id = R.view.station.id;
        let from = null;
        if ((id == "globe" || id == "floor") && !R.view.flight) {
            const pos = R.sphere.pos(t);
            if (!R.sphere.hidden(pos, R.cam.eye)) from = R.cam.project(pos);
        }
        this.news.push(e, from, R.time, this.W);
        this.newsTicker = t;
        R.sphere.ripple(t);
        if (Math.abs(e.impact) > 0.05) {
            R.post.tint = e.impact > 0 ? [0.1, 1.0, 0.6] : [1.0, 0.15, 0.2];
            R.post.flash = 0.3;
        }
        // Strong news about one company: the desks turn to it, unless somebody chose what they show
        if (!e.wide && Math.abs(e.impact) > 0.042 && R.time > this.userPick && R.time - this.lastSwitch > 24) {
            this.lastSwitch = R.time;
            setTimeout(() => this.focus(t, false), 900);
        }
    }

    focus(t, user) {
        const R = this.room;
        if (t == R.market.focus) return;
        R.market.setFocus(t);
        R.sphere.sel = t.id;
        this.candle = R.candles.sel = -1;
        if (user) this.userPick = R.time + 40;
        Helios.emit("select", { station: R.view.station.id, kind: "ticker", name: t.sym, user: !!user });
    }

    /* ----------------------------------------------------------------------------------------- The cards */
    buildCards() {
        const R = this.room, m = R.market, root = this.root;
        const add = (station, dx, dy, source) => this.cards.push(new Card(root, station, dx, dy, source));
        const ticker = (get, tag) => () => {
            const t = get();
            if (!t) return null;
            const pos = R.sphere.pos(t, 0.02);
            return { pos, key: t.sym, title: t.sym, tag: tag || SECTORS[t.sector], hidden: R.sphere.hidden(pos, R.cam.eye), hot: tag == "IN FOCUS",
                rows: [["LAST", money(t.price)], ["CHANGE", pct(t.change), tone(t.change)], ["SECTOR", SECTORS[t.sector], HC.dim]],
                bar: t.act, color: t.change >= 0 ? MC.up : MC.down };
        };
        add("globe", 80, -130, ticker(() => m.focus, "IN FOCUS"));
        // The best and the worst of the side of the sphere that is seen
        const seen = (list) => list.find((t) => t != m.focus && V3.dot(R.sphere.rotate(t.dir), V3.norm(V3.sub(R.cam.eye, R.sphere.center))) > 0.45);
        add("globe", -300, -60, ticker(() => seen(this.gainers), "TOP GAINER"));
        add("globe", 70, 80, ticker(() => seen(this.losers), "TOP LOSER"));
        add("tape", -250, -120, () => {
            const cs = m.candles, i = this.candle >= 0 && this.candle < cs.length ? this.candle : cs.length - 1, c = cs[i], live = i == cs.length - 1;
            return { pos: R.candles.world(i, c.h, 0), key: live ? "live" : "candle", title: live ? "LIVE CANDLE" : "CANDLE  T-" + (cs.length - 1 - i),
                tag: m.focus.sym, hot: live, rows: [["OPEN", money(c.o)], ["HIGH / LOW", money(c.h) + " / " + money(c.l)], ["CLOSE", money(c.c), c.c >= c.o ? MC.up : MC.down]],
                bar: c.v / 1.6, color: c.c >= c.o ? MC.up : MC.down };
        });
        const wall = (side) => () => {
            let w = null;
            for (const o of m.book.walls) if (o.side == side && (!w || o.size > w.size)) w = o;
            if (!w || Math.abs(w.level - m.book.win) > 60) return null;
            const mid = m.focus.price / m.book.tick, near = Math.abs(w.level - mid);
            return { pos: R.book.world(w.level, 0, R.book.heightAt(w.level) + 0.4), key: side + ":" + w.level, title: side > 0 ? "ASK WALL" : "BID WALL", tag: money(w.level * m.book.tick),
                hot: near < 4, rows: [["RESTING", (w.size * 1.2).toFixed(1) + " K"], ["DISTANCE", near.toFixed(0) + " TICKS"],
                    ["STATE", near < 2 ? "UNDER ATTACK" : "HOLDING", near < 2 ? HC.amber : HC.text]],
                bar: w.size / w.size0, color: side > 0 ? MC.down : MC.up };
        };
        add("book", -290, -150, wall(-1));
        add("book", 80, -150, wall(1));
    }

    /* ------------------------------------------------------------------------------------------- Pointer */
    pickStation(x, y) {
        for (const s of this.room.stations) {
            if (s.id == "floor") continue;
            const p = this.room.cam.project(s.at || s.center);
            if (p && Math.hypot(p[0] - x, p[1] - y) < clamp(14000 / p[2], 50, 150)) return s;
        }
        return null;
    }
    pickCandle(x, y) {
        const R = this.room, cs = R.market.candles;
        let best = -1, bd = 26;
        for (let i = 0; i < cs.length; i++) {
            const p = R.cam.project(R.candles.world(i, (cs[i].o + cs[i].c) / 2, 0));
            if (!p) continue;
            const d = Math.abs(p[0] - x) + Math.max(0, Math.abs(p[1] - y) - 60) * 0.5;
            if (d < bd) { bd = d; best = i; }
        }
        return best;
    }
    onMove(x, y) {
        const R = this.room, id = R.view.station.id;
        const b = this.bar.at(x, y);
        if (b != this.bar.hover) { this.bar.hover = b; this.bar.dirty = true; }
        let h = null;
        if (b < 0 && !R.view.flight) {
            if (id == "globe") {
                const t = R.sphere.pick(R.cam.ray(x, y));
                if (t) h = { kind: "ticker", name: t.sym, ref: t };
            } else if (id == "tape") {
                const i = this.pickCandle(x, y);
                if (i >= 0) h = { kind: "candle", name: "candle " + i, ref: i };
            } else if (id == "floor") {
                const s = this.pickStation(x, y);
                if (s) h = { kind: "station", name: s.name, ref: s };
            }
        }
        if (h && h.name != (this.hover && this.hover.name)) Helios.emit("hover", { station: id, kind: h.kind, name: h.name });
        this.hover = h;
        R.sphere.hover = h && h.kind == "ticker" ? h.ref.id : -1;
    }
    onClick(x, y) {
        const R = this.room, b = this.bar.at(x, y);
        if (b >= 0) {
            Helios.emit("click", { x, y, target: "station", name: R.stations[b].id });
            R.flyTo(R.stations[b].id);
            return;
        }
        this.onMove(x, y);
        const h = this.hover;
        Helios.emit("click", { x, y, target: h ? "object" : "void", name: h ? h.name : undefined });
        if (!h) return;
        if (h.kind == "station") {
            R.flyTo(h.ref.id);
        } else if (h.kind == "ticker") {
            this.focus(h.ref, true);
        } else if (h.kind == "candle") {
            this.candle = R.candles.sel = h.ref;
            Helios.emit("select", { station: "tape", kind: "candle", name: "T-" + (R.market.candles.length - 1 - h.ref), user: true });
        }
    }

    /* ------------------------------------------------------------------------------------------- Panels */
    paintInstrument() {
        const m = this.room.market, f = m.focus, cs = m.candles;
        this.inst.tag = SECTORS[f.sector];
        this.inst.paint((ctx, w, h) => {
            htext(ctx, f.sym, 14, 52, 28, HC.hi);
            htext(ctx, money(f.price), w - 14, 50, 26, tone(f.change), "right");
            htext(ctx, pct(f.change), w - 14, 76, 12, tone(f.change), "right");
            htext(ctx, "CAP RANK  " + (1 + m.tickers.filter((o) => o.cap > f.cap).length), 14, 76, 9, HC.dim);
            let lo = 1e9, hi = 0;
            for (const c of cs) { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); }
            hchart(ctx, 14, 92, w - 28, 74, cs.map((c) => (c.c - lo) / (hi - lo + 1e-9)), tone(f.change), f.change >= 0 ? "rgba(61,251,158,0.22)" : "rgba(255,77,94,0.22)");
            const bid = m.ladder(-1, 1)[0], ask = m.ladder(1, 1)[0];
            const cell = (label, value, x, col) => { htext(ctx, label, x, 186, 9, HC.dim); htext(ctx, value, x, 204, 12, col || HC.text); };
            cell("BID", money(bid.price), 14, MC.up);
            cell("ASK", money(ask.price), 98, MC.down);
            cell("HIGH", money(hi), 182);
            cell("LOW", money(lo), 262);
            hbar(ctx, 14, h - 14, w - 46, 3, f.act, HC.cyan);
        });
    }

    paintSide(id) {
        const m = this.room.market, P = this.side;
        if (id == "book") {
            P.title = "ORDER LADDER";
            P.tag = m.focus.sym;
            const asks = m.ladder(1, 7).reverse(), bids = m.ladder(-1, 7);
            P.paint((ctx, w) => {
                let y = 40;
                const row = (o, col, rgba) => {
                    const k = Math.min(1, o.size / 4) * 150;
                    ctx.fillStyle = rgba;
                    ctx.fillRect(w - 14 - k, y - 5, k, 10);
                    htext(ctx, money(o.price), 14, y, 11, col);
                    htext(ctx, (o.size * 1.2).toFixed(2) + " K", w - 18, y, 10, HC.text, "right");
                    y += 13;
                };
                for (const o of asks) row(o, MC.down, "rgba(255,77,94,0.28)");
                htext(ctx, "SPREAD  " + money(asks[6].price - bids[0].price), w / 2, y + 2, 10, HC.amber, "center");
                y += 17;
                for (const o of bids) row(o, MC.up, "rgba(61,251,158,0.25)");
            });
        } else if (id == "tape") {
            P.title = "TIME & SALES";
            P.tag = m.focus.sym;
            P.paint((ctx, w) => {
                m.book.tape.forEach((p, i) => {
                    const y = 40 + i * 15.5, col = p.side > 0 ? MC.up : MC.down;
                    htext(ctx, "T-" + ((m.ticks - p.tick) * TICK).toFixed(1), 14, y, 9, HC.dim);
                    htext(ctx, money(p.price), 86, y, 11, col);
                    htext(ctx, p.side > 0 ? "BUY" : "SELL", 176, y, 9, col);
                    hbar(ctx, 216, y - 2, 60, 3, p.size / 8, col);
                    htext(ctx, (p.size * 100).toFixed(0), w - 14, y, 10, p.size > 5 ? HC.amber : HC.text, "right");
                });
            });
        } else if (id == "globe") {
            P.title = "MOVERS";
            P.tag = "1024 LISTED";
            P.paint((ctx, w) => {
                const row = (t, i, y0) => {
                    const y = y0 + i * 17;
                    htext(ctx, t.sym, 14, y, 11, t == m.focus ? HC.amber : HC.hi);
                    htext(ctx, SECTORS[t.sector], 62, y, 9, HC.dim);
                    hbar(ctx, 150, y - 2, 90, 3, Math.abs(t.change) / 0.08, tone(t.change));
                    htext(ctx, pct(t.change), w - 14, y, 11, tone(t.change), "right");
                };
                this.gainers.slice(0, 5).forEach((t, i) => row(t, i, 42));
                ctx.fillStyle = HC.dimLine;
                ctx.fillRect(10, 128, w - 20, 1);
                this.losers.slice(0, 5).forEach((t, i) => row(t, i, 143));
            });
        } else {
            P.title = "SECTORS";
            P.tag = "AVERAGE CHANGE";
            P.paint((ctx, w) => {
                m.sectors.forEach((s, i) => {
                    const y = 40 + i * 15.6, k = clamp(s.change / 0.012, -1, 1);
                    htext(ctx, s.name, 14, y, 10, HC.text);
                    ctx.fillStyle = "rgba(79,227,255,0.10)";
                    ctx.fillRect(110, y - 2, 150, 3);
                    ctx.fillStyle = tone(s.change);
                    ctx.fillRect(k > 0 ? 185 : 185 + k * 75, y - 3, Math.max(1, Math.abs(k) * 75), 5);
                    htext(ctx, pct(s.change), w - 14, y, 10, tone(s.change), "right");
                });
            });
        }
    }

    paintGauges() {
        const m = this.room.market, b = m.breadth, up = b.up / Math.max(1, b.up + b.down);
        this.gauges.tag = "MRDN 1000  " + pct(m.index.change);
        this.gauges.paint((ctx) => {
            hring(ctx, 62, 72, 28, up, Math.round(up * 100) + "%", "ADVANCING", up > 0.5 ? MC.up : MC.down);
            hring(ctx, 170, 72, 28, b.act * 2.2, Math.round(clamp(b.act * 2.2, 0, 1) * 100) + "%", "ACTIVITY", HC.cyan);
            const walls = m.book.walls.length;
            hring(ctx, 278, 72, 28, walls / 5, String(walls), "WALLS", walls > 2 ? HC.amber : HC.cyan);
        });
    }

    /* --------------------------------------------------------------------------------------- Each frame */
    update(t, dt) {
        const R = this.room, cam = R.cam, m = R.market, id = R.view.station.id, flying = !!R.view.flight, O = this.overlay;
        if (cam.w != this.W || cam.h != this.H) this.layout(cam.w, cam.h);

        if (t > this.nextNews) {
            this.nextNews = t + 5 + Math.random() * 5;
            m.news();
        }
        // 5 times per second: the panels
        if (t - this.tick5 > 0.2) {
            this.tick5 = t;
            this.n5++;
            if (this.n5 % 3 == 0) { this.gainers = m.movers(24, 1); this.losers = m.movers(24, -1); }
            this.paintInstrument();
            if (!flying && this.shown) this.paintSide(this.shown);
            if (this.n5 % 2 == 0) this.paintGauges();
            for (const c of this.cards) if (c.station == id && c.info) c.paint();
        }
        const want = flying ? "" : id;
        if (want != this.shown && (this.slide < 0.02 || !this.shown)) {
            this.shown = want;
            if (want) this.paintSide(want);
        }
        const goal = want && want == this.shown ? 1 : 0;
        this.slide += (goal - this.slide) * (1 - Math.exp(-dt * 8));
        this.side.fadeGoal = goal;
        this.side.canvas.translateX = (1 - this.slide) * 80;
        this.side.tick(t, dt);
        this.inst.fadeGoal = 1;
        this.inst.tick(t, dt);
        this.gauges.fadeGoal = 1;
        this.gauges.tick(t, dt);
        this.bar.tick(t, dt, flying ? R.view.flight.to.id : id, flying);
        this.tape.tick(t, dt);
        this.news.tick(t, dt);

        O.begin();
        if (!flying) this.drawLabels(id, t);
        for (const c of this.cards) c.follow(O, cam, t, dt, !flying && c.station == id, [372, 76, this.W - 372, this.H - 90]);
        // The latest news is tied to its ticker for a few seconds, when the sphere is in view
        const n = this.news.newest();
        if (n && t - n.born < 5 && !flying && (id == "globe" || id == "floor")) {
            const pos = R.sphere.pos(this.newsTicker), p = cam.project(pos);
            if (p && !R.sphere.hidden(pos, cam.eye)) {
                const c = this.news.corner(n), age = t - n.born, a = clamp((5 - age) * 1.2, 0, 1), col = n.e.impact > 0 ? MC.up : MC.down;
                O.leader(p[0], p[1], c[0], c[1], clamp(age * 1.5, 0, 1), col, a * 0.9);
                O.shape(SHAPES.reticle, p[0], p[1], 12 + 20 * Math.max(0, 1 - age), t * 2, col, 1.5, a);
            }
        }
        const ix = m.index;
        this.top.draw(t, { station: flying ? R.view.flight.to : R.view.station, fps: R.fps,
            status: flying ? "TRANSIT " + Math.round(R.view.flight.t * 100) + " %" : "MRDN 1000  " + ix.value.toFixed(2) + "  " + pct(ix.change) });
    }

    drawLabels(id, t) {
        const R = this.room, cam = R.cam, m = R.market, O = this.overlay, f = m.focus;
        const at = (pos, fn) => { const p = cam.project(pos); if (p && p[0] > 0 && p[0] < this.W && p[1] > 40 && p[1] < this.H) fn(p); };
        if (id == "book") {
            const b = m.book, B = R.book, c = B.center, mid = f.price / b.tick, first = b.win - BOOK_W / 2;
            // Prices along the front, every 20 levels
            for (let L = Math.ceil(first / 20) * 20; L < first + BOOK_W; L += 20) {
                const w = B.world(L, 0, -3.2);
                if (Math.abs(w[0] - c[0]) > 32.5) continue;
                at([w[0], w[1], w[2] + 2.6], (p) => O.label(money(L * b.tick), p[0], p[1] + 6, L > mid ? MC.down : MC.up, 10, "center"));
            }
            for (let s = 2; s <= 8; s += 2) at([c[0] + 35.2, c[1] - 3.2, c[2] + 40 - s * 10], (p) => O.label("-" + s + " S", p[0] + 4, p[1], HC.dim, 10));
            at([c[0] - 26, c[1] - 3.2, c[2] + 46], (p) => O.label("BIDS", p[0], p[1] + 8, MC.up, 13, "center"));
            at([c[0] + 26, c[1] - 3.2, c[2] + 46], (p) => O.label("ASKS", p[0], p[1] + 8, MC.down, 13, "center"));
            at(B.world(mid, 0, 0.4), (p) => {
                O.shape(SHAPES.chevron, p[0], p[1] - 16, 7, 0, HC.amber, 1.5, 1);
                O.label(f.sym + "  " + money(f.price), p[0], p[1] - 34, HC.amber, 13, "center");
            });
        } else if (id == "tape") {
            const C = R.candles, c = C.center, cs = m.candles, last = cs[cs.length - 1];
            for (let i = 0; i <= 5; i++) at([c[0] + 39.4, c[1] + i * 4.4, c[2] - 2.5], (p) => O.label(money(C.price(i * 4.4)), p[0] + 4, p[1], HC.dim, 10));
            at(C.world(cs.length + 2.2, last.c, 0.7), (p) => O.label(money(last.c), p[0] + 4, p[1], last.c >= last.o ? MC.up : MC.down, 12));
            at([c[0] - 36, c[1] - 8.3, c[2] + 5.5], (p) => O.label(f.sym + "   1.2 S CANDLES   MA 8 / 21", p[0], p[1] + 10, HC.dim, 10));
            if (this.candle >= 0 && this.candle < cs.length) {
                const k = cs[this.candle];
                at(C.world(this.candle, (k.o + k.c) / 2, 0), (p) => O.shape(SHAPES.brackets, p[0], p[1], 16, 0, HC.amber, 1.5, 0.9));
            }
            if (this.hover && this.hover.kind == "candle" && this.hover.ref < cs.length) {
                const k = cs[this.hover.ref];
                at(C.world(this.hover.ref, k.h, 0), (p) => {
                    O.shape(SHAPES.chevron, p[0], p[1] - 12, 6, 0, HC.hi, 1.5, 1);
                    O.label(money(k.c), p[0], p[1] - 26, HC.hi, 10, "center");
                });
            }
        } else if (id == "globe") {
            const S = R.sphere;
            for (const s of m.sectors) {
                const d = S.rotate(s.dir), pos = [S.center[0] + d[0] * S.radius * 1.2, S.center[1] + d[1] * S.radius * 1.2, S.center[2] + d[2] * S.radius * 1.2];
                const facing = V3.dot(d, V3.norm(V3.sub(cam.eye, S.center)));
                if (facing < 0.25) continue;
                at(pos, (p) => {
                    O.ctx.globalAlpha = clamp((facing - 0.25) * 3, 0, 1);
                    O.label(s.name, p[0], p[1] - 7, HC.hi, 11, "center");
                    O.label(pct(s.change), p[0], p[1] + 7, tone(s.change), 10, "center");
                    O.ctx.globalAlpha = 1;
                });
            }
            const mark = (tk, shape, size, col, text) => {
                const pos = S.pos(tk);
                if (S.hidden(pos, cam.eye)) return;
                at(pos, (p) => {
                    O.shape(shape, p[0], p[1], size, shape == SHAPES.reticle ? t * 0.8 : 0, col, 1.5, 0.95);
                    if (text) O.label(text, p[0] + size + 6, p[1] - size, col, 11);
                });
            };
            mark(f, SHAPES.reticle, 15, HC.amber);
            if (this.hover && this.hover.kind == "ticker") mark(this.hover.ref, SHAPES.brackets, 12 + 2 * Math.sin(t * 8), HC.hi, this.hover.ref.sym + "  " + pct(this.hover.ref.change));
        } else {
            R.stations.forEach((s, i) => {
                if (s.id == "floor") return;
                at(s.at || s.center, (p) => {
                    const size = clamp(15000 / p[2], 60, 160), hot = this.hover && this.hover.ref == s;
                    O.shape(SHAPES.brackets, p[0], p[1], size, 0, hot ? HC.amber : HC.cyan, 1.5, hot ? 1 : 0.5);
                    O.label("0" + (i + 1) + "  " + s.name, p[0], p[1] + size + 14, hot ? HC.amber : HC.hi, 13, "center");
                    O.label(s.sub, p[0], p[1] + size + 30, HC.dim, 9, "center");
                });
            });
        }
    }
}
