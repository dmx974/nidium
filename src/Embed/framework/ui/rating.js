/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-rating value="3.5" max="5" size="22" half="true"></ui-rating>

    value    : the rating (0 : none)
    max      : the number of stars (default 5)
    half     : half stars can be chosen
    size     : the size of a star in pixels (default 20)
    readonly : shown, not chosen (a value like 4.3 is drawn as it is)
    clearable: a click on the current value sets 0 (default true)
    color    : the color of the stars (default amber)

    The mouse previews the value under it, a click sets it. Left/Down and
    Right/Up change it by a star (half a star with |half|), Home sets 0, End
    the maximum, the digits set it.
    Events : input { value }
*/
(function() {
    const GAP = 4;

    /* A star of radius |r| centered on |cx|, |cy| */
    function star(ctx, cx, cy, r) {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + i * Math.PI / 5;
            const rr = i % 2 ? r * 0.45 : r;
            const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.closePath();
    }

    class Rating extends UI.Component {
        static get props() {
            return {
                value:     { type: Number, default: 0 },
                max:       { type: Number, default: 5, layout: true },
                half:      { type: Boolean },
                size:      { type: Number, default: 20, layout: true },
                readonly:  { type: Boolean },
                clearable: { type: Boolean, default: true },
                color:     { type: String, default: "#f59e0b" }
            };
        }

        get interactive() { return !this.readonly; }
        get focusable() { return !this.readonly && !this.disabled; }
        cursorStyle() { return this.readonly || this.disabled ? "default" : "pointer"; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._preview = -1;
            this.on("mousemove", (e) => {
                if (this.readonly || this.disabled) return;
                const v = this.valueAt(e.layerX);
                if (v !== this._preview) { this._preview = v; this.requestPaint(); }
            });
            this.on("mouseleave", () => { this._preview = -1; this.requestPaint(); });
        }

        measure() {
            this.style.width = this.max * this.size + (this.max - 1) * GAP + 4;
            this.style.height = this.size + 4;
        }

        propChanged(name) {
            if (name == "value") {
                const v = Math.max(0, Math.min(this.max, Number(this.value) || 0));
                if (v !== this.value) { this.value = v; return; }
            }
            this.requestPaint();
        }

        /* The value of the point |x| */
        valueAt(x) {
            const step = this.size + GAP;
            const i = Math.floor((x - 2) / step);
            if (i < 0) return this.half ? 0.5 : 1;
            if (i >= this.max) return this.max;
            const inside = (x - 2 - i * step) / this.size;
            return this.half && inside < 0.5 ? i + 0.5 : i + 1;
        }

        set_(v) {
            v = Math.max(0, Math.min(this.max, v));
            if (v === this.value) return;
            this.value = v;
            this.emit("input", { value: v });
        }

        onPress(e) {
            if (this.readonly || this.disabled) return;
            const v = this.valueAt(e.layerX);
            this.set_(this.clearable && v === this.value ? 0 : v);
            this._preview = -1;
            this._pop = Date.now();
            this._popIndex = Math.ceil(this.value) - 1;
            this.requestPaint();
        }

        onKeyDown(e) {
            if (this.readonly || this.disabled) return super.onKeyDown(e);
            const step = this.half ? 0.5 : 1;
            const k = e.keyCode;
            switch (k) {
                case 37: case 40: return this.set_(Math.ceil(this.value / step) * step - step);
                case 39: case 38: return this.set_(Math.floor(this.value / step) * step + step);
                case 36: return this.set_(0);
                case 35: return this.set_(this.max);
            }
            if (k >= 48 && k <= 57 && k - 48 <= this.max) return this.set_(k - 48);
            super.onKeyDown(e);
        }

        onFocus() { this.requestPaint(); }
        onBlur() { this.requestPaint(); }

        paint(ctx, w, h) {
            const t = UI.theme;
            const shown = this._preview >= 0 ? this._preview : this.value;
            const s = this.size, r = s / 2;
            const empty = UI.mix(t.mutedForeground, t.background, 0.6);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            const popT = this._pop ? Math.min(1, (Date.now() - this._pop) / 260) : 1;
            if (popT < 1) setTimeout(() => this.requestPaint(), 16);
            for (let i = 0; i < this.max; i++) {
                const cx = 2 + i * (s + GAP) + r, cy = h / 2;
                const fill = Math.max(0, Math.min(1, shown - i));
                const grow = i == this._popIndex && popT < 1 ? 1 + 0.25 * Math.sin(popT * Math.PI) : 1;
                const rr = r * grow;
                star(ctx, cx, cy, rr);
                ctx.fillStyle = empty;
                ctx.fill();
                if (fill > 0) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(cx - rr - 1, cy - rr - 1, (rr * 2 + 2) * fill, rr * 2 + 2);
                    ctx.clip();
                    star(ctx, cx, cy, rr);
                    ctx.fillStyle = this._preview >= 0 ? UI.mix(this.color, t.background, 0.25) : this.color;
                    ctx.fill();
                    ctx.restore();
                }
            }
            if (this.focused) {
                ctx.strokeStyle = t.ring;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(0.75, 0.75, w - 1.5, h - 1.5, 4);
            }
            ctx.globalAlpha = 1;
        }
    }

    UI.define("rating", Rating);
})();
