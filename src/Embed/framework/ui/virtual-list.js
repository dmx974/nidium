/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-virtual-list id="big" count="100000" row-height="40" style="height: 300px"></ui-virtual-list>

    big.renderRow = (index, row) => {
        row.title = `Item ${index}`;
        row.subtitle = "...";
        row.icon = "ion-person";
    };

    Only the rows in view exist (about height / rowHeight + 2, recycled while
    scrolling), whatever the count. Wheel scrolling is smooth with inertia
    (UI.Scroller), with an overlay scrollbar.

    count, rowHeight, selected (-1 for none), renderRow(index, row)
    row (<ui-virtual-row>) : title, subtitle, icon, trailing, and an optional
    row.paintContent = (ctx, w, h, index) => {} to draw the row by hand
    scrollToIndex(index, animate), scrollTo(y)
    Events : select { index }, scroll { top } (where it is, once its rows are there)
    Keyboard : up / down / page up / page down / home / end
*/
(function() {
    const Elements = require("Elements");

    class VirtualRow extends UI.Component {
        static get props() {
            return {
                title:    { type: String },
                subtitle: { type: String },
                icon:     { type: String },
                trailing: { type: String }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.index = -1;
            this.owner = null;
            this.style.position = "relative";
            this.style.left = 0;
            this.style.width = "100%";
        }

        onPress() {
            this.owner && this.index >= 0 && this.owner.select(this.index);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const o = this.owner;
            if (this.index < 0 || !o) {
                return;
            }
            const sel = o.selected === this.index;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 100);
            if (sel || hover > 0) {
                ctx.globalAlpha = sel ? 1 : hover;
                ctx.fillStyle = t.accent;
                ctx.fillRect(4, 1, w - 8, h - 2, t.radius - 2);
                ctx.globalAlpha = 1;
            }
            if (sel) {
                ctx.fillStyle = t.primary;
                ctx.fillRect(4, h / 2 - 8, 3, 16, 1.5);
            }
            if (this.paintContent) {
                return this.paintContent(ctx, w, h, this.index);
            }
            ctx.textBaseline = "middle";
            let x = 16;
            if (this.icon) {
                UI.drawIcon(ctx, this.icon, x + 10, h / 2, 18, t.mutedForeground);
                x += 34;
            }
            const two = !!this.subtitle;
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title, x, two ? h / 2 - 8 : h / 2 + 0.5);
            if (two) {
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.subtitle, x, h / 2 + 9);
            }
            if (this.trailing) {
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.trailing, w - 16 - ctx.measureText(this.trailing).width, h / 2 + 0.5);
            }
        }
    }

    class VirtualList extends UI.Component {
        static get props() {
            return {
                count:     { type: Number, default: 0 },
                rowHeight: { type: Number, default: 36 },
                selected:  { type: Number, default: -1 },
                renderRow: { type: Function }
            };
        }

        get interactive() { return false; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.overflow = false;
            this.style.flexDirection = "row";
            this._lastScroll = 0;
            this._pool = [];
            this._height = 0;

            this.viewport = new Elements.element({});
            this.viewport.style.flexGrow = 1;
            this.viewport.overflow = false;
            this.sizer = new Elements.element({});
            this.sizer.style.width = 1;
            this.viewport.add(this.sizer);
            this.add(this.viewport);

            this.rows = new Elements.element({});
            this.rows.style.position = "relative";
            this.rows.style.left = 0;
            this.rows.style.top = 0;
            this.rows.style.width = "100%";
            this.rows.style.height = this.rowsHeight || 400;
            this.rows.overflow = false;
            /* Inside the viewport : nidium sends the wheel to a scrollable ancestor of what is under the mouse */
            this.viewport.add(this.rows);

            this.bar = new UI.ScrollBar({});
            this.bar.owner = this;
            this.add(this.bar);

            this.scroller = new UI.Scroller(this.viewport, () => {
                this._lastScroll = Date.now();
                this.layoutRows();
                this.bar.requestPaint();
                this.emit("scroll", { top: this.scroller.pos });
            });
            this.syncSize();
        }

        onload() {
            super.onload();
            setTimeout(() => this.layoutRows(), 0);
            this.on("resize", () => this.layoutRows());
        }

        get maxScroll() {
            return this.scroller.max;
        }

        syncSize() {
            const total = this.count * this.rowHeight;
            this.sizer.style.height = Math.max(1, UI.Scroller.nativeLength(total));
            this.scroller.content = total;
        }

        propChanged(name) {
            if (!this.sizer) {
                return;
            }
            if (name == "count" || name == "rowHeight") {
                this.syncSize();
                this.rebind();
            } else if (name == "renderRow") {
                this.rebind();
            } else if (name == "selected") {
                for (const row of this._pool) {
                    row.requestPaint();
                }
            }
        }

        /* Binds every row to its index again */
        rebind() {
            for (const row of this._pool) {
                row.index = -1;
            }
            this.layoutRows();
        }

        /* Puts the rows where the position says, binding the ones that come in view */
        layoutRows() {
            const h = this.getDimensions().height;
            if (!h || isNaN(h)) {
                return;
            }
            const rh = this.rowHeight;
            const need = Math.min(this.count, Math.ceil(h / rh) + 2);
            while (this._pool.length < need) {
                const row = new VirtualRow({});
                row.owner = this;
                row.style.height = rh;
                this.rows.add(row);
                this._pool.push(row);
            }
            /* (the viewport has no size before its first layout : the position is then kept as it is) */
            const max = this.scroller.max;
            const pos = isNaN(max) ? (this.scroller.pos || 0) : Math.min(this.scroller.pos, max);
            /* The engine scrolls the viewport : the rows container cancels it */
            this.rows.style.top = this.scroller.nativeTop(pos);
            this.rows.style.height = h;
            const first = Math.max(0, Math.floor(pos / rh));
            const n = this._pool.length;
            for (let k = 0; k < n; k++) {
                const i = first + k;
                const row = this._pool[i % n];
                if (i >= this.count) {
                    row.style.display = "none";
                    row.index = -1;
                    continue;
                }
                row.style.display = "flex";
                row.style.height = rh;
                row.style.top = Math.round(i * rh - pos);
                if (row.index !== i) {
                    row.index = i;
                    this.renderRow ? this.renderRow(i, row) : (row.title = "Item " + i);
                    row.requestPaint();
                }
            }
            this._height = h;
        }

        select(index) {
            if (index < 0 || index >= this.count || index === this.selected) {
                return;
            }
            this.selected = index;
            this.emit("select", { index });
        }

        scrollTo(y, animate = true) {
            this.scroller.to(y, animate);
        }

        /* Scrolls just enough to show a row */
        scrollToIndex(index, animate = true) {
            const h = this.getDimensions().height, rh = this.rowHeight, pos = this.scroller.target;
            if (index * rh < pos) {
                this.scroller.to(index * rh, animate);
            } else if ((index + 1) * rh > pos + h) {
                this.scroller.to((index + 1) * rh - h, animate);
            }
        }

        onKeyDown(e) {
            const page = Math.max(1, Math.floor(this.getDimensions().height / this.rowHeight) - 1);
            let i = this.selected;
            switch (e.keyCode) {
                case 38: i = i < 0 ? 0 : i - 1; break;
                case 40: i = i + 1; break;
                case 33: i -= page; break;
                case 34: i += page; break;
                case 36: i = 0; break;
                case 35: i = this.count - 1; break;
                default: return super.onKeyDown(e);
            }
            i = Math.min(Math.max(0, i), this.count - 1);
            this.select(i);
            this.scrollToIndex(i);
        }

        paint() {}
    }

    UI.define("virtual-row", VirtualRow);
    UI.define("virtual-list", VirtualList);
})();
