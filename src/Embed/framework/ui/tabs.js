/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-tabs value="a" variant="underline">
        <ui-tab value="a" label="Account"></ui-tab>
        <ui-tab value="b" label="Password"></ui-tab>
        <ui-tab-panel value="a">...</ui-tab-panel>
        <ui-tab-panel value="b">...</ui-tab-panel>
    </ui-tabs>

    variant : underline (an indicator slides under the tabs), pills
    Keyboard : left / right (and home / end) when focused
    Events  : input { value } when the selected tab changes

    The headers are painted by <ui-tabs> itself (the <ui-tab> children only
    describe them), only the panel of the selected tab is displayed.
*/
(function() {
    const HEADER = 40;

    class Tab extends UI.Component {
        static get props() {
            return {
                value: { type: String },
                label: { type: String },
                icon:  { type: String }
            };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.display = "none";
        }
        /* A label, a value or an icon changed: the header and the width follow */
        propChanged() {
            const parent = this.getParent();
            parent && parent.childrenChanged && parent.childrenChanged(this);
        }
    }

    class TabPanel extends UI.Component {
        static get props() {
            return { value: { type: String } };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
        }
    }

    class Tabs extends UI.Component {
        static get props() {
            return {
                value:   { type: String },
                variant: { type: String, default: "underline" }
            };
        }

        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexDirection = "column";
            this.style.paddingTop = HEADER + 8;
            this._hover = -1;
            this._rects = [];
            this.on("mousemove", (e) => {
                const i = e.target === this ? this.hit(e.layerX, e.layerY) : -1;
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => {
                this._hover = -1;
                this.requestPaint();
            });
        }

        tabs() {
            return this.getChildren().filter((c) => c instanceof Tab);
        }

        panels() {
            return this.getChildren().filter((c) => c instanceof TabPanel);
        }

        onload() {
            super.onload();
            this.syncTabs();
        }

        /* The tabs and the panels are children that come and go (n-for, scripts): follow them */
        add(child) {
            const r = super.add(child);
            this.childrenChanged(child);
            return r;
        }
        insertBefore(child, ref) {
            const r = super.insertBefore(child, ref);
            this.childrenChanged(child);
            return r;
        }
        removeChild(child) {
            const r = super.removeChild(child);
            this.childrenChanged(child);
            return r;
        }
        childrenChanged(child) {
            if (child instanceof Tab || child instanceof TabPanel) {
                /* Once the rows of an n-for are all in */
                clearTimeout(this._syncTimer);
                this._syncTimer = setTimeout(() => this.syncTabs(), 0);
            }
        }

        /* The first tab is selected when none is, the panels follow, and the width is what the tabs need */
        syncTabs() {
            const tabs = this.tabs();
            if (!this.value && tabs.length) {
                this.value = tabs[0].value;
            }
            this.syncPanels();
            const rects = this.layoutTabs();
            const last = rects[rects.length - 1];
            this.style.minWidth = last ? last.x + last.w + 4 : 0;
            this.style.paddingTop = HEADER + (this.panels().length ? 8 : 0);
            this.requestPaint();
        }

        propChanged(name) {
            if (name == "value") {
                this.syncPanels();
            } else if (name == "variant") {
                this._uiValues && this.syncTabs();
            }
        }

        syncPanels() {
            for (const panel of this.panels()) {
                panel.style.display = panel.value === this.value ? "flex" : "none";
            }
        }

        /* Where each header is : [{ tab, x, w }] */
        layoutTabs() {
            const pills = this.variant == "pills";
            const pad = pills ? 14 : 4;
            const gap = pills ? 2 : 20;
            let x = pills ? 4 : 0;
            this._rects = this.tabs().map((tab) => {
                const font = { fontSize: 14, fontFamily: UI.theme.fontFamilyStrong };
                const w = Math.ceil(UI.measureText(tab.label, font)) + pad * 2 + (tab.icon ? 22 : 0);
                const r = { tab, x, w };
                x += w + gap;
                return r;
            });
            return this._rects;
        }

        hit(x, y) {
            if (y > HEADER) {
                return -1;
            }
            return this.layoutTabs().findIndex((r) => x >= r.x && x < r.x + r.w);
        }

        select(value) {
            if (value === this.value) {
                return;
            }
            this.value = value;
            this.emit("input", { value });
        }

        onPress(e) {
            if (e.target !== this || e.layerX === undefined) {
                return;
            }
            const i = this.hit(e.layerX, e.layerY);
            i >= 0 && !this._rects[i].tab.disabled && this.select(this._rects[i].tab.value);
        }

        onKeyDown(e) {
            const tabs = this.tabs().filter((t) => !t.disabled);
            let i = tabs.findIndex((t) => t.value === this.value);
            switch (e.keyCode) {
                case 37: i = Math.max(0, i - 1); break;
                case 39: i = Math.min(tabs.length - 1, i + 1); break;
                case 36: i = 0; break;
                case 35: i = tabs.length - 1; break;
                default: return super.onKeyDown(e);
            }
            tabs[i] && this.select(tabs[i].value);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const pills = this.variant == "pills";
            const rects = this.layoutTabs();
            const sel = Math.max(0, rects.findIndex((r) => r.tab.value === this.value));
            const cur = rects[sel];

            /* The indicator slides to the selected header */
            const ix = cur ? this.tween("ix", cur.x, 260, UI.ease.inOut) : 0;
            const iw = cur ? this.tween("iw", cur.w, 260, UI.ease.inOut) : 0;

            if (pills) {
                ctx.fillStyle = t.muted;
                const total = rects.length ? rects[rects.length - 1].x + rects[rects.length - 1].w + 4 : 0;
                ctx.fillRect(0, 0, total, HEADER - 4, t.radius + 2);
                ctx.fillStyle = t.background == "#ffffff" ? "#ffffff" : t.accent;
                ctx.fillRect(ix, 4, iw, HEADER - 12, t.radius);
                if (t.name == "light") {
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = t.border;
                    ctx.strokeRect(ix + 0.5, 4.5, iw - 1, HEADER - 13, t.radius);
                }
            } else {
                ctx.fillStyle = t.border;
                ctx.fillRect(0, HEADER - 1, w, 1);
                ctx.fillStyle = t.primary;
                ctx.fillRect(ix, HEADER - 2, iw, 2, 1);
            }

            const cy = pills ? (HEADER - 4) / 2 : HEADER / 2 - 1;
            ctx.textBaseline = "middle";
            rects.forEach((r, i) => {
                const active = i === sel;
                const hover = this.tween("h" + i, i === this._hover && !r.tab.disabled ? 1 : 0, 120);
                ctx.globalAlpha = r.tab.disabled ? 0.45 : 1;
                ctx.fillStyle = active ? t.foreground : UI.mix(t.mutedForeground.length == 7 ? t.mutedForeground : "#a1a1aa",
                                                               t.name == "dark" ? "#ffffff" : "#000000", hover * 0.6);
                const font = { fontSize: 14, fontFamily: active ? t.fontFamilyStrong : t.fontFamily };
                let x = r.x + (pills ? 14 : 4);
                if (r.tab.icon) {
                    UI.drawIcon(ctx, r.tab.icon, x + 7, cy, 15, ctx.fillStyle);
                    x += 22;
                }
                UI.setFont(ctx, font);
                ctx.fillText(r.tab.label, x, cy + 0.5);
            });
            ctx.globalAlpha = 1;

            if (this.focused && UI.keyboardFocus() && cur) {
                ctx.lineWidth = 2;
                ctx.strokeStyle = t.ring;
                ctx.strokeRect(cur.x - 1, -1, cur.w + 2, HEADER + 0, t.radius);
            }
        }
    }

    UI.define("tab", Tab);
    UI.define("tab-panel", TabPanel);
    UI.define("tabs", Tabs);
})();
