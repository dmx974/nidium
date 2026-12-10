/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-navbar brand="nidium" links='["Docs", "Components", "Blog"]' active="Docs">
        <ui-button size="sm">Sign in</ui-button>     <- the actions, on the right
    </ui-navbar>

    A top bar : the brand, links with an underline that slides to the active
    one, and the children as actions on the right.
    Events : select { link, index }
*/
(function() {
    const BRAND_PAD = 20;

    class Navbar extends UI.Component {
        static get props() {
            return {
                brand:  { type: String, layout: true },
                links:  { type: Array, layout: true, default: [] },
                active: { type: String }
            };
        }
        get interactive() { return true; }

        constructor(attributes) {
            super(attributes);
            this.style.height = 56;
            this.style.flexDirection = "row";
            this.style.alignItems = "center";
            this.style.justifyContent = "flex-end";
            this.style.paddingRight = 16;
            this.style.flexShrink = 0;
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = e.target === this ? this.hit(e.layerX, e.layerY) : -1;
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        layoutLinks() {
            const t = UI.theme;
            let x = BRAND_PAD;
            const brandW = this.brand ? Math.ceil(UI.measureText(this.brand, { fontSize: 17, fontFamily: t.fontFamilyStrong })) : 0;
            x += brandW ? brandW + 14 + 32 : 0;
            return { brandW, rects: (this.links || []).map((link) => {
                const w = Math.ceil(UI.measureText(link, { fontSize: 14, fontFamily: t.fontFamilyStrong }));
                const r = { link, x, w };
                x += w + 28;
                return r;
            }), end: x };
        }

        measure() {
            /* The actions start after the links */
            this.style.paddingLeft = Math.ceil(this.layoutLinks().end);
        }

        hit(x, y) {
            return this.layoutLinks().rects.findIndex((r) => x >= r.x - 8 && x <= r.x + r.w + 8);
        }

        onPress(e) {
            if (e.target !== this || e.layerX === undefined) {
                return;
            }
            const i = this.hit(e.layerX, e.layerY);
            if (i >= 0) {
                const link = this.links[i];
                this.active = link;
                this.emit("select", { link, index: i });
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, h - 1, w, 1);

            const { rects } = this.layoutLinks();
            ctx.textBaseline = "middle";
            if (this.brand) {
                ctx.fillStyle = t.primary;
                ctx.fillRect(BRAND_PAD, h / 2 - 9, 6, 18, 3);
                UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText(this.brand, BRAND_PAD + 14, h / 2 + 0.5);
            }
            const cur = rects.find((r) => r.link === this.active);
            const ux = cur ? this.tween("ux", cur.x, 240, UI.ease.inOut) : 0;
            const uw = cur ? this.tween("uw", cur.w, 240, UI.ease.inOut) : 0;
            rects.forEach((r, i) => {
                const hover = this.tween("h" + i, i === this._hover ? 1 : 0, 120);
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = r === cur ? t.foreground : UI.mix(t.mutedForeground, t.foreground, hover);
                ctx.fillText(r.link, r.x, h / 2 + 0.5);
            });
            if (cur) {
                ctx.fillStyle = t.primary;
                ctx.fillRect(ux, h - 3, uw, 3, 1.5);
            }
        }
    }

    UI.define("navbar", Navbar);
})();
