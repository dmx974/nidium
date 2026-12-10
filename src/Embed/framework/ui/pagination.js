/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-pagination page="3" total="20"></ui-pagination>

    page   : the current page (1 based)
    total  : the number of pages
    Events : input { page }
    Keyboard : left / right when focused
*/
(function() {
    const CELL = 36;
    const GAP = 4;

    class Pagination extends UI.Component {
        static get props() {
            return {
                page:  { type: Number, default: 1, layout: true },
                total: { type: Number, default: 1, layout: true }
            };
        }

        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = this.hit(e.layerX);
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        /* The cells : "prev", numbers, "..." and "next" */
        cells() {
            const total = Math.max(1, this.total), page = Math.min(Math.max(1, this.page), total);
            const nums = new Set([1, total, page - 1, page, page + 1]);
            if (page <= 3) { nums.add(2); nums.add(3); nums.add(4); }
            if (page >= total - 2) { nums.add(total - 1); nums.add(total - 2); nums.add(total - 3); }
            const sorted = Array.from(nums).filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
            const cells = ["prev"];
            let last = 0;
            for (const n of sorted) {
                n - last == 2 ? cells.push(last + 1) : n - last > 2 && cells.push("...");
                cells.push(n);
                last = n;
            }
            cells.push("next");
            return cells;
        }

        measure() {
            const n = this.cells().length;
            this.style.height = CELL;
            this.style.width = n * CELL + (n - 1) * GAP;
        }

        hit(x) {
            const i = Math.floor(x / (CELL + GAP));
            return x - i * (CELL + GAP) <= CELL && i >= 0 && i < this.cells().length ? i : -1;
        }

        go(page) {
            page = Math.min(Math.max(1, page), this.total);
            if (page !== this.page) {
                this.page = page;
                this.emit("input", { page });
            }
        }

        onPress(e) {
            if (e.layerX === undefined) {
                return;
            }
            const cell = this.cells()[this.hit(e.layerX)];
            if (cell == "prev") this.go(this.page - 1);
            else if (cell == "next") this.go(this.page + 1);
            else if (typeof cell == "number") this.go(cell);
        }

        onKeyDown(e) {
            if (e.keyCode == 37) this.go(this.page - 1);
            else if (e.keyCode == 39) this.go(this.page + 1);
            else super.onKeyDown(e);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const cells = this.cells();
            ctx.textBaseline = "middle";
            cells.forEach((cell, i) => {
                const x = i * (CELL + GAP);
                const current = cell === this.page;
                const disabled = (cell == "prev" && this.page <= 1) || (cell == "next" && this.page >= this.total);
                const hover = this.tween("h" + i, i === this._hover && cell !== "..." && !disabled ? 1 : 0, 120);
                const sel = this.tween("s" + i, current ? 1 : 0, 180);

                if (hover > 0 || sel > 0) {
                    ctx.globalAlpha = Math.max(hover, sel);
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(x, 0, CELL, h, t.radius);
                    ctx.globalAlpha = sel;
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = t.input;
                    ctx.strokeRect(x + 0.5, 0.5, CELL - 1, h - 1, t.radius);
                    ctx.globalAlpha = 1;
                }

                ctx.globalAlpha = disabled ? 0.4 : 1;
                ctx.fillStyle = current ? t.foreground : t.mutedForeground;
                if (cell == "prev" || cell == "next") {
                    UI.drawIcon(ctx, cell == "prev" ? "ion-chevron-left" : "ion-chevron-right",
                                x + CELL / 2, h / 2, 14, t.foreground);
                } else {
                    UI.setFont(ctx, { fontSize: 14, fontFamily: current ? t.fontFamilyStrong : t.fontFamily });
                    const s = String(cell);
                    ctx.fillStyle = current || hover > 0.5 ? t.foreground : t.mutedForeground;
                    ctx.fillText(s, x + (CELL - ctx.measureText(s).width) / 2, h / 2 + 0.5);
                }
                ctx.globalAlpha = 1;
            });
            if (this.focused && UI.keyboardFocus()) {
                const i = cells.indexOf(this.page);
                ctx.lineWidth = 2;
                ctx.strokeStyle = t.ring;
                ctx.strokeRect(i * (CELL + GAP) - 1, -1, CELL + 2, h + 2, t.radius + 1);
            }
        }
    }

    UI.define("pagination", Pagination);
})();
