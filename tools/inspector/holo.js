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
            this.spin = true;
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

        setData(data) {
            this.data = data;
            const byId = new Map();
            for (const l of data.layers) byId.set(l.id, l);
            this.byId = byId;
            let order = 0;
            for (const l of data.layers) l.order = order++;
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

        /* World (the application, centered) to the screen of the panel */
        projector() {
            const p = this.p, d = this.data;
            const AW = d.width || 1, AH = d.height || 1;
            const n = this.mode == "depth" ? this.maxDepth : Math.max(1, d.layers.length);
            const zStep = (this.mode == "depth" ? 46 : Math.max(3, 340 / n)) * this.spread;
            const zMid = n * zStep / 2;
            const fit = Math.min((p.w - 80) / (AW * 1.25), (p.h - 90) / (AH * 1.35)) * this.zoom;
            const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
            const F = 1400, cx0 = p.w / 2, cy0 = p.h / 2 + 18;
            return {
                z: (l) => (this.mode == "depth" ? l.depth : l.order) * zStep - zMid,
                at: (x, y, z) => {
                    const X = x - AW / 2, Y = y - AH / 2;
                    /* yaw around the vertical axis, then pitch */
                    const x1 = X * cy + z * sy, z1 = -X * sy + z * cy;
                    const y2 = Y * cp - z1 * sp, z2 = Y * sp + z1 * cp;
                    const s = F / (F + z2 * fit) * fit;
                    return [cx0 + x1 * s, cy0 + y2 * s, z2];
                }
            };
        }

        draw(now) {
            const p = this.p, ctx = p.ctx;
            HUD.frame(p, null, now);
            this.buttons = [];
            if (!this.data) {
                text(ctx, "WAITING FOR THE LAYER TREE...", p.w / 2, p.h / 2, 13, C.dim, "center");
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
            this.drawFloor(ctx, P, now);
            /* The planes, the farthest first */
            const quads = [];
            for (const l of d.layers) {
                if (l.w < 1 || l.h < 1) continue;
                const z = P.z(l);
                const pts = [P.at(l.x, l.y, z), P.at(l.x + l.w, l.y, z), P.at(l.x + l.w, l.y + l.h, z), P.at(l.x, l.y + l.h, z)];
                quads.push({ l, pts, depth: (pts[0][2] + pts[1][2] + pts[2][2] + pts[3][2]) / 4 });
            }
            quads.sort((a, b) => b.depth - a.depth);
            this.quads = quads;
            /* The links of each plane to its parent */
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(79,227,255,0.10)";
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
                const op = l.visible ? 0.35 + 0.65 * l.opacity : 0.15;
                ctx.beginPath();
                ctx.moveTo(pts[0][0], pts[0][1]);
                for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
                ctx.closePath();
                let fill = "rgba(79,227,255," + (0.025 + 0.05 * op) + ")";
                if (l.own) fill = "rgba(177,140,255," + (0.05 + 0.06 * op) + ")";
                if (fa > 0) fill = "rgba(255,177,59," + (0.08 + 0.4 * fa) + ")";
                if (hov) fill = "rgba(79,227,255,0.22)";
                if (sel) fill = "rgba(255,177,59,0.2)";
                ctx.fillStyle = fill;
                ctx.fill();
                ctx.lineWidth = hov || sel ? 1.6 : 1;
                ctx.strokeStyle = sel ? C.amber : hov ? C.hi : fa > 0 ? hexA(C.amber, 0.5 + fa / 2) :
                                  l.visible ? "rgba(79,227,255," + (0.18 + 0.5 * op) + ")" : "rgba(255,77,94,0.35)";
                if (!l.visible) HUD.dash(ctx, [4, 4]);
                if (fa > 0 || hov || sel) {
                    ctx.shadowColor = sel || fa > 0 ? C.amber : C.cyan;
                    ctx.shadowBlur = 10;
                }
                ctx.stroke();
                ctx.shadowBlur = 0;
                ctx.shadowColor = "rgba(0,0,0,0)";
                HUD.dash(ctx, []);
                /* The clip of the plane : where its children are cut */
                if (l.clips && l.depth > 0) {
                    ctx.fillStyle = "rgba(255,106,213,0.7)";
                    for (const pt of pts) ctx.fillRect(pt[0] - 1.5, pt[1] - 1.5, 3, 3);
                }
                const area = Math.abs((pts[1][0] - pts[0][0]) * (pts[3][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[3][0] - pts[0][0]));
                const lx = pts[0][0] + 4, ly = pts[0][1] + 8;
                const free = !placed.some((q) => Math.abs(q[0] - lx) < 90 && Math.abs(q[1] - ly) < 12);
                if ((area > 2600 && free && placed.length < 40) || hov || sel) {
                    placed.push([lx, ly]);
                    text(ctx, l.tag + (l.name ? "#" + l.name : ""), pts[0][0] + 4, pts[0][1] + 8, 10, sel ? C.amber : hov ? C.hi : hexA(C.cyan, 0.55 + 0.3 * op));
                }
            }
            this.drawDamage(ctx, P, now);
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
            ctx.strokeStyle = "rgba(79,227,255,0.10)";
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
            ctx.strokeStyle = "rgba(79,227,255,0.45)";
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
            ctx.strokeStyle = "rgba(79,227,255,0.2)";
            HUD.dash(ctx, [2, 5]);
            ctx.beginPath();
            ctx.moveTo(c[0], c[1]);
            ctx.lineTo(top[0], top[1]);
            ctx.stroke();
            HUD.dash(ctx, []);
        }

        drawHud(ctx, now) {
            const p = this.p, d = this.data;
            const vis = d.layers.filter((l) => l.visible).length;
            const own = d.layers.filter((l) => l.own).length;
            const lines = [
                ["CANVASES", String(d.layers.length)], ["VISIBLE", String(vis)], ["SURFACES", String(own)],
                ["DEPTH", String(this.maxDepth)], ["YAW", Math.round(((this.yaw * 180 / Math.PI) % 360 + 360) % 360) + "°"],
                ["PITCH", Math.round(this.pitch * 180 / Math.PI) + "°"]
            ];
            lines.forEach(([k, v], i) => {
                text(ctx, k, 16, 46 + i * 16, 10, C.dim);
                text(ctx, v, 92, 46 + i * 16, 11, C.text);
            });
            /* The buttons */
            let x = p.w - 14;
            const add = (label, on, fn, color) => {
                const w = HUD.textWidth(ctx, label, 11) + 18;
                x -= w + 6;
                this.buttons.push(Object.assign(HUD.button(ctx, x, 38, label, on, color), { fn }));
            };
            add("RESET", false, () => { this.base = -0.55; this.sway = 0; this.pitch = 0.42; this.zoom = 1; this.spread = 1; });
            add(this.mode == "depth" ? "Z: TREE DEPTH" : "Z: COMPOSITION ORDER", true, () => { this.mode = this.mode == "depth" ? "order" : "depth"; });
            add("SWAY", this.spin, () => { this.spin = !this.spin; });
            /* The legend */
            const ly = p.h - 22;
            const legend = [[C.cyan, "CANVAS"], [C.violet, "OWN SURFACE"], [C.amber, "REPAINT"], [C.pink, "CLIPS CHILDREN"], [C.red, "HIDDEN"]];
            let lx = 16;
            for (const [col, label] of legend) {
                ctx.fillStyle = col;
                ctx.fillRect(lx, ly - 4, 8, 8);
                text(ctx, label, lx + 13, ly, 10, C.dim);
                lx += HUD.textWidth(ctx, label, 10) + 30;
            }
            text(ctx, "DRAG: ROTATE  WHEEL: ZOOM  SHIFT+WHEEL: SPREAD  CLICK: SELECT", p.w - 16, ly, 10, C.dim, "right");
        }

        hit(x, y) {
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
