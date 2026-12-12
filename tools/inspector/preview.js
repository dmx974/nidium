/*
 * Two local snapshots at most. Each keeps the window and the corresponding
 * layout. The ID of a canvas survives moves, resizes and sibling insertions.
 */
(function() {
    const { C, icon, label, text, rect, clamp, inRect, hexA } = HUD;

    class Preview {
        constructor(p, invalidate, choose) {
            this.p = p;
            this.invalidate = invalidate;
            this.choose = choose;
            this.reset();
        }

        reset() {
            this.ticket = {};
            this.live = this.pin = null;
            this.split = 0.5;
            this.zoom = 1;
            this.panX = this.panY = 0;
            this.changed = true;
            this.force = false;
            this.wakeUntil = this.due = this.cost = this.received = 0;
            this.drawn = -1;
            this.last = 0;
            this.drag = this.error = null;
            this.busy = false;
            this.hits = [];
            this.over = 0;
        }

        // A short burst after an edit also covers deferred layout / paints.
        wake() {
            this.wakeUntil = performance.now() + 180;
            this.due = 0;
        }

        edge() {
            const d = this.live || window.Inspector.info;
            const available = Math.max(256, this.p.w - 60);
            if (!d || !d.width || !d.height) return Math.min(960, available);
            const fit = Math.min(available / d.width, Math.max(180, this.p.h - 141) / d.height);
            return clamp(Math.ceil(Math.max(d.width, d.height) * fit * this.zoom * (window.devicePixelRatio || 1)), 256, 1280);
        }

        // One request at a time, including decode. Yield to expensive targets
        // instead of building a queue of frames the user will never see.
        async poll(cdp, force = false) {
            if (force) this.force = true;
            const now = performance.now();
            if (this.busy || !cdp?.agentReady || (!this.force && (now < this.due || (!this.changed && now > this.wakeUntil)))) return;
            this.busy = true;
            const previous = this.force ? -1 : this.drawn;
            this.force = false;
            this.changed = false;
            this.due = now + 1000 / 30;
            const ticket = this.ticket;
            try {
                const packet = await cdp.agent("preview", previous, this.edge());
                if (ticket !== this.ticket || !packet) return;
                const data = packet.layout;
                const image = new Image();
                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = () => reject(Error("PNG decoding failed"));
                    image.src = Uint8Array.fromBase64(packet.png);
                });
                if (ticket !== this.ticket) return;
                this.live = { ...data, image, byId: new Map(data.layers.map(l => [l.id, l])) };
                this.drawn = packet.drawn;
                this.received++;
                this.cost = this.cost ? 0.8 * this.cost + 0.2 * packet.cost : Math.min(packet.cost, 6);
                this.last = performance.now();
                this.wakeUntil = this.last + 150;
                this.due = now + clamp(this.cost * 9, 1000 / 30, 250);
                this.error = null;
                if (this.pin) this.compare();
                this.invalidate();
            } catch (e) {
                if (ticket !== this.ticket) return;
                this.error = String(e.message || e);
                this.changed = true;
                this.due = now + 500;
                this.invalidate();
            } finally {
                if (ticket === this.ticket) this.busy = false;
            }
        }

        compare() {
            const a = this.pin.byId, b = this.live.byId;
            this.moved = [];
            this.added = this.removed = 0;
            for (const [id, l] of b) {
                const old = a.get(id);
                if (!old) this.added++;
                else if (["x", "y", "w", "h"].some(k => Math.abs(old[k] - l[k]) > 0.01)) this.moved.push(l);
            }
            for (const id of a.keys()) if (!b.has(id)) this.removed++;
        }

        togglePin() {
            this.pin = this.pin ? null : this.live;
            this.split = 0.5;
            if (this.pin) this.compare();
            this.invalidate();
        }

        draw(app) {
            const p = this.p, { ctx, w, h } = p;
            HUD.frame(p);
            this.hits = [];
            const d = this.live;
            if (!d) {
                const msg = this.error || (app.link === "LIVE" ? "Reading the application window…" : "Waiting for a Nidium application");
                icon(ctx, "monitor", w / 2, h / 2 - 36, 34, C.cyan);
                label(ctx, msg, w / 2, h / 2, 16, C.hi, true, "center", w - 24);
                label(ctx, "Press F12 in your app or run it with --inspect=nidium", w / 2, h / 2 + 28, 12, C.dim, false, "center", w - 22);
                return;
            }

            const top = 45, bottom = h - 48;
            const width = Math.max(d.width, this.pin?.width || 0), height = Math.max(d.height, this.pin?.height || 0);
            const k = Math.max(0.01, Math.min((w - 60) / width, (bottom - top - 48) / height)) * this.zoom;
            const iw = width * k, ih = height * k;
            const x = Math.round((w - iw) / 2 + this.panX), y = Math.round((top + bottom - ih) / 2 + this.panY);
            this.bounds = { x, y, w: iw, h: ih, k, top, bottom };
            ctx.save();
            ctx.beginPath();
            ctx.rect(1, top, w - 2, bottom - top);
            ctx.clip();
            rect(ctx, x - 5, y - 4, iw + 10, ih + 12, "rgba(0,0,0,0.12)", 10);
            rect(ctx, x - 1, y - 1, iw + 2, ih + 2, C.guide, 6);
            ctx.drawImage(d.image, x, y, d.width * k, d.height * k);

            const border = (l, color, width) => {
                if (!l) return;
                ctx.lineWidth = width;
                ctx.strokeStyle = color;
                ctx.strokeRect(x + l.x * k, y + l.y * k, l.w * k, l.h * k);
            };
            const id = this.over || app.hovered || app.selected;
            const l = d.byId.get(id);
            if (this.pin) {
                const splitX = x + iw * this.split;
                ctx.save();
                ctx.beginPath();
                ctx.rect(x, y, iw * this.split, ih);
                ctx.clip();
                rect(ctx, x, y, iw, ih, C.bg);
                ctx.drawImage(this.pin.image, x, y, this.pin.width * k, this.pin.height * k);
                ctx.restore();
                for (const layer of this.moved.slice(0, 100)) border(layer, hexA(C.amber, 0.55), 1);
                rect(ctx, splitX - 1, y, 2, ih, C.cyan);
                rect(ctx, splitX - 14, y + ih / 2 - 14, 28, 28, C.cyan, 14);
                icon(ctx, "chevrons-left-right", splitX, y + ih / 2, 16, C.activeFg);
            }

            if (l && l.w && l.h && l.depth > 0) {
                border(l, C.cyan, 2);
                const ax = x + l.x * k, ay = y + l.y * k;
                rect(ctx, ax, ay, l.w * k, l.h * k, hexA(C.cyan, 0.09));
                for (const dx of [0, l.w * k]) for (const dy of [0, l.h * k]) {
                    rect(ctx, ax + dx - 3, ay + dy - 3, 6, 6, C.cyan, 1);
                }
                let s = l.tag + "   " + Math.round(l.w) + " × " + Math.round(l.h);
                const old = this.pin && this.pin.byId.get(id);
                if (old) {
                    const deltas = ["x", "y", "w", "h"].filter(key => l[key] !== old[key]);
                    if (deltas.length) {
                        border(old, C.amber, 1);
                        s += "   Δ " + deltas.map(key => key + " " + Math.round(l[key] - old[key])).join("  ");
                    }
                }
                const tw = HUD.textWidth(ctx, s, 11) + 16;
                const tx = clamp(ax, 6, w - tw - 6), ty = clamp(ay - 26, top + 1, bottom - 25);
                rect(ctx, tx, ty, tw, 22, C.cyan, 5);
                text(ctx, s, tx + 8, ty + 11, 11, C.activeFg);
            }
            ctx.restore();

            rect(ctx, 1, 1, w - 2, top - 1, C.panel);
            HUD.iconLabel(ctx, "monitor", this.pin ? "Compare" : "Preview", 14, 23, { gap: 8, color: C.hi, ink: C.dim, strong: true });
            if (w > 420) text(ctx, d.width + " × " + d.height, 116, 23, 11, C.dim);
            const action = (x, y, width, glyph, title, active, fn) => {
                rect(ctx, x, y, width, 28, active ? C.selected : C.card, 6);
                HUD.iconLabel(ctx, glyph, title, x + width / 2, y + 14, { align: "center", size: 15,
                    font: 12, color: active ? C.cyan : C.text, strong: true });
                this.hits.push({ x, y, w: width, h: 28, fn });
            };
            action(w - 43, 8, 30, "refresh-cw", "", false, () => this.poll(app.cdp, true));
            action(w - 161, 8, 112, this.pin ? "x" : "columns-2", this.pin ? "End compare" : "Compare", !!this.pin, () => this.togglePin());
            if (this.pin) {
                const count = this.moved.length;
                if (count) {
                    action(12, h - 38, 121, "scan", count + " changed", true, () => {
                        const i = this.moved.findIndex(l => l.id === app.selected);
                        this.choose(this.moved[(i + 1) % count].id);
                    });
                } else label(ctx, "A   /   B", 14, h - 24, 12, C.amber, true);
                if (w >= 395) text(ctx, "+" + this.added + "    −" + this.removed, 149, h - 23, 12, C.dim);
            } else {
                HUD.iconLabel(ctx, "mouse-pointer-2", "Click to inspect   ·   Drag to pan", 14, h - 24,
                    { size: 15, font: 12, color: C.dim, max: w - 176 });
            }
            const z = h - 38;
            action(w - 151, z, 30, "minus", "", false, () => this.scale(0.8));
            action(w - 116, z, 68, "", Math.round(k * 100) + "%  Fit", false, () => { this.panX = this.panY = 0; this.zoom = 1; this.force = true; });
            action(w - 43, z, 30, "plus", "", false, () => this.scale(1.25));
        }

        scale(by) {
            const zoom = clamp(this.zoom * by, 0.5, 6);
            this.panX *= zoom / this.zoom;
            this.panY *= zoom / this.zoom;
            this.zoom = zoom;
            this.force = true;
        }

        hit(x, y) {
            const b = this.bounds;
            if (!b || !this.live || y < b.top || y > b.bottom || !inRect(b, x, y)) return 0;
            const u = (x - b.x) / b.k, v = (y - b.y) / b.k;
            const layers = this.live.layers;
            for (let i = layers.length - 1; i >= 0; i--) {
                const l = layers[i];
                if (l.visible && l.opacity && inRect(l, u, v) && (!l.clip || inRect(l.clip, u, v))) return l.id;
            }
            return 0;
        }

        mouse(type, x, y, e) {
            const b = this.bounds;
            if (!this.live || !b) return;
            if (type === "down") {
                this.over = 0;
                const hit = this.hits.find(r => inRect(r, x, y));
                if (hit) hit.fn();
                else if (y > b.top && y < b.bottom) this.drag = { x, y, a: this.panX, b: this.panY,
                    divider: this.pin && Math.abs(x - b.x - b.w * this.split) <= 16 };
            } else if (type === "move") {
                const start = this.drag;
                if (start && start.divider) this.split = clamp((x - b.x) / b.w, 0, 1);
                else if (start) {
                    this.panX = start.a + x - start.x;
                    this.panY = start.b + y - start.y;
                } else {
                    const id = this.hit(x, y);
                    if (id === this.over) return;
                    this.over = id;
                }
            } else if (type === "up" && this.drag) {
                const id = this.hit(x, y);
                if (!this.drag.divider && id && Math.abs(this.drag.x - x) + Math.abs(this.drag.y - y) < 4) this.choose(id);
                this.drag = null;
            } else if (type === "leave") this.over = 0;
            else if (type === "wheel") this.scale(e.deltaY > 0 ? 0.9 : 1.1);
            this.invalidate();
        }
    }

    window.Preview = Preview;
})();
