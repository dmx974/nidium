/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-slider min="0" max="100" step="1" value="30" width="240">
    <ui-slider range="true" value="20" high="70">    two thumbs (value .. high)
    Events : input { value, high } while dragging, commit { value, high } at the end
*/
(function() {
    const PAD = 11;

    class Slider extends UI.Component {
        static get props() {
            return {
                min:   { type: Number, default: 0 },
                max:   { type: Number, default: 100 },
                step:  { type: Number, default: 1 },
                value: { type: Number, default: 0 },
                high:  { type: Number, default: 100 },
                range: { type: Boolean, default: false },
                trackWidth: { type: Number, default: 240, layout: true }
            };
        }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "pan-y";
            this.coating = 4;
            this.style.flexShrink = 0;
            this._active = "value";
        }

        measure() {
            this.style.height = 22;
            this.style.width = this.trackWidth;
        }

        snap(v) {
            const step = this.step > 0 ? this.step : 0;
            if (step) v = this.min + Math.round((v - this.min) / step) * step;
            v = Math.max(this.min, Math.min(this.max, v));
            return Number(v.toFixed(6));
        }

        fromX(x) {
            const span = Math.max(1, this.trackWidth - PAD * 2);
            return this.min + (Math.max(0, Math.min(span, x - PAD)) / span) * (this.max - this.min);
        }

        toX(v) {
            const r = this.max > this.min ? (v - this.min) / (this.max - this.min) : 0;
            return PAD + Math.max(0, Math.min(1, r)) * (this.trackWidth - PAD * 2);
        }

        set_(which, v, commit) {
            v = this.snap(v);
            if (this.range) {
                v = which == "value" ? Math.min(v, this.high) : Math.max(v, this.value);
            }
            const changed = this[which] !== v;
            this[which] = v;
            if (changed) this.emit("input", { value: this.value, high: this.high });
            if (commit) this.emit("commit", { value: this.value, high: this.high });
        }

        onPointerDown(e) {
            const v = this.fromX(e.layerX);
            if (this.range) {
                this._active = Math.abs(v - this.value) <= Math.abs(v - this.high) && !(v > this.high) ? "value" : "high";
                if (this.value == this.high) this._active = v < this.value ? "value" : "high";
            } else {
                this._active = "value";
            }
            this._startX = e.layerX;
            this.set_(this._active, v, false);
        }

        onPointerMove(dx) {
            this.set_(this._active, this.fromX(this._startX + dx), false);
        }

        onPointerUp(dx) {
            this.emit("commit", { value: this.value, high: this.high });
        }

        onPress() {}

        onKeyDown(e) {
            const k = e.keyCode;
            const step = (this.step > 0 ? this.step : (this.max - this.min) / 100) * (e.shiftKey ? 10 : 1);
            let d = 0, abs = null;
            if (k == 37 || k == 40) d = -step;
            else if (k == 39 || k == 38) d = step;
            else if (k == 36) abs = this.min;
            else if (k == 35) abs = this.max;
            else return super.onKeyDown(e);
            const which = this._active;
            this.set_(which, abs !== null ? abs : this[which] + d, true);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const press = this.tween("press", this.pressed ? 1 : 0, 120);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const lo = this.range ? this.tween("lo", this.toX(this.value), this.pressed ? 0 : 90) : PAD;
            const hi = this.tween("hi", this.toX(this.range ? this.high : this.value), this.pressed ? 0 : 90);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            const cy = h / 2;
            ctx.fillStyle = t.track || t.secondary;
            ctx.fillRect(PAD, cy - 2, w - PAD * 2, 4, 2);
            ctx.fillStyle = t.primary;
            ctx.fillRect(lo, cy - 2, Math.max(0, hi - lo), 4, 2);

            const thumbs = this.range ? [["value", lo], ["high", hi]] : [["value", hi]];
            for (const [which, x] of thumbs) {
                const grow = (which == this._active ? press : 0);
                const r = 8 + hover * 0.5 + grow * 1.5;
                if (this.focused && which == this._active && UI.keyboardFocus()) {
                    ctx.fillStyle = UI.alpha(t.ring, 0.35);
                    ctx.beginPath(); ctx.arc(x, cy, r + 4, 0, Math.PI * 2); ctx.fill();
                }
                ctx.fillStyle = "rgba(0,0,0,0.3)";
                ctx.beginPath(); ctx.arc(x, cy + 1, r, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = t.background;
                ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2); ctx.fill();
                ctx.lineWidth = 2;
                ctx.strokeStyle = t.primary;
                ctx.beginPath(); ctx.arc(x, cy, r - 1, 0, Math.PI * 2); ctx.stroke();
            }
            ctx.globalAlpha = 1;
        }
    }
    UI.define("slider", Slider);
})();
