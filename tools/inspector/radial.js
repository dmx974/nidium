/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The radial command menu : Ctrl+K or a right click. The sectors open around
    the center, the pointer (its angle) or the arrows choose, a click, Enter or
    the digit of a sector runs it, Escape or a click in the middle closes.

        const r = new RadialMenu(document.canvas);
        r.open(x, y, [{ label, hint, color, on, run() }...]);
*/
(function() {
    const { C, text, hexA } = HUD;
    const R0 = 64, R1 = 168;

    class RadialMenu {
        constructor(root) {
            this.root = root;
            this.canvas = null;
            this.items = [];
            this.index = -1;
            this.opened = 0;
            this.isOpen = false;
        }

        open(x, y, items) {
            const W = window.innerWidth, H = window.innerHeight;
            if (!this.canvas) {
                const c = this.canvas = new Canvas(W, H);
                c.position = "relative";
                c.left = 0;
                c.top = 0;
                this.ctx = c.getContext("2d");
                c.addEventListener("mousemove", (e) => this.pointer(e.layerX, e.layerY));
                c.addEventListener("mousedown", (e) => {
                    if (e.which == 3 || e.button == 2) return this.close();
                    this.pointer(e.layerX, e.layerY);
                    const d = Math.hypot(e.layerX - this.cx, e.layerY - this.cy);
                    if (d < R0 - 8 || d > R1 + 50) this.close();
                    else this.run();
                });
            }
            if (this.canvas.width != W || this.canvas.height != H) {
                this.canvas.width = W;
                this.canvas.height = H;
            }
            this.root.add(this.canvas);
            this.canvas.bringToFront();
            this.items = items;
            this.cx = HUD.clamp(x, R1 + 40, W - R1 - 40);
            this.cy = HUD.clamp(y, R1 + 40, H - R1 - 40);
            this.index = -1;
            this.opened = Date.now();
            this.isOpen = true;
        }

        close() {
            if (!this.isOpen) return;
            this.isOpen = false;
            this.closedAt = Date.now();
        }

        sector(i) {
            const n = this.items.length, a = -Math.PI / 2 + i * Math.PI * 2 / n;
            return { a, a0: a - Math.PI / n, a1: a + Math.PI / n };
        }

        pointer(x, y) {
            const dx = x - this.cx, dy = y - this.cy, d = Math.hypot(dx, dy);
            if (d < R0 - 8) {
                this.index = -1;
                return;
            }
            const n = this.items.length;
            let a = Math.atan2(dy, dx) + Math.PI / 2 + Math.PI / n;
            a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            this.index = Math.floor(a / (Math.PI * 2 / n)) % n;
        }

        key(e) {
            if (!this.isOpen) return false;
            const n = this.items.length;
            if (e.keyCode == 27) this.close();
            else if (e.keyCode == 39 || e.keyCode == 40 || e.keyCode == 9) this.index = (this.index + 1 + n) % n;
            else if (e.keyCode == 37 || e.keyCode == 38) this.index = (this.index - 1 + n) % n;
            else if (e.keyCode == 13) this.run();
            else if (e.keyCode >= 49 && e.keyCode < 49 + n) {
                this.index = e.keyCode - 49;
                this.run();
            }
            return true;
        }

        run() {
            const it = this.items[this.index];
            if (!it) return;
            this.close();
            it.run();
        }

        draw(now) {
            if (!this.canvas || !this.canvas.getParent()) return;
            const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
            let k = this.isOpen ? Math.min(1, (Date.now() - this.opened) / 220) : 1 - Math.min(1, (Date.now() - this.closedAt) / 160);
            if (!this.isOpen && k <= 0) {
                this.canvas.removeFromParent();
                return;
            }
            k = 1 - Math.pow(1 - k, 3);
            ctx.clearRect(0, 0, W, H);
            ctx.fillStyle = "rgba(0,4,8," + (0.62 * k) + ")";
            ctx.fillRect(0, 0, W, H);
            const cx = this.cx, cy = this.cy, n = this.items.length, t = now / 1000;
            /* The rings around, turning */
            ctx.lineWidth = 1;
            for (let r = 0; r < 3; r++) {
                const rr = (R1 + 22 + r * 14) * k;
                ctx.strokeStyle = hexA(C.cyan, 0.25 - r * 0.06);
                HUD.dashedArc(ctx, cx, cy, rr, t * (r % 2 ? -0.4 : 0.3), 2 + r * 3, 6 + r * 4);
            }
            for (let i = 0; i < n; i++) {
                const it = this.items[i], s = this.sector(i), sel = i === this.index;
                const r0 = R0 * k, r1 = (sel ? R1 + 10 : R1) * k, gap = 0.035;
                ctx.beginPath();
                ctx.arc(cx, cy, r1, s.a0 + gap, s.a1 - gap);
                ctx.arc(cx, cy, r0, s.a1 - gap, s.a0 + gap, true);
                ctx.closePath();
                const col = it.color || C.cyan;
                ctx.fillStyle = sel ? hexA(col, 0.28) : it.on ? hexA(col, 0.12) : "rgba(4,20,28,0.88)";
                ctx.fill();
                ctx.strokeStyle = sel ? col : hexA(col, 0.4);
                ctx.lineWidth = sel ? 1.6 : 1;
                if (sel) {
                    ctx.shadowColor = col;
                    ctx.shadowBlur = 14;
                }
                ctx.stroke();
                ctx.shadowBlur = 0;
                ctx.shadowColor = "rgba(0,0,0,0)";
                const rm = (r0 + r1) / 2, lx = cx + Math.cos(s.a) * rm, ly = cy + Math.sin(s.a) * rm;
                text(ctx, String(i + 1), lx, ly - 15, 10, C.dim, "center");
                text(ctx, it.label, lx, ly + 1, 12, sel ? C.hi : it.on ? col : C.text, "center");
                if (it.on) {
                    ctx.fillStyle = col;
                    ctx.fillRect(lx - 8, ly + 12, 16, 2);
                }
            }
            /* The center : what the chosen sector does */
            ctx.beginPath();
            ctx.arc(cx, cy, (R0 - 12) * k, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(2,10,14,0.95)";
            ctx.fill();
            ctx.strokeStyle = C.line;
            ctx.stroke();
            HUD.loader(ctx, cx, cy - 18, 7, t);
            const it = this.items[this.index];
            const lines = it ? (it.hint || it.label).split("\n") : ["COMMAND", "1-" + n + " / ESC"];
            lines.forEach((l, i) => text(ctx, l, cx, cy + 2 + i * 13, 10, it ? C.amber : C.dim, "center"));
        }
    }

    window.RadialMenu = RadialMenu;
})();
