/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-breadcrumb items='["Home", "Docs", "Kit"]'></ui-breadcrumb>

    items  : strings (or { label }), the last one is the current page
    Events : select { index, item } when an item that isn't the last is pressed
*/
(function() {
    const FONT = 14;
    const GAP = 18;

    class Breadcrumb extends UI.Component {
        static get props() {
            return { items: { type: Array, layout: true, default: [] } };
        }

        constructor(attributes) {
            super(attributes);
            this._hover = -1;
            this.style.flexShrink = 0;
            this.on("mousemove", (e) => {
                const i = this.hit(e.layerX);
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        label(item) {
            return typeof item == "string" ? item : item.label;
        }

        /* [{ x, w }] */
        rects() {
            let x = 0;
            const items = this.items || [];
            return items.map((item, i) => {
                const last = i == items.length - 1;
                const w = Math.ceil(UI.measureText(this.label(item), {
                    fontSize: FONT, fontFamily: last ? UI.theme.fontFamilyStrong : UI.theme.fontFamily
                }));
                const r = { x, w };
                x += w + GAP;
                return r;
            });
        }

        measure() {
            const r = this.rects();
            this.style.height = 28;
            this.style.width = r.length ? r[r.length - 1].x + r[r.length - 1].w + 2 : 0;
        }

        hit(x) {
            const r = this.rects();
            const i = r.findIndex((q) => x >= q.x - 4 && x <= q.x + q.w + 4);
            return i >= 0 && i < r.length - 1 ? i : -1;
        }

        onPress(e) {
            if (e.layerX === undefined) {
                return;
            }
            const i = this.hit(e.layerX);
            i >= 0 && this.emit("select", { index: i, item: this.items[i] });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const rects = this.rects();
            ctx.textBaseline = "middle";
            rects.forEach((r, i) => {
                const last = i == rects.length - 1;
                const hover = this.tween("h" + i, i === this._hover ? 1 : 0, 120);
                const color = last ? t.foreground : UI.mix(t.mutedForeground, t.foreground, hover);
                UI.setFont(ctx, { fontSize: FONT, fontFamily: last ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = color;
                ctx.fillText(this.label(this.items[i]), r.x, h / 2 + 0.5);
                if (hover > 0 && !last) {
                    ctx.globalAlpha = hover;
                    ctx.fillRect(r.x, h / 2 + 9, r.w, 1);
                    ctx.globalAlpha = 1;
                }
                if (!last) {
                    UI.drawIcon(ctx, "ion-chevron-right", r.x + r.w + GAP / 2, h / 2, 11, t.mutedForeground);
                }
            });
        }
    }

    UI.define("breadcrumb", Breadcrumb);
})();
