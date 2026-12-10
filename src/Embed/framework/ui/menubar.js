/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-menubar menus='{"File": ["New", "Open", "-", "Quit"], "Edit": ["Undo", "Redo"]}'></ui-menubar>

    menus  : { title: [item...] }, an item is a string, "-" (a separator) or
             { label, shortcut, disabled }
    Opens the menu in a floating panel (UI.layer()), another title opens its menu while one is
    open. Keyboard : left / right / up / down / Enter / Escape.
    Events : select { menu, item, index }
*/
(function() {
    const Elements = require("Elements");
    const ROW = 30;

    const labelOf = (item) => typeof item == "string" ? item : item.label;

    class MenuPanel extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.coating = 12;
            this.style.position = "absolute";
            this.owner = null;
            this.items = [];
            this.index = -1;
            this._open = Date.now();
            this.on("mousemove", (e) => {
                const i = this.rowAt(e.layerY);
                if (i !== this.index) {
                    this.index = i;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => { this.index = -1; this.requestPaint(); });
        }

        setItems(items) {
            this.items = items;
            let w = 0;
            for (const item of items) {
                if (item != "-") {
                    w = Math.max(w, UI.measureText(labelOf(item), { fontSize: 14 }) +
                                    (item.shortcut ? UI.measureText(item.shortcut, { fontSize: 12 }) + 32 : 0));
                }
            }
            this.style.width = Math.max(160, Math.ceil(w) + 44);
            this.style.height = items.reduce((h, it) => h + (it == "-" ? 9 : ROW), 8);
        }

        rowAt(y) {
            let top = 4;
            for (let i = 0; i < this.items.length; i++) {
                const h = this.items[i] == "-" ? 9 : ROW;
                if (y >= top && y < top + h) {
                    return this.items[i] == "-" || this.items[i].disabled ? -1 : i;
                }
                top += h;
            }
            return -1;
        }

        onPress(e) {
            const i = this.rowAt(e.layerY);
            i >= 0 && this.owner.choose(i);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const a = this.tween("in", 1, 120);
            ctx.globalAlpha = a;
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 16;
            ctx.shadowOffsetY = 6;
            ctx.fillStyle = t.popover;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            ctx.textBaseline = "middle";
            let top = 4;
            this.items.forEach((item, i) => {
                if (item == "-") {
                    ctx.fillStyle = t.border;
                    ctx.fillRect(8, top + 4, w - 16, 1);
                    top += 9;
                    return;
                }
                if (i === this.index) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(4, top, w - 8, ROW, t.radius - 2);
                }
                ctx.globalAlpha = a * (item.disabled ? 0.45 : 1);
                UI.setFont(ctx, { fontSize: 14 });
                ctx.fillStyle = t.popoverForeground;
                ctx.fillText(labelOf(item), 14, top + ROW / 2 + 0.5);
                if (item.shortcut) {
                    UI.setFont(ctx, { fontSize: 12 });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(item.shortcut, w - 14 - ctx.measureText(item.shortcut).width, top + ROW / 2 + 0.5);
                }
                ctx.globalAlpha = a;
                top += ROW;
            });
            ctx.globalAlpha = 1;
        }
    }

    class Menubar extends UI.Component {
        static get props() {
            return { menus: { type: Object, layout: true, default: {} } };
        }
        get interactive() { return true; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.style.height = 40;
            this.style.flexShrink = 0;
            this.openIndex = -1;
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = e.target === this ? this.hit(e.layerX) : -1;
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
                /* While a menu is open, hovering another title opens it */
                if (i >= 0 && this.openIndex >= 0 && i !== this.openIndex) {
                    this.open(i);
                }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        names() {
            return Object.keys(this.menus || {});
        }

        rects() {
            let x = 8;
            return this.names().map((name) => {
                const w = Math.ceil(UI.measureText(name, { fontSize: 14 })) + 24;
                const r = { name, x, w };
                x += w + 2;
                return r;
            });
        }

        hit(x) {
            return this.rects().findIndex((r) => x >= r.x && x < r.x + r.w);
        }

        measure() {
            this.style.height = 40;
        }

        onPress(e) {
            if (e.target !== this || e.layerX === undefined) {
                return;
            }
            const i = this.hit(e.layerX);
            if (i < 0) {
                return;
            }
            i === this.openIndex ? this.close() : this.open(i);
        }

        open(i) {
            this.close(true);
            const r = this.rects()[i];
            if (!r) {
                return;
            }
            this.openIndex = i;
            const layer = UI.layer();

            /* A transparent backdrop closes the menu when pressed outside */
            this._backdrop = new Elements.element({});
            this._backdrop.style.position = "relative";
            this._backdrop.style.left = 0;
            this._backdrop.style.top = 0;
            this._backdrop.style.width = "100%";
            this._backdrop.style.height = "100%";
            this._backdrop.on("mousedown", () => this.close());
            layer.add(this._backdrop);

            this._panel = new MenuPanel({});
            this._panel.owner = this;
            this._panel.setItems(this.menus[r.name]);
            const b = UI.bounds(this);
            this._panel.style.left = b.left + r.x;
            this._panel.style.top = b.top + b.height - 4;
            layer.add(this._panel);
            this.emit("open", { menu: r.name });
            this.requestPaint();
        }

        close(silent = false) {
            if (this._panel) {
                this._panel.removeFromParent();
                this._backdrop.removeFromParent();
                this._panel = this._backdrop = null;
            }
            if (this.openIndex >= 0) {
                this.openIndex = -1;
                silent || this.emit("close", {});
                this.requestPaint();
            }
        }

        choose(index) {
            const menu = this.names()[this.openIndex];
            const item = this.menus[menu][index];
            this.close();
            this.emit("select", { menu, item, index });
        }

        onKeyDown(e) {
            const n = this.names().length;
            const p = this._panel;
            switch (e.keyCode) {
                case 27: this.close(); break;
                case 37: this.open((Math.max(this.openIndex, 0) + n - 1) % n); break;
                case 39: this.open((this.openIndex + 1) % n); break;
                case 40:
                case 38:
                    if (!p) {
                        this.open(Math.max(0, this.openIndex));
                        break;
                    }
                    for (let k = 1; k <= p.items.length; k++) {
                        const i = (p.index + (e.keyCode == 40 ? k : -k) + p.items.length * 2) % p.items.length;
                        if (p.items[i] != "-" && !p.items[i].disabled) {
                            p.index = i;
                            break;
                        }
                    }
                    p.requestPaint();
                    break;
                case 13:
                    p && p.index >= 0 ? this.choose(p.index) : this.open(Math.max(0, this._hover));
                    break;
                default: super.onKeyDown(e);
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, h - 1, w, 1);
            ctx.textBaseline = "middle";
            this.rects().forEach((r, i) => {
                const on = i === this.openIndex;
                const hover = this.tween("h" + i, on ? 1 : (i === this._hover ? 0.7 : 0), 100);
                if (hover > 0) {
                    ctx.globalAlpha = hover;
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(r.x, 6, r.w, h - 12, t.radius - 2);
                    ctx.globalAlpha = 1;
                }
                UI.setFont(ctx, { fontSize: 14, fontFamily: on ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = t.foreground;
                ctx.fillText(r.name, r.x + 12, h / 2 + 0.5);
            });
        }
    }

    UI.define("menubar-panel", MenuPanel);
    UI.define("menubar", Menubar);
})();
