/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The hologram : every canvas of the application as a plane in depth (its
    depth in the tree, or its rank in the order of composition), turning
    slowly. A plane flashes amber when its element asks to be painted again,
    the hovered one is highlighted in the application, a click selects it.
    Drag to turn it, the wheel to zoom, Shift + wheel to spread the planes.
*/
(function() {
    const { C, clamp, text, hexA } = HUD;

    class Holo {
        constructor(p) {
            this.p = p;
            this.data = null;
            this.yaw = -0.55;
            this.base = -0.55;
            this.sway = 0;
            this.pitch = 0.42;
            this.zoom = 1;
            this.spread = 1;
            this.mode = "depth";
            this.spin = false;
            this.focusId = 0;
            this.spinPause = 0;
            this.hover = 0;
            this.selected = 0;
            this.flash = new Map();
            this.quads = [];
            this.onHover = null;
            this.onPick = null;
            this.buttons = [];
            this._drag = null;
        }

        clear() {
            this.reset();
            this.data = this.error = this._drag = null;
            this.hover = this.selected = 0;
            this.flash.clear();
            this.byId = new Map();
            this.quads = [];
        }

        setData(data) {
            this.error = null;
            // A cached preview can seed the view while sampling is frozen.
            this.data = { width: data.width, height: data.height, layers: data.layers };
            const byId = new Map();
            for (const l of data.layers) byId.set(l.id, l);
            this.byId = byId;
            let order = 0;
            for (const l of data.layers) l.order = order++;
            this.visibleCount = data.layers.filter(l => l.visible).length;
            this.surfaceCount = data.layers.filter(l => l.own).length;
            this.maxDepth = data.layers.reduce((m, l) => Math.max(m, l.depth), 1);
        }

        /* The parts of the window the last frame drew : drawn on the base of the stack */
        damage(rects, now, partial) {
            this.damageRects = rects;
            this.damageAt = now;
            this.damagePartial = partial;
        }

        repainted(ids, now) {
            for (const id of ids) this.flash.set(id, now);
        }

        // Keep the pivot in target coordinates. Recompute it from the live
        // layer on every layout change, including when switching depth modes.
        focus(id) {
            this.focusId = id;
            this.zoom = 1;
            this.spin = false;
            this.base = -0.38;
            this.sway = 0;
            this.pitch = 0.26;
        }

        reset() {
            this.focusId = 0;
            this.base = -0.55;
            this.sway = 0;
            this.pitch = 0.42;
            this.zoom = this.spread = 1;
        }

        /* World (the application, centered) to the screen of the panel */
        projector() {
            const p = this.p, d = this.data;
            const AW = d.width || 1, AH = d.height || 1;
            const n = this.mode == "depth" ? this.maxDepth : Math.max(1, d.layers.length);
            const zStep = (this.mode == "depth" ? 46 : Math.max(3, 340 / n)) * this.spread;
            const zMid = n * zStep / 2;
            const zOf = l => (this.mode == "depth" ? l.depth : l.order) * zStep - zMid;
            const pivot = this.byId.get(this.focusId);
            const cx = pivot ? pivot.x + pivot.w / 2 : AW / 2;
            const cy0 = pivot ? pivot.y + pivot.h / 2 : AH / 2;
            const cz = pivot ? zOf(pivot) : 0;
            const full = Math.min((p.w - 60) / (AW * 1.22), (p.h - 102) / (AH * 1.28));
            const focus = pivot && Math.min((p.w - 64) / Math.max(36, pivot.w * 1.45),
                                             (p.h - 134) / Math.max(36, pivot.h * 1.65));
            const fit = Math.max(0.01, pivot ? Math.max(full, Math.min(7, focus)) : full) * this.zoom;
            const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
            const F = 1600, cx0 = p.w / 2, centerY = p.h / 2;
            return {
                z: zOf,
                at: (x, y, z) => {
                    const X = x - cx, Y = y - cy0;
                    z -= cz;
                    /* yaw around the vertical axis, then pitch */
                    const x1 = X * cy + z * sy, z1 = -X * sy + z * cy;
                    const y2 = Y * cp - z1 * sp, z2 = Y * sp + z1 * cp;
                    const s = F / Math.max(F * 0.45, F + z2 * fit) * fit;
                    return [cx0 + x1 * s, centerY + y2 * s, z2];
                }
            };
        }

        draw(now) {
            const p = this.p, ctx = p.ctx;
            HUD.frame(p, null, now);
            this.buttons = [];
            if (!this.data) {
                const app = window.Inspector;
                const message = app.link !== "LIVE" ? "Waiting for a Nidium application"
                    : p.sources.paused ? "Resume JavaScript with F8 to read the layers"
                    : this.error || "Reading layers…";
                HUD.label(ctx, message, p.w / 2, p.h / 2, 13, C.dim, false, "center", p.w - 24);
                return;
            }
            /* It sways around the angle chosen (never seen from the edge) */
            if (this.spin && !this._drag && now > this.spinPause) this.sway += 0.006;
            this.yaw = this.base + 0.5 * Math.sin(this.sway);
            const P = this.projector(), d = this.data;
            ctx.save();
            ctx.beginPath();
            ctx.rect(2, 30, p.w - 4, p.h - 32);
            ctx.clip();
            if (!this.focusId) this.drawFloor(ctx, P, now);
            /* The planes, the farthest first */
            const quads = [];
            for (const l of d.layers) {
                if (l.w < 1 || l.h < 1) continue;
                const z = P.z(l);
                const pts = [P.at(l.x, l.y, z), P.at(l.x + l.w, l.y, z), P.at(l.x + l.w, l.y + l.h, z), P.at(l.x, l.y + l.h, z)];
                quads.push({ l, pts, depth: (pts[0][2] + pts[1][2] + pts[2][2] + pts[3][2]) / 4 });
            }
            quads.sort((a, b) => b.depth - a.depth);
            if (this.focusId) {
                const pivot = quads.findIndex(q => q.l.id === this.focusId);
                if (pivot !== -1) quads.push(...quads.splice(pivot, 1));
            }
            this.quads = quads;
            /* The links of each plane to its parent */
            ctx.lineWidth = 1;
            ctx.strokeStyle = hexA(C.cyan, 0.10);
            ctx.beginPath();
            for (const q of quads) {
                const parent = this.byId.get(q.l.parent);
                if (!parent || parent.w < 1) continue;
                const a = P.at(q.l.x + q.l.w / 2, q.l.y + q.l.h / 2, P.z(q.l));
                const b = P.at(parent.x + parent.w / 2, parent.y + parent.h / 2, P.z(parent));
                ctx.moveTo(a[0], a[1]);
                ctx.lineTo(b[0], b[1]);
            }
            ctx.stroke();
            const placed = [];
            for (const q of quads) {
                const l = q.l, pts = q.pts;
                const f = this.flash.get(l.id);
                const fa = f ? Math.max(0, 1 - (now - f) / 700) : 0;
                if (f && fa <= 0) this.flash.delete(l.id);
                const hov = l.id === this.hover, sel = l.id === this.selected;
                ctx.globalAlpha = this.focusId && !sel && !hov ? 0.18 : 1;
                const op = l.visible ? 0.35 + 0.65 * l.opacity : 0.15;
                ctx.beginPath();
                ctx.moveTo(pts[0][0], pts[0][1]);
                for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
                ctx.closePath();
                let fill = hexA(C.cyan, 0.025 + 0.04 * op);
                if (l.own) fill = hexA(C.violet, 0.06 + 0.05 * op);
                if (fa > 0) fill = hexA(C.amber, 0.08 + 0.35 * fa);
                if (hov) fill = hexA(C.cyan, 0.14);
                if (sel) fill = hexA(C.amber, 0.22);
                ctx.fillStyle = fill;
                ctx.fill();
                ctx.lineWidth = hov || sel ? 1.6 : 1;
                ctx.strokeStyle = sel ? C.amber : hov ? C.hi : fa > 0 ? hexA(C.amber, 0.5 + fa / 2) :
                                  l.visible ? hexA(C.cyan, 0.18 + 0.42 * op) : hexA(C.red, 0.40);
                if (!l.visible) HUD.dash(ctx, [4, 4]);
                ctx.stroke();
                if (!l.visible) HUD.dash(ctx, []);
                /* The clip of the plane : where its children are cut */
                if (l.clips && l.depth > 0) {
                    ctx.fillStyle = hexA(C.pink, 0.7);
                    for (const pt of pts) ctx.fillRect(pt[0] - 1.5, pt[1] - 1.5, 3, 3);
                }
                const area = Math.abs((pts[1][0] - pts[0][0]) * (pts[3][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[3][0] - pts[0][0]));
                const lx = pts[0][0] + 4, ly = pts[0][1] + 8;
                const free = !this.focusId && placed.length < 20 && area > 3600 && !placed.some((q) => Math.abs(q[0] - lx) < 90 && Math.abs(q[1] - ly) < 12);
                if (free || hov || sel) {
                    placed.push([lx, ly]);
                    text(ctx, l.tag + (l.name ? "#" + l.name : ""), pts[0][0] + 4, pts[0][1] + 8, 10, sel ? C.amber : hov ? C.hi : hexA(C.cyan, 0.55 + 0.3 * op));
                }
            }
            ctx.globalAlpha = 1;
            if (!this.focusId) this.drawDamage(ctx, P, now);
            ctx.restore();
            this.drawHud(ctx, now);
        }

        drawDamage(ctx, P, now) {
            const r = this.damageRects;
            if (!r || !r.length) return;
            const a = Math.max(0, 1 - (now - this.damageAt) / 900);
            if (a <= 0) return;
            const z = P.z({ depth: 0, order: 0 }) - 30 * this.spread;
            ctx.lineWidth = 1.2;
            for (let i = 0; i + 3 < r.length; i += 4) {
                const pts = [P.at(r[i], r[i + 1], z), P.at(r[i] + r[i + 2], r[i + 1], z), P.at(r[i] + r[i + 2], r[i + 1] + r[i + 3], z), P.at(r[i], r[i + 1] + r[i + 3], z)];
                ctx.beginPath();
                ctx.moveTo(pts[0][0], pts[0][1]);
                for (let k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
                ctx.closePath();
                ctx.fillStyle = "rgba(255,106,213," + (0.10 * a) + ")";
                ctx.fill();
                ctx.strokeStyle = "rgba(255,106,213," + (0.85 * a) + ")";
                ctx.stroke();
            }
            const p0 = P.at(r[0], r[1], z);
            text(ctx, (this.damagePartial ? "DAMAGE " : "FULL REDRAW ") + Math.round(r.length / 4) + " RECT", p0[0] + 4, p0[1] - 8, 10, "rgba(255,106,213," + a + ")");
        }

        drawFloor(ctx, P, now) {
            const d = this.data, AW = d.width, AH = d.height;
            const zb = P.z({ depth: 0, order: 0 }) - 60 * this.spread;
            /* Concentric rings under the stack, one of them turning */
            const c = P.at(AW / 2, AH / 2, zb);
            ctx.strokeStyle = hexA(C.cyan, 0.10);
            ctx.lineWidth = 1;
            for (let r = 1; r <= 4; r++) {
                ctx.beginPath();
                for (let i = 0; i <= 64; i++) {
                    const a = i / 64 * Math.PI * 2, rr = r * Math.max(AW, AH) * 0.18;
                    const q = P.at(AW / 2 + Math.cos(a) * rr, AH / 2 + Math.sin(a) * rr, zb);
                    if (i) ctx.lineTo(q[0], q[1]);
                    else ctx.moveTo(q[0], q[1]);
                }
                ctx.stroke();
            }
            const a0 = now / 900;
            ctx.strokeStyle = hexA(C.cyan, 0.35);
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = 0; i <= 16; i++) {
                const a = a0 + i / 16 * 1.2, rr = 3 * Math.max(AW, AH) * 0.18;
                const q = P.at(AW / 2 + Math.cos(a) * rr, AH / 2 + Math.sin(a) * rr, zb);
                if (i) ctx.lineTo(q[0], q[1]);
                else ctx.moveTo(q[0], q[1]);
            }
            ctx.stroke();
            ctx.fillStyle = C.cyan;
            ctx.fillRect(c[0] - 2, c[1] - 2, 4, 4);
            /* The axis of depth */
            const top = P.at(AW / 2, AH / 2, -zb);
            ctx.strokeStyle = hexA(C.cyan, 0.18);
            HUD.dash(ctx, [2, 5]);
            ctx.beginPath();
            ctx.moveTo(c[0], c[1]);
            ctx.lineTo(top[0], top[1]);
            ctx.stroke();
            HUD.dash(ctx, []);
        }

        drawHud(ctx, now) {
            const p = this.p, d = this.data;
            HUD.rect(ctx, 1, 1, p.w - 2, 43, C.panel);
            let x = 12;
            const add = (label, on, fn) => {
                const button = HUD.button(ctx, x, 11, label, on);
                this.buttons.push({ ...button, fn });
                x += button.w + 5;
            };
            add("Rotate", this.spin, () => { this.spin = !this.spin; });
            add(this.mode == "depth" ? "Tree depth" : "Draw order", true, () => {
                this.mode = this.mode == "depth" ? "order" : "depth";
            });
            add("Focus", !!this.focusId, () => this.focusId ? this.reset() : this.focus(this.selected));
            add("Reset", false, () => this.reset());
            if (p.w > x + 180) text(ctx, d.layers.length + " layers  /  " + this.surfaceCount + " surfaces", p.w - 14, 22, 11, C.dim, "right");
            HUD.rect(ctx, 1, p.h - 35, p.w - 2, 34, C.panel);
            const pivot = this.byId.get(this.focusId);
            if (pivot) {
                HUD.iconLabel(ctx, "focus", pivot.tag + "   " + Math.round(pivot.w) + " × " + Math.round(pivot.h),
                    12, p.h - 18, { size: 15, font: 12, color: C.amber });
            } else {
                let lx = 12;
                for (const [col, title] of [[C.cyan,"Canvas"], [C.violet,"Surface"], [C.amber,"Repaint"], [C.pink,"Clip"]]) {
                    HUD.iconLabel(ctx, "status-dot", title, lx, p.h - 18, { size: 7, gap: 5, font: 11, ink: col });
                    lx += 67;
                }
            }
            if (p.w >= 600) HUD.label(ctx, "Drag to rotate    Scroll to zoom    Shift + scroll to spread", p.w - 12, p.h - 18, 11, C.dim, false, "right");
        }

        hit(x, y) {
            if (y < 44 || y >= this.p.h - 35) return 0;
            for (let i = this.quads.length - 1; i >= 0; i--) {
                const q = this.quads[i];
                if (q.l.depth == 0) continue;
                if (inQuad(q.pts, x, y)) return q.l.id;
            }
            return 0;
        }

        mouse(type, x, y, e) {
            if (type == "down") {
                for (const b of this.buttons) {
                    if (HUD.inRect(b, x, y)) { b.fn(); return true; }
                }
                this._drag = { x, y, base: this.base, pitch: this.pitch, moved: false };
                return true;
            }
            if (type == "move") {
                if (this._drag) {
                    const dx = x - this._drag.x, dy = y - this._drag.y;
                    if (Math.abs(dx) + Math.abs(dy) > 3) this._drag.moved = true;
                    this.base = this._drag.base + dx * 0.008;
                    this.pitch = clamp(this._drag.pitch + dy * 0.006, -1.4, 1.4);
                    this.spinPause = Date.now() + 5000;
                    return true;
                }
                const id = this.hit(x, y);
                if (id !== this.hover) {
                    this.hover = id;
                    this.onHover && this.onHover(id);
                }
                return true;
            }
            if (type == "up") {
                const drag = this._drag;
                this._drag = null;
                if (drag && !drag.moved) {
                    const id = this.hit(x, y);
                    if (id && this.onPick) this.onPick(id);
                }
                return true;
            }
            if (type == "leave") {
                if (this.hover) {
                    this.hover = 0;
                    this.onHover && this.onHover(0);
                }
            }
            if (type == "wheel") {
                if (e && e.shiftKey) this.spread = clamp(this.spread * (e.deltaY > 0 ? 0.9 : 1.1), 0.2, 4);
                else this.zoom = clamp(this.zoom * (e.deltaY > 0 ? 0.92 : 1.08), 0.3, 4);
                return true;
            }
            return false;
        }
    }

    function inQuad(pts, x, y) {
        let sign = 0;
        for (let i = 0; i < 4; i++) {
            const a = pts[i], b = pts[(i + 1) % 4];
            const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
            if (c === 0) continue;
            const s = c > 0 ? 1 : -1;
            if (!sign) sign = s;
            else if (s !== sign) return false;
        }
        return true;
    }

    window.Holo = Holo;
})();
