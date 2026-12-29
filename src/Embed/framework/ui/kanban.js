/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-kanban id="board"></ui-kanban>
    board.columns = [
        { title: "To do", cards: [{ title, description, tags: ["bug"], color }] },
        ...
    ];

    Cards are dragged within a column and from a column to another (see
    UI.sortable : they lift, tilt with their speed, the others make room
    with springs). A column scrolls with the wheel when its cards don't fit,
    and "Add card" adds one at its end.
    Events : move { card, from, to, fromColumn, toColumn }, add { card, column }
    board.data() gives the columns with their cards in their current order.
*/
(function() {
    const Elements = require("Elements");
    const COLUMN = 280;
    const PAD = 12;
    const HEADER = 44;
    const FOOTER = 46;
    let s_Boards = 0;

    const TAG_COLORS = {
        bug: "#ef4444", feature: "#8b5cf6", design: "#ec4899", docs: "#3b82f6",
        perf: "#f59e0b", ui: "#14b8a6"
    };

    class KanbanCard extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.coating = 30;
            this.card = {};
            this.style.flexShrink = 0;
            this.style.width = COLUMN - PAD * 2;
            this.style.cursor = "grab";
        }

        setCard(card) {
            this.card = card;
            const w = COLUMN - PAD * 2 - 24;
            this._title = UI.wrapText(card.title || "", w, { fontSize: 14, fontFamily: UI.theme.fontFamilyStrong });
            this._desc = card.description ? UI.wrapText(card.description, w, { fontSize: 12 }) : [];
            const tags = card.tags && card.tags.length ? 26 : 0;
            this.style.height = 12 + this._title.length * 19 + (this._desc.length ? 4 + this._desc.length * 17 : 0) + tags + 12;
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const lift = this._sortLift || 0;
            const tilt = (this._sortTilt || 0) * 0.08;

            ctx.save();
            if (lift > 0 || tilt) {
                const scale = 1 + 0.03 * lift;
                ctx.translate(w / 2, h / 2);
                ctx.rotate(tilt);
                ctx.scale(scale, scale);
                ctx.translate(-w / 2, -h / 2);
            }
            ctx.shadowColor = `rgba(0, 0, 0, ${(0.25 + 0.3 * lift).toFixed(2)})`;
            ctx.shadowBlur = 4 + 22 * lift;
            ctx.shadowOffsetY = 1 + 10 * lift;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.shadowColor = "rgba(0, 0, 0, 0)";
            ctx.lineWidth = 1;
            ctx.strokeStyle = lift > 0 ? UI.alpha(t.ring, 0.6 * lift + 0.0) : t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            if (this.card.color) {
                ctx.fillStyle = this.card.color;
                ctx.fillRect(0, 10, 3, h - 20, 1.5);
            }

            let y = 12;
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.cardForeground;
            for (const line of this._title || []) {
                ctx.fillText(line, 12, y + 9.5);
                y += 19;
            }
            if (this._desc && this._desc.length) {
                y += 4;
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                for (const line of this._desc) {
                    ctx.fillText(line, 12, y + 8.5);
                    y += 17;
                }
            }
            if (this.card.tags && this.card.tags.length) {
                y += 6;
                let x = 12;
                const f = { fontSize: 11, fontFamily: t.fontFamilyStrong };
                for (const tag of this.card.tags) {
                    const c = TAG_COLORS[tag] || t.mutedForeground;
                    const tw = UI.measureText(tag, f) + 14;
                    ctx.fillStyle = UI.alpha(c, 0.16);
                    ctx.fillRect(x, y, tw, 18, 9);
                    UI.setFont(ctx, f);
                    ctx.fillStyle = c;
                    ctx.fillText(tag, x + 7, y + 9.5);
                    x += tw + 6;
                }
            }
            ctx.restore();
        }
    }
    UI.define("kanban-card", KanbanCard);

    class KanbanColumn extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.coating = 2;
            this.title = "";
            this.scroll = 0;
            const s = this.style;
            s.width = COLUMN;
            s.flexShrink = 0;
            s.flexDirection = "column";
            s.overflow = false;
            s.paddingTop = HEADER;
            s.paddingLeft = s.paddingRight = PAD;

            s.minHeight = 0;
            this.viewport = new Elements.element({});
            this.viewport.style.flexGrow = 1;
            this.viewport.style.flexShrink = 1;
            this.viewport.style.flexBasis = "0%";
            this.viewport.style.minHeight = 0;
            this.viewport.style.overflow = false;
            this.list = new Elements.element({});
            this.list.style.flexDirection = "column";
            this.list.style.gap = 8;
            this.list.style.paddingTop = 2;
            this.list.style.paddingBottom = 12;
            this.list.style.alignItems = "flex-start";
            this.list.style.flexShrink = 0;
            this.viewport.add(this.list);
            this.add(this.viewport);

            this.addButton = UI.create("button", { variant: "ghost", size: "sm", icon: "ion-plus" }, "Add card");
            this.addButton.style.marginTop = 6;
            this.addButton.style.marginBottom = 8;
            this.addButton.style.flexShrink = 0;
            this.add(this.addButton);

            /* The wheel : nidium sends it as "scroll" events to the scrollableY elements */
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollBy(e.relY || 0);
            });
        }

        maxScroll() {
            const v = this.viewport.getDimensions(), l = this.list.getDimensions();
            return Math.max(0, (l.height || 0) - (v.height || 0));
        }

        scrollBy(dy) {
            this.scroll = Math.max(0, Math.min(this.maxScroll(), this.scroll + dy));
            this.list.style.top = -this.scroll;
            this._scrollShown = Date.now();
            this.requestPaint();
        }

        cards() {
            return this.list.getChildren().filter(c => c instanceof KanbanCard);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.muted;
            ctx.fillRect(0, 0, w, h, t.radius + 4);
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.textBaseline = "middle";
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title, PAD + 4, HEADER / 2);
            const count = String(this.cards().length);
            const tw = UI.measureText(this.title, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            const f = { fontSize: 11, fontFamily: t.fontFamilyStrong };
            const cw = UI.measureText(count, f) + 12;
            ctx.fillStyle = t.accent;
            ctx.fillRect(PAD + 12 + tw, HEADER / 2 - 9, cw, 18, 9);
            UI.setFont(ctx, f);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(count, PAD + 18 + tw, HEADER / 2 + 0.5);

            /* The scroll bar, while it scrolls */
            const max = this.maxScroll();
            const shown = this.tween("bar", Date.now() - (this._scrollShown || 0) < 900 ? 1 : 0, 200);
            if (max > 0 && shown > 0.01) {
                const v = this.viewport.getDimensions();
                const bh = Math.max(24, v.height * v.height / (v.height + max));
                const by = HEADER + (v.height - bh) * this.scroll / max;
                ctx.globalAlpha = shown;
                ctx.fillStyle = UI.alpha(t.foreground, 0.25);
                ctx.fillRect(w - 6, by, 3, bh, 1.5);
                ctx.globalAlpha = 1;
                if (shown == 1) {
                    setTimeout(() => this.requestPaint(), 950);
                }
            }
        }
    }
    UI.define("kanban-column", KanbanColumn);

    class Kanban extends UI.Component {
        static get props() {
            return {
                columns: { type: Array, default: [] }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.group = "kanban-" + (++s_Boards);
            const s = this.style;
            s.flexDirection = "row";
            s.gap = 14;
            s.alignItems = "stretch";
            s.minHeight = 0;
            this._columns = [];
        }

        propChanged(name, value) {
            if (name == "columns") {
                this.build(value || []);
            }
        }

        build(columns) {
            for (const col of this._columns) {
                col.sortable.destroy();
                col.removeFromParent();
            }
            this._columns = columns.map((data) => {
                const col = new KanbanColumn({});
                col.title = data.title || "";
                col.data = data;
                for (const card of data.cards || []) {
                    col.list.add(this.makeCard(card));
                }
                col.addButton.on("press", () => this.addCard(col));
                col.sortable = UI.sortable(col, {
                    group: this.group, axis: "y",
                    itemsParent: (c) => c.list,
                    onReorder: (d) => {
                        if (d.toContainer !== col) {
                            return;
                        }
                        for (const c of this._columns) {
                            c.requestPaint();
                        }
                        this.emit("move", {
                            card: d.item.card, from: d.from, to: d.to,
                            fromColumn: d.fromContainer.title, toColumn: d.toContainer.title
                        });
                    }
                });
                this.add(col);
                return col;
            });
        }

        makeCard(card) {
            const el = new KanbanCard({});
            el.setCard(card);
            return el;
        }

        addCard(col, card = { title: "New card", description: "Describe the task", tags: [] }) {
            const el = this.makeCard(card);
            col.list.add(el);
            col.requestPaint();
            /* Shows it : scrolls to the end once laid out */
            UI.Overlays.whenLaidOut(el, () => col.scrollBy(1e6));
            this.emit("add", { card, column: col.title });
            return el;
        }

        columnElements() {
            return this._columns.slice();
        }

        /* The columns and their cards, in their current order */
        data() {
            return this._columns.map(col => ({ title: col.title, cards: col.cards().map(c => c.card) }));
        }
    }

    UI.define("kanban", Kanban);
})();
