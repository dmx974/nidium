/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-stepper steps="Account, Profile, Review" current="1"></ui-stepper>
    <ui-stepper steps='[{"label": "Cart", "description": "3 items"}, ...]'
                orientation="vertical" linear="false"></ui-stepper>

    steps       : a list separated by commas, a JSON array of labels or of
                  { label, description, optional, error }, or an array from JS
    current     : the step in progress (0-based); steps.length : all done
    orientation : horizontal (default) or vertical
    linear      : only the done steps and the next one can be clicked (default)

    The steps before |current| are done (a check), the current one is
    highlighted, the line between two steps fills as they are done. A step
    with |error| shows a cross. Left/Right (Up/Down when vertical) move the
    focus ring, Enter or Space goes to it.
    Events : input { index } (a step clicked or chosen with the keyboard)
    Methods : next(), prev(), reset(), complete()
*/
(function() {
    const DOT = 28;

    class Stepper extends UI.Component {
        static get props() {
            return {
                steps:       { type: String, default: "", layout: true },
                current:     { type: Number, default: 0 },
                orientation: { type: String, default: "horizontal", layout: true },
                linear:      { type: Boolean, default: true }
            };
        }

        get focusable() { return !this.disabled; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._hover = -1;
            this._cursor = -1;
            this.on("mousemove", (e) => {
                const i = this.stepAt(e.layerX, e.layerY);
                if (i !== this._hover) { this._hover = i; this.requestPaint(); }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        get vertical() { return this.orientation == "vertical"; }

        /* The steps as objects */
        list() {
            let s = this.steps;
            if (typeof s == "string") {
                s = s.trim();
                if (s[0] == "[") {
                    try { s = JSON.parse(s); } catch (e) { s = []; }
                } else {
                    s = s ? s.split(",").map((x) => x.trim()) : [];
                }
            }
            return (Array.isArray(s) ? s : []).map((x) => typeof x == "object" && x ? x : { label: String(x) });
        }

        measure() {
            const n = this.list().length;
            if (this.vertical) {
                this.style.height = Math.max(DOT, n * 64 - 16);
                if (!this.style.width || isNaN(this.style.width)) this.style.width = 280;
            } else {
                this.style.height = this.list().some((s) => s.description) ? 72 : 56;
                if (!this.style.width || isNaN(this.style.width)) this.style.width = Math.max(120, n * 140);
            }
        }

        propChanged(name) {
            if (name == "current") {
                const n = this.list().length;
                if (this.current < 0 || this.current > n) {
                    this.current = Math.max(0, Math.min(n, this.current));
                    return;
                }
            }
            this.requestPaint();
        }

        /* The center of the dot of step |i| */
        dot(i, w, h, n) {
            if (this.vertical) return { x: DOT / 2, y: DOT / 2 + i * 64 };
            const span = n > 1 ? (w - DOT) / (n - 1) : 0;
            return { x: n > 1 ? DOT / 2 + i * span : w / 2, y: DOT / 2 };
        }

        stepAt(x, y) {
            const d = this.getDimensions();
            const n = this.list().length;
            if (!d || !n) return -1;
            for (let i = 0; i < n; i++) {
                const c = this.dot(i, d.width, d.height, n);
                if (this.vertical) {
                    if (y >= c.y - DOT / 2 - 4 && y <= c.y + 44) return i;
                } else {
                    const span = n > 1 ? (d.width - DOT) / (n - 1) : d.width;
                    if (Math.abs(x - c.x) <= Math.min(span / 2, 70)) return i;
                }
            }
            return -1;
        }

        canGo(i) {
            if (this.disabled || i < 0 || i >= this.list().length) return false;
            return !this.linear || i <= this.current;
        }

        go(i) {
            if (!this.canGo(i)) return false;
            if (i !== this.current) {
                this.current = i;
                this.emit("input", { index: i });
            }
            return true;
        }

        next() {
            const n = this.list().length;
            if (this.current < n) {
                this.current++;
                this.emit("input", { index: this.current });
            }
        }

        prev() {
            if (this.current > 0) {
                this.current--;
                this.emit("input", { index: this.current });
            }
        }

        reset() { this.current = 0; }
        complete() { this.current = this.list().length; }

        onPress(e) {
            const i = this.stepAt(e.layerX, e.layerY);
            this._cursor = -1;
            this.go(i);
        }

        cursorStyle() {
            return this._hover >= 0 && this.canGo(this._hover) ? "pointer" : "default";
        }

        onKeyDown(e) {
            const n = this.list().length;
            const back = this.vertical ? 38 : 37, fwd = this.vertical ? 40 : 39;
            const c = this._cursor >= 0 ? this._cursor : Math.min(this.current, n - 1);
            switch (e.keyCode) {
                case back: this._cursor = Math.max(0, c - 1); return this.requestPaint();
                case fwd: this._cursor = Math.min(n - 1, c + 1); return this.requestPaint();
                case 36: this._cursor = 0; return this.requestPaint();
                case 35: this._cursor = n - 1; return this.requestPaint();
                case 13:
                case 32:
                    this.go(c);
                    return;
            }
            super.onKeyDown(e);
        }

        onBlur() { this._cursor = -1; this.requestPaint(); }
        onFocus() { this.requestPaint(); }

        paint(ctx, w, h) {
            const t = UI.theme, steps = this.list(), n = steps.length;
            if (!n) return;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            const progress = this.tween("p", this.current, 320, UI.ease.inOut);
            /* The lines */
            for (let i = 0; i < n - 1; i++) {
                const a = this.dot(i, w, h, n), b = this.dot(i + 1, w, h, n);
                const fill = Math.max(0, Math.min(1, progress - i));
                if (this.vertical) {
                    const y0 = a.y + DOT / 2 + 4, y1 = b.y - DOT / 2 - 4;
                    ctx.fillStyle = t.border;
                    ctx.fillRect(a.x - 1, y0, 2, y1 - y0, 1);
                    if (fill > 0) {
                        ctx.fillStyle = t.primary;
                        ctx.fillRect(a.x - 1, y0, 2, (y1 - y0) * fill, 1);
                    }
                } else {
                    const x0 = a.x + DOT / 2 + 6, x1 = b.x - DOT / 2 - 6;
                    if (x1 <= x0) continue;
                    ctx.fillStyle = t.border;
                    ctx.fillRect(x0, a.y - 1, x1 - x0, 2, 1);
                    if (fill > 0) {
                        ctx.fillStyle = t.primary;
                        ctx.fillRect(x0, a.y - 1, (x1 - x0) * fill, 2, 1);
                    }
                }
            }
            ctx.textBaseline = "middle";
            steps.forEach((s, i) => {
                const c = this.dot(i, w, h, n);
                const done = i < this.current && !s.error;
                const active = i == this.current;
                const k = this.tween("a" + i, active ? 1 : 0, 220);
                /* The halo of the current step */
                if (k > 0.01) {
                    ctx.fillStyle = UI.mix(t.primary, t.background, 0.75);
                    ctx.globalAlpha = k * (this.disabled ? 0.5 : 1);
                    ctx.beginPath();
                    ctx.arc(c.x, c.y, DOT / 2 + 4 * k, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.globalAlpha = this.disabled ? 0.5 : 1;
                }
                ctx.beginPath();
                ctx.arc(c.x, c.y, DOT / 2, 0, Math.PI * 2);
                if (s.error) {
                    ctx.fillStyle = t.destructive;
                    ctx.fill();
                } else if (done || active) {
                    ctx.fillStyle = t.primary;
                    ctx.fill();
                } else {
                    ctx.fillStyle = i == this._hover && this.canGo(i) ? t.accent : t.background;
                    ctx.fill();
                    ctx.strokeStyle = t.input;
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                }
                if (this.focused && i == this._cursor) {
                    ctx.strokeStyle = t.ring;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.arc(c.x, c.y, DOT / 2 + 4, 0, Math.PI * 2);
                    ctx.stroke();
                }
                /* The mark */
                if (s.error) {
                    ctx.strokeStyle = t.destructiveForeground;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(c.x - 4.5, c.y - 4.5); ctx.lineTo(c.x + 4.5, c.y + 4.5);
                    ctx.moveTo(c.x + 4.5, c.y - 4.5); ctx.lineTo(c.x - 4.5, c.y + 4.5);
                    ctx.stroke();
                } else if (done) {
                    ctx.strokeStyle = t.primaryForeground;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(c.x - 5.5, c.y + 0.5);
                    ctx.lineTo(c.x - 1.5, c.y + 4.5);
                    ctx.lineTo(c.x + 6, c.y - 4);
                    ctx.stroke();
                } else {
                    UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = active ? t.primaryForeground : t.mutedForeground;
                    const label = String(i + 1);
                    ctx.fillText(label, c.x - ctx.measureText(label).width / 2, c.y + 1);
                }
                /* The label */
                UI.setFont(ctx, { fontSize: 13, fontFamily: active ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = active || done ? t.foreground : t.mutedForeground;
                if (s.error) ctx.fillStyle = t.destructive;
                const label = s.label + (s.optional ? "" : "");
                if (this.vertical) {
                    ctx.fillText(label, DOT + 14, c.y + 1);
                    let y = c.y + 19;
                    UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                    ctx.fillStyle = t.mutedForeground;
                    if (s.description) { ctx.fillText(s.description, DOT + 14, y); y += 16; }
                    if (s.optional) ctx.fillText("Optional", DOT + 14, y);
                } else {
                    const lw = ctx.measureText(label).width;
                    const lx = Math.max(0, Math.min(w - lw, c.x - lw / 2));
                    ctx.fillText(label, lx, DOT + 16);
                    const sub = s.description || (s.optional ? "Optional" : "");
                    if (sub) {
                        UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                        ctx.fillStyle = t.mutedForeground;
                        const sw = ctx.measureText(sub).width;
                        ctx.fillText(sub, Math.max(0, Math.min(w - sw, c.x - sw / 2)), DOT + 34);
                    }
                }
            });
            ctx.globalAlpha = 1;
        }
    }

    UI.define("stepper", Stepper);
})();
