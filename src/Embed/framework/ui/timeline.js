/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-timeline>
        <ui-timeline-item title="Deployed" time="2 min ago" variant="success">Version 2.4 is live</ui-timeline-item>
        <ui-timeline-item title="Review" time="1 h ago" icon="R">Two approvals</ui-timeline-item>
        <ui-timeline-item title="Draft" time="Yesterday" variant="muted"></ui-timeline-item>
    </ui-timeline>

    A vertical list of events, the line between their markers going through
    the timeline. An item has a title, a time (muted, on the right or under
    the title with align="stack"), a text (its children, wrapped), and a
    marker : a dot colored by |variant| (default, primary, success, warning,
    destructive, muted), or |icon| (a character in a circle). |pending|
    draws a hollow pulsing marker (the event in progress) and a dashed line
    after it.
    From JS : timeline.setItems([{ title, time, text, variant, icon, pending }])
    Events : select { index } on a click on an item
*/
(function() {
    const Elements = require("Elements");
    const RAIL = 28, DOT = 10, ICON = 24;

    const color = (variant, t) => ({
        primary: t.primary, success: t.success, warning: t.warning,
        destructive: t.destructive, info: t.info, muted: t.mutedForeground
    })[variant] || t.foreground;

    class TimelineItem extends UI.Component {
        static get props() {
            return {
                title:   { type: String, layout: true },
                time:    { type: String, layout: true },
                variant: { type: String, default: "default" },
                icon:    { type: String },
                pending: { type: Boolean },
                align:   { type: String, default: "right", layout: true }
            };
        }

        get interactive() { return true; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.width = "100%";
            this.style.flexShrink = 0;
            this.style.paddingLeft = RAIL + 8;
            this.style.paddingBottom = 18;
            this.first = false;
            this.lastItem = false;
            this.prevPending = false;
        }

        headHeight() {
            return this.align == "stack" && this.time ? 40 : 22;
        }

        measure() {
            this.style.paddingTop = this.headHeight();
        }

        onPress() {
            const p = this.getParent();
            if (p && p.emit) {
                const i = p.getChildren().indexOf(this);
                p.emit("select", { index: i, item: this });
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const cx = RAIL / 2, cy = 11;
            const c = color(this.variant, t);
            const big = !!this.icon;
            const mr = big ? ICON / 2 : DOT / 2;
            /* The line : from the marker of the previous item to the next one */
            ctx.fillStyle = t.border;
            if (!this.first) {
                this.dashed(ctx, cx, 0, cy - mr - 3, this.prevPending);
            }
            if (!this.lastItem) {
                this.dashed(ctx, cx, cy + mr + 3, h, this.pending);
            }
            if (this.hovered) {
                ctx.fillStyle = UI.mix(t.accent, t.background, 0.5);
                ctx.fillRect(RAIL + 2, -2, w - RAIL - 2, h - 10, 6);
            }
            if (this.pending) {
                const p = (Date.now() % 1400) / 1400;
                ctx.globalAlpha = 0.35 * (1 - p);
                ctx.fillStyle = c;
                ctx.beginPath();
                ctx.arc(cx, cy, mr + 8 * p, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = 1;
                ctx.strokeStyle = c;
                ctx.lineWidth = 2;
                ctx.fillStyle = t.background;
                ctx.beginPath();
                ctx.arc(cx, cy, mr, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                clearTimeout(this._pulse);
                this._pulse = setTimeout(() => this.requestPaint(), 33);
            } else if (big) {
                ctx.fillStyle = UI.mix(c, t.background, 0.82);
                ctx.beginPath();
                ctx.arc(cx, cy, mr, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = UI.mix(c, t.background, 0.5);
                ctx.lineWidth = 1;
                ctx.stroke();
            } else {
                ctx.fillStyle = c;
                ctx.beginPath();
                ctx.arc(cx, cy, mr, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.textBaseline = "middle";
            if (big) {
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = c;
                const iw = ctx.measureText(this.icon).width;
                ctx.fillText(this.icon, cx - iw / 2, cy + 1);
            }
            const x = RAIL + 8;
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title || "", x, cy + 1);
            if (this.time) {
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                if (this.align == "stack") {
                    ctx.fillText(this.time, x, cy + 20);
                } else {
                    const tw = ctx.measureText(this.time).width;
                    ctx.fillText(this.time, w - tw - 4, cy + 1);
                }
            }
        }

        dashed(ctx, x, y0, y1, dashed) {
            if (y1 <= y0) return;
            if (!dashed) {
                ctx.fillRect(x - 1, y0, 2, y1 - y0);
                return;
            }
            for (let y = y0; y < y1; y += 7) ctx.fillRect(x - 1, y, 2, Math.min(4, y1 - y));
        }
    }

    class Timeline extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.flexShrink = 0;
        }

        onload() {
            super.onload();
            this.update();
            this.on("resize", () => this.update());
        }

        /* Tells each item where it is (the line stops at the first and the last) */
        update() {
            const items = this.getChildren().filter((c) => typeof c.dashed == "function");
            items.forEach((it, i) => {
                it.first = i == 0;
                it.lastItem = i == items.length - 1;
                it.prevPending = i > 0 && !!items[i - 1].pending;
                it.style.paddingBottom = it.lastItem ? 4 : 18;
                it.requestPaint();
            });
        }

        setItems(list) {
            for (const c of this.getChildren()) c.removeFromParent();
            for (const d of list || []) {
                const it = new UI.TimelineItem({
                    title: d.title || "", time: d.time || "", variant: d.variant || "default",
                    icon: d.icon || "", pending: !!d.pending, align: d.align || "right"
                });
                if (d.text) {
                    const txt = new UI.Text({ variant: "muted" });
                    txt.textContent = d.text;
                    it.add(txt);
                }
                this.add(it);
            }
            this.update();
        }
    }

    UI.define("timeline-item", TimelineItem);
    UI.define("timeline", Timeline);
})();
