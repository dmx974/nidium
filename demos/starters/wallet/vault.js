/*
    Vault, a fintech starter: data, the card deck (native rotate / scale /
    translate), the transactions list and the send money flow.
*/
{
    const Elements = require("Elements");

    let seed = 20261210;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const money = (v, signed) => (signed && v > 0 ? "+" : v < 0 ? "-" : "") + "$" + Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d)\.)/g, ",");
    const group = (v) => "$" + v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d)\.)/g, ",");

    /* ---------------------------------------------------------------- data */

    const CARDS = [
        { name: "Everyday", brand: "VISA", number: "4521 9087 3312 7741", exp: "09/29", balance: 12480.52, c1: "#4f46e5", c2: "#9333ea" },
        { name: "Savings", brand: "MC", number: "5290 1144 8620 0358", exp: "02/28", balance: 48210.0, c1: "#0f766e", c2: "#22c55e" },
        { name: "Travel", brand: "VISA", number: "4024 7702 5519 9016", exp: "11/30", balance: 3126.4, c1: "#c2410c", c2: "#f59e0b" },
        { name: "Business", brand: "MC", number: "5105 3320 9984 1207", exp: "06/27", balance: 20955.75, c1: "#1e293b", c2: "#475569" }
    ];
    CARDS.forEach((c) => {
        c.holder = "SAM RIVERA";
        c.spend = [];
        for (let i = 0; i < 8; i++) c.spend.push(Math.round(120 + rnd() * 780));
    });

    const MERCHANTS = [
        ["Cedar Market", "groceries", 18, 120], ["Northwind Coffee", "coffee", 3, 9], ["Fresh Bakery", "coffee", 4, 14], ["Skyline Air", "travel", 90, 640],
        ["Lumen Energy", "bills", 40, 160], ["Orbit Streaming", "fun", 8, 20], ["Brightside Pharmacy", "health", 6, 55], ["Parcel Co", "shopping", 12, 150],
        ["Fable Books", "shopping", 9, 60], ["Metro Transit", "transport", 2, 30], ["Gym Pulse", "health", 25, 60], ["Harbor Diner", "dining", 14, 80],
        ["Salary, Parley Inc", "income", 2400, 3200]
    ];
    const CAT = { groceries: ["#22c55e", "ion-ios-cart"], coffee: ["#f59e0b", "ion-coffee"], travel: ["#0ea5e9", "ion-plane"], bills: ["#a855f7", "ion-flash"], fun: ["#ec4899", "ion-music-note"], health: ["#ef4444", "ion-heart"], shopping: ["#6366f1", "ion-bag"], transport: ["#14b8a6", "ion-android-bus"], dining: ["#f97316", "ion-fork"], income: ["#22c55e", "ion-arrow-down-c"], transfer: ["#3b82f6", "ion-arrow-up-c"] };

    const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const NOW = Date.UTC(2026, 11, 10, 20, 0);

    function makeTransactions(n) {
        const out = [];
        let t = NOW, i = 0;
        while (out.length < n) {
            t -= (rnd() * 3.2 + 0.4) * 3600000 * 3.3;
            const m = pick(MERCHANTS);
            const income = m[1] == "income";
            if (income && rnd() < 0.8) continue;
            const amount = Math.round((m[2] + rnd() * (m[3] - m[2])) * 100) / 100;
            out.push({ id: i++, name: m[0], cat: m[1], amount: income ? amount : -amount, time: t });
        }
        return out;
    }

    const dayKey = (ts) => { const d = new Date(ts); return d.getUTCFullYear() * 10000 + d.getUTCMonth() * 100 + d.getUTCDate(); };
    function dayLabel(ts) {
        const k = dayKey(ts), n = dayKey(NOW), d = new Date(ts);
        const diff = Math.round((Date.UTC(2026, 11, 10) - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) / 86400000);
        if (k == n) return "Today";
        if (diff == 1) return "Yesterday";
        return DAYS[d.getUTCDay()] + ", " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
    }
    const timeLabel = (ts) => { const d = new Date(ts); return (d.getUTCHours() < 10 ? "0" : "") + d.getUTCHours() + ":" + (d.getUTCMinutes() < 10 ? "0" : "") + d.getUTCMinutes(); };

    const V = { CARDS, CAT, money, group, txs: makeTransactions(2000), rows: [], dayOf: [] };

    /* The list: a header row for each day, then its transactions */
    V.rebuild = function() {
        const rows = [], dayOf = [];
        let cur = null, hdr = -1;
        for (const t of V.txs) {
            const k = dayKey(t.time);
            if (k !== cur) {
                cur = k;
                hdr = rows.length;
                rows.push({ header: true, label: dayLabel(t.time), total: 0 });
            }
            rows[hdr].total += t.amount < 0 ? t.amount : 0;
            rows.push({ tx: t });
            dayOf.push(hdr);
        }
        /* dayOf is by row index */
        V.dayOf = [];
        let h = 0;
        rows.forEach((r, i) => { if (r.header) h = i; V.dayOf[i] = h; });
        V.rows = rows;
    };
    V.rebuild();
    V.contacts = ["Ava Morgan", "Noah Quinn", "Mia Harper", "Liam Okafor", "Zoe Lindqvist", "Ethan Moreau", "Ivy Tanaka", "Lucas Brandt"].map((n) => ({ name: n, handle: "@" + n.toLowerCase().replace(" ", ".") }));
    const AV = ["#6366f1", "#0ea5e9", "#14b8a6", "#f97316", "#ec4899", "#8b5cf6", "#84cc16", "#ef4444"];
    const initials = (n) => n.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
    const avatar = (ctx, name, cx, cy, size, i) => {
        ctx.fillStyle = AV[i % AV.length];
        ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); ctx.fill();
        UI.setFont(ctx, { fontSize: Math.round(size * 0.36), fontFamily: UI.theme.fontFamilyStrong });
        ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
        ctx.fillText(initials(name), cx - ctx.measureText(initials(name)).width / 2, cy + 0.5);
    };
    window.Vault = V;

    /* ---------------------------------------------------------------- cards */

    class VCard extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.info = null;
            this.gloss = 0.3;
            this.style.position = "relative";
            this.style.left = 35; this.style.top = 14;
            this.style.width = 360; this.style.height = 220;
        }
        paint(ctx, w, h) {
            const c = this.info;
            if (!c) return;
            const g = ctx.createLinearGradient(0, 0, w, h);
            g.addColorStop(0, c.c1); g.addColorStop(1, c.c2);
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h, 22);
            /* Soft rings */
            ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 26;
            ctx.beginPath(); ctx.arc(w - 40, 20, 120, 0, Math.PI * 2); ctx.stroke();
            ctx.beginPath(); ctx.arc(w - 40, 20, 190, 0, Math.PI * 2); ctx.stroke();
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 15, fontFamily: UI.theme.fontFamilyStrong });
            ctx.fillStyle = "rgba(255,255,255,0.92)";
            ctx.fillText(c.name, 24, 34);
            /* Chip */
            const chip = ctx.createLinearGradient(24, 70, 70, 106);
            chip.addColorStop(0, "#fde68a"); chip.addColorStop(1, "#d97706");
            ctx.fillStyle = chip;
            ctx.fillRect(24, 72, 46, 34, 7);
            ctx.strokeStyle = "rgba(120,53,15,0.55)"; ctx.lineWidth = 1;
            ctx.strokeRect(34.5, 72.5, 25, 33);
            ctx.beginPath(); ctx.moveTo(24, 89); ctx.lineTo(70, 89); ctx.stroke();
            UI.setFont(ctx, { fontSize: 20, fontFamily: UI.theme.fontFamilyMono });
            ctx.fillStyle = "#ffffff";
            ctx.fillText(c.number, 24, 140);
            UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamily });
            ctx.fillStyle = "rgba(255,255,255,0.75)";
            ctx.fillText("CARD HOLDER", 24, 170);
            ctx.fillText("EXPIRES", 190, 170);
            UI.setFont(ctx, { fontSize: 14, fontFamily: UI.theme.fontFamilyStrong });
            ctx.fillStyle = "#ffffff";
            ctx.fillText(c.holder, 24, 190);
            ctx.fillText(c.exp, 190, 190);
            UI.setFont(ctx, { fontSize: 22, fontFamily: UI.theme.fontFamilyStrong });
            ctx.fillText(c.brand, w - 24 - ctx.measureText(c.brand).width, h - 34);
            /* The gloss band follows the drag */
            const x = this.gloss * (w + 200) - 100;
            const band = ctx.createLinearGradient(x - 90, 0, x + 90, h * 0.55);
            band.addColorStop(0, "rgba(255,255,255,0)");
            band.addColorStop(0.5, "rgba(255,255,255,0.30)");
            band.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = band;
            ctx.fillRect(0, 0, w, h, 22);
            ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 22);
        }
    }

    /* The stack: swipe sideways, the cards turn, scale and slide natively */
    class Deck extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.width = 430; this.style.height = 290; this.style.flexShrink = 0;
            this.overflow = false;
            this.stage = new Elements.element({});
            this.stage.style.width = 430; this.stage.style.height = 290;
            this.stage.overflow = false;
            this.add(this.stage);
            this.cards = [];
            this.pos = 0; this.target = 0; this.index = 0;
            this.gloss = 0.3; this.glossTarget = 0.3;
            this._order = "";
            this._anim = false;
        }
        setCards(list) {
            this.cards = list.map((c) => { const v = new VCard({}); v.info = c; this.stage.add(v); v.style.position = "relative"; v.style.left = 35; v.style.top = 44; v.style.width = 360; v.style.height = 220; return v; });
            this.apply();
        }
        apply() {
            const n = this.cards.length;
            const scored = [];
            this.cards.forEach((v, i) => {
                const d = i - this.pos;
                let x, y, s, r, o;
                if (d >= 0) {
                    x = 0; y = -d * 20; s = Math.max(0.6, 1 - d * 0.07); r = 0; o = d > 3 ? 0 : 1 - Math.max(0, d - 2.2) * 1.2;
                } else {
                    const a = Math.min(1.6, -d);
                    x = d * 430; y = d * d * 10; s = 1 + d * 0.06; r = d * 16; o = 1 + d * 0.0; if (a >= 1.4) o = 0;
                }
                v.translateX = x; v.translateY = y; v.scale = s; v.rotate = r; v.opacity = Math.max(0, o);
                v.gloss = i === Math.round(this.pos) ? this.gloss : 0.25;
                scored.push([d >= 0 ? d : -d * 0.6, v]);
            });
            scored.sort((a, b) => b[0] - a[0]);
            const key = scored.map((s) => this.cards.indexOf(s[1])).join("");
            if (key !== this._order) {
                this._order = key;
                for (const [, v] of scored) v.bringToFront();
            }
            const front = this.cards[Math.round(this.pos)];
            if (front) front.requestPaint();
        }
        loop() {
            if (this._anim) return;
            this._anim = true;
            let last = Date.now();
            const tick = () => {
                const now = Date.now(), dt = Math.min(0.05, (now - last) / 1000);
                last = now;
                let busy = false;
                if (!this._down) {
                    const k = 1 - Math.exp(-dt * 11);
                    if (Math.abs(this.target - this.pos) > 0.002) { this.pos += (this.target - this.pos) * k; busy = true; } else this.pos = this.target;
                    if (Math.abs(this.glossTarget - this.gloss) > 0.003) { this.gloss += (this.glossTarget - this.gloss) * (1 - Math.exp(-dt * 4)); busy = true; }
                } else busy = true;
                this.apply();
                const idx = Math.round(this.pos);
                if (!this._down && !busy && idx !== this.index) { this.index = idx; this.emit("cardchange", { index: idx }); }
                if (busy || this._down) requestAnimationFrame(tick); else this._anim = false;
            };
            requestAnimationFrame(tick);
        }
        onPointerDown(e) {
            this._down = true;
            this._x0 = e.layerX; this._p0 = this.pos;
            this._samples = [];
            this.glossTarget = this.gloss = Math.max(0, Math.min(1, e.layerX / 430));
            this.loop();
        }
        onPointerMove(dx, dy, e) {
            const x = this._x0 + dx;
            this.pos = Math.max(-0.15, Math.min(this.cards.length - 1 + 0.15, this._p0 - dx / 300));
            this.gloss = this.glossTarget = Math.max(0, Math.min(1, x / 430));
            const now = Date.now();
            this._samples.push([now, this.pos]);
            this._samples = this._samples.filter((s) => now - s[0] < 120);
        }
        onPointerUp(dx, dy, e) {
            this._down = false;
            const s = this._samples, now = Date.now();
            let v = 0;
            if (s.length > 1) v = (s[s.length - 1][1] - s[0][1]) / Math.max(30, s[s.length - 1][0] - s[0][0]) * 1000;
            this.target = Math.max(0, Math.min(this.cards.length - 1, Math.round(this.pos + v * 0.18)));
            this.glossTarget = 0.3;
            this.loop();
        }
        goTo(i) { this.target = i; this.loop(); }
        paint() {}
    }

    /* ---------------------------------------------------------------- list */

    V.bindList = function(list) {
        list.renderRow = (i, row) => {
            if (!row._v) {
                row._v = true;
                row.paintContent = (ctx, w, h, index) => paintRow(ctx, w, h, V.rows[index]);
            }
        };
    };

    function paintRow(ctx, w, h, r) {
        if (!r) return;
        const t = UI.theme;
        ctx.textBaseline = "middle";
        if (r.header) {
            ctx.fillStyle = t.background;
            ctx.fillRect(0, 0, w, h);
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(r.label.toUpperCase(), 20, h / 2 + 4);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
            const s = "spent " + group(-r.total);
            ctx.fillText(s, w - 20 - ctx.measureText(s).width, h / 2 + 4);
            return;
        }
        const tx = r.tx, cat = CAT[tx.cat];
        ctx.fillStyle = UI.alpha(cat[0], 0.18);
        ctx.beginPath(); ctx.arc(44, h / 2, 19, 0, Math.PI * 2); ctx.fill();
        UI.drawIcon(ctx, cat[1], 44, h / 2, 20, cat[0]);
        UI.setFont(ctx, { fontSize: 15, fontFamily: t.fontFamilyStrong });
        ctx.fillStyle = t.foreground;
        ctx.fillText(tx.name, 76, h / 2 - 9);
        UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
        ctx.fillStyle = t.mutedForeground;
        ctx.fillText(tx.cat[0].toUpperCase() + tx.cat.slice(1) + "  -  " + timeLabel(tx.time), 76, h / 2 + 11);
        UI.setFont(ctx, { fontSize: 15, fontFamily: t.fontFamilyStrong });
        ctx.fillStyle = tx.amount > 0 ? "#22c55e" : t.foreground;
        const s = money(tx.amount, true);
        ctx.fillText(s, w - 20 - ctx.measureText(s).width, h / 2);
        ctx.fillStyle = UI.alpha(t.border, 0.6);
        ctx.fillRect(76, h - 1, w - 96, 1);
    }

    /* The header of the day that sticks to the top while its transactions scroll */
    class Sticky extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.position = "relative"; this.style.left = 0; this.style.top = 0;
            this.style.width = "100%"; this.style.height = 56;
            this.pointerEvents = false;
            this.row = null;
        }
        paint(ctx, w, h) { paintRow(ctx, w, h, this.row); }
    }

    /* ------------------------------------------------------------ send flow */

    class Send extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute"; this.style.left = 0; this.style.top = 0;
            this.style.width = 430; this.style.height = 900;
            this.style.display = "none";
            this.step = 0; this.to = 0; this.amount = ""; this.hold = null; this.t3 = 0; this.card = CARDS[0];
            this.opened = 0;
        }
        open(card) {
            this.card = card; this.step = 0; this.amount = ""; this.hold = null;
            this.opened = Date.now();
            this.style.display = "flex";
            this.requestPaint();
            this.loop();
        }
        close() { this.style.display = "none"; this.hold = null; }
        loop() { this._uiRepaintSoon && this._uiRepaintSoon(); }
        amountValue() { return parseFloat(this.amount || "0") || 0; }

        keyAt(x, y) {
            const col = Math.floor((x - 20) / 130), row = Math.floor((y - 330) / 76);
            if (col < 0 || col > 2 || row < 0 || row > 3) return null;
            return ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "<"][row * 3 + col];
        }
        press(k) {
            if (k == "<") this.amount = this.amount.slice(0, -1);
            else if (k == ".") { if (!this.amount.includes(".")) this.amount += this.amount ? "." : "0."; }
            else {
                const dot = this.amount.indexOf(".");
                if (dot >= 0 && this.amount.length - dot > 2) return;
                if (this.amount.length >= 8) return;
                this.amount = this.amount == "0" ? k : this.amount + k;
            }
            this.requestPaint();
        }
        onPointerDown(e) {
            const x = e.layerX, y = e.layerY;
            if (y < 90 && x < 80) { if (this.step == 0 || this.step == 3) this.close(); else if (this.step > 0) { this.step--; this.hold = null; this.requestPaint(); } return; }
            if (this.step == 0) {
                const i = Math.floor((y - 110) / 72);
                if (i >= 0 && i < V.contacts.length) { this.to = i; this.step = 1; this.requestPaint(); }
            } else if (this.step == 1) {
                const k = this.keyAt(x, y);
                if (k) this.press(k);
                else if (y > 690 && y < 760 && this.amountValue() > 0 && this.amountValue() <= this.card.balance) { this.step = 2; this.requestPaint(); }
            } else if (this.step == 2) {
                if (y > 690 && y < 770) { this.hold = { t0: Date.now() }; this.loop(); this.requestPaint(); }
            } else if (this.step == 3) {
                if (y > 690) { this.close(); this.emit("done", { amount: this.amountValue(), to: V.contacts[this.to], card: this.card }); }
            }
        }
        onPointerUp() { if (this.step == 2) { this.hold = null; this.requestPaint(); } }

        button(ctx, y, label, fill, enabled = true) {
            const t = UI.theme;
            ctx.fillStyle = enabled ? fill : UI.alpha(t.mutedForeground, 0.25);
            ctx.fillRect(35, y, 360, 60, 18);
            UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = enabled ? "#ffffff" : t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(label, 215 - ctx.measureText(label).width / 2, y + 30.5);
        }

        paint(ctx, w, h) {
            const t = UI.theme, now = Date.now();
            let again = false;
            ctx.fillStyle = t.background;
            ctx.fillRect(0, 0, w, h);
            ctx.textBaseline = "middle";
            /* Back arrow and title */
            UI.drawIcon(ctx, this.step == 0 || this.step == 3 ? "ion-close" : "ion-chevron-left", 36, 52, 24, t.foreground);
            const titles = ["Send to", "Amount", "Confirm", ""];
            UI.setFont(ctx, { fontSize: 18, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            const title = titles[this.step];
            ctx.fillText(title, 215 - ctx.measureText(title).width / 2, 52);

            if (this.step == 0) {
                V.contacts.forEach((c, i) => {
                    const y = 110 + i * 72;
                    avatar(ctx, c.name, 56, y + 36, 46, i);
                    UI.setFont(ctx, { fontSize: 16, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = t.foreground;
                    ctx.fillText(c.name, 96, y + 28);
                    UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(c.handle, 96, y + 50);
                    ctx.fillStyle = UI.alpha(t.border, 0.6);
                    ctx.fillRect(96, y + 71, w - 116, 1);
                });
            } else if (this.step == 1 || this.step == 2) {
                const c = V.contacts[this.to];
                avatar(ctx, c.name, 215, 128, 44, this.to);
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                const label = "to " + c.name;
                ctx.fillText(label, 215 - ctx.measureText(label).width / 2, 172);
                if (this.step == 1) {
                    const txt = "$" + (this.amount || "0");
                    UI.setFont(ctx, { fontSize: 56, fontFamily: t.fontFamilyStrong });
                    const over = this.amountValue() > this.card.balance;
                    ctx.fillStyle = over ? "#ef4444" : t.foreground;
                    ctx.fillText(txt, 215 - ctx.measureText(txt).width / 2, 240);
                    UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                    ctx.fillStyle = over ? "#ef4444" : t.mutedForeground;
                    const hint = over ? "Not enough balance" : "Available " + group(this.card.balance) + " on " + this.card.name;
                    ctx.fillText(hint, 215 - ctx.measureText(hint).width / 2, 290);
                    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "<"];
                    keys.forEach((k, i) => {
                        const cx = 20 + (i % 3) * 130 + 65, cy = 330 + Math.floor(i / 3) * 76 + 38;
                        if (k == "<") UI.drawIcon(ctx, "ion-backspace", cx, cy, 28, t.foreground);
                        else {
                            UI.setFont(ctx, { fontSize: 30, fontFamily: t.fontFamilyStrong });
                            ctx.fillStyle = t.foreground;
                            ctx.fillText(k, cx - ctx.measureText(k).width / 2, cy);
                        }
                    });
                    const ok = this.amountValue() > 0 && !over;
                    this.button(ctx, 700, "Continue", t.primary, ok);
                } else {
                    /* Summary */
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(25, 210, 380, 270, 20);
                    const rows = [["Amount", group(this.amountValue())], ["Fee", "$0.00"], ["From", this.card.name + " ..." + this.card.number.slice(-4)], ["Arrives", "Instantly"]];
                    rows.forEach(([k, v], i) => {
                        const y = 250 + i * 52;
                        UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
                        ctx.fillStyle = t.mutedForeground;
                        ctx.fillText(k, 50, y);
                        UI.setFont(ctx, { fontSize: 15, fontFamily: t.fontFamilyStrong });
                        ctx.fillStyle = t.foreground;
                        ctx.fillText(v, 380 - ctx.measureText(v).width, y);
                    });
                    ctx.fillStyle = UI.alpha(t.border, 0.8);
                    ctx.fillRect(50, 426, 330, 1);
                    UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = t.foreground;
                    ctx.fillText("Total", 50, 454);
                    const tot = group(this.amountValue());
                    ctx.fillText(tot, 380 - ctx.measureText(tot).width, 454);
                    /* Hold to send */
                    let p = 0;
                    if (this.hold) {
                        p = Math.min(1, (now - this.hold.t0) / 1100);
                        again = true;
                        if (p >= 1) { this.hold = null; this.step = 3; this.t3 = now; p = 0; }
                    }
                    ctx.fillStyle = UI.alpha(t.primary, 0.28);
                    ctx.fillRect(35, 700, 360, 64, 18);
                    if (p > 0) {
                        const bar = ctx.createLinearGradient(35, 0, 395, 0);
                        bar.addColorStop(0, t.primary); bar.addColorStop(1, t.primary);
                        ctx.fillStyle = bar;
                        ctx.fillRect(35, 700, Math.max(36, 360 * p), 64, 18);
                    }
                    UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = p > 0.15 ? "#ffffff" : t.primary;
                    const lab = p > 0 ? "Keep holding..." : "Hold to send";
                    ctx.fillText(lab, 215 - ctx.measureText(lab).width / 2, 732.5);
                }
            }
            if (this.step == 3) {
                const k = Math.min(1, (now - this.t3) / 900), e = 1 - Math.pow(1 - k, 3);
                const cx = 215, cy = 330;
                /* Rings */
                for (let i = 0; i < 3; i++) {
                    const q = ((now - this.t3) / 1400 + i / 3) % 1;
                    ctx.strokeStyle = "rgba(34,197,94," + (0.35 * (1 - q)).toFixed(3) + ")";
                    ctx.lineWidth = 3;
                    ctx.beginPath(); ctx.arc(cx, cy, 70 + q * 110, 0, Math.PI * 2); ctx.stroke();
                }
                ctx.fillStyle = "#22c55e";
                ctx.beginPath(); ctx.arc(cx, cy, 64 * e, 0, Math.PI * 2); ctx.fill();
                /* The check mark draws itself */
                const c = Math.max(0, Math.min(1, (k - 0.35) / 0.65));
                ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 9; ctx.lineCap = "round"; ctx.lineJoin = "round";
                ctx.beginPath();
                const p1 = [cx - 26, cy + 2], p2 = [cx - 8, cy + 20], p3 = [cx + 28, cy - 18];
                ctx.moveTo(p1[0], p1[1]);
                const a = Math.min(1, c * 2);
                ctx.lineTo(p1[0] + (p2[0] - p1[0]) * a, p1[1] + (p2[1] - p1[1]) * a);
                if (c > 0.5) { const b = (c - 0.5) * 2; ctx.lineTo(p2[0] + (p3[0] - p2[0]) * b, p2[1] + (p3[1] - p2[1]) * b); }
                ctx.stroke();
                /* Confetti */
                const age = (now - this.t3) / 1000;
                for (let i = 0; i < 28; i++) {
                    const ang = i * 2.399, sp = 120 + (i % 5) * 45;
                    const px = cx + Math.cos(ang) * sp * Math.min(1, age * 1.6), py = cy + Math.sin(ang) * sp * Math.min(1, age * 1.6) + age * age * 120;
                    if (age > 2.2) break;
                    ctx.fillStyle = AV[i % AV.length];
                    ctx.globalAlpha = Math.max(0, 1 - age / 2.2);
                    ctx.fillRect(px - 4, py - 4, 8, 8, 2);
                }
                ctx.globalAlpha = 1;
                UI.setFont(ctx, { fontSize: 28, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText("Sent!", 215 - ctx.measureText("Sent!").width / 2, 470);
                UI.setFont(ctx, { fontSize: 15, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                const s = group(this.amountValue()) + " to " + V.contacts[this.to].name;
                ctx.fillText(s, 215 - ctx.measureText(s).width / 2, 508);
                this.button(ctx, 700, "Done", t.primary);
                again = true;
            }
            if (again) this._uiRepaintSoon && this._uiRepaintSoon();
        }
    }

    UI.define("vault-card", VCard);
    UI.define("vault-deck", Deck);
    UI.define("vault-sticky", Sticky);
    UI.define("vault-send", Send);
}
