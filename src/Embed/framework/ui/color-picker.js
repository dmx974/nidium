/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-color-picker value="#8b5cf6" alpha="true">
    value : "#rrggbb" (or "#rrggbbaa" once the alpha bar is used)
    Events : input { value, h, s, v, a } while dragging, commit at the end
    A saturation/value square, a hue bar, an alpha bar and the hex code.
*/
(function() {
    const W = 240, SQ = 150, BAR = 14, GAP = 12;

    function hsv2rgb(h, s, v) {
        const f = (n) => {
            const k = (n + h / 60) % 6;
            return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
        };
        return [f(5), f(3), f(1)].map(x => Math.round(x * 255));
    }

    function rgb2hsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
        let h = 0;
        if (d) {
            if (max == r) h = ((g - b) / d + 6) % 6;
            else if (max == g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h *= 60;
        }
        return [h, max ? d / max : 0, max];
    }

    const hex2 = (n) => (n < 16 ? "0" : "") + n.toString(16);

    class ColorPicker extends UI.Component {
        static get props() {
            return {
                value: { type: String, default: "#8b5cf6" },
                alpha: { type: Boolean, default: false, layout: true }
            };
        }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this.coating = 4;
            this.style.flexShrink = 0;
            this._h = 0; this._s = 0; this._v = 0; this._a = 1;
            this._syncing = false;
            this.fromValue();
        }

        measure() {
            this.style.width = W;
            this.style.height = SQ + GAP + BAR + (this.alpha ? GAP + BAR : 0) + GAP + 22;
        }

        fromValue() {
            const c = UI.parseColor(this.value);
            const [h, s, v] = rgb2hsv(c[0], c[1], c[2]);
            /* Keep the hue of a grey, the user is probably still choosing it */
            if (s > 0 && v > 0) this._h = h;
            this._s = s; this._v = v; this._a = c[3];
        }

        propChanged(name) {
            if (name == "value" && !this._syncing) this.fromValue();
        }

        toValue() {
            const [r, g, b] = hsv2rgb(this._h, this._s, this._v);
            let out = "#" + hex2(r) + hex2(g) + hex2(b);
            if (this._a < 1) out += hex2(Math.round(this._a * 255));
            return out;
        }

        /* A color nidium's parser reads in every case (no #rrggbbaa) */
        css() {
            const [r, g, b] = hsv2rgb(this._h, this._s, this._v);
            return `rgba(${r}, ${g}, ${b}, ${this._a})`;
        }

        update(commit) {
            this._syncing = true;
            this.value = this.toValue();
            this._syncing = false;
            const d = { value: this.value, h: this._h, s: this._s, v: this._v, a: this._a };
            this.emit("input", d);
            commit && this.emit("commit", d);
            this.requestPaint();
        }

        region(y) {
            if (y < SQ + GAP / 2) return "sv";
            if (!this.alpha || y < SQ + GAP + BAR + GAP / 2) return "hue";
            return "alpha";
        }

        drag(x, y) {
            const cl = (v) => Math.max(0, Math.min(1, v));
            switch (this._region) {
                case "sv":
                    this._s = cl(x / W);
                    this._v = 1 - cl(y / SQ);
                    break;
                case "hue":
                    this._h = cl(x / W) * 360;
                    break;
                case "alpha":
                    this._a = Number(cl(x / W).toFixed(3));
                    break;
            }
            this.update(false);
        }

        onPointerDown(e) {
            this._region = this.region(e.layerY);
            this._x0 = e.layerX; this._y0 = e.layerY;
            this.drag(e.layerX, e.layerY);
        }

        onPointerMove(dx, dy) {
            this.drag(this._x0 + dx, this._y0 + dy);
        }

        onPointerUp() {
            this.emit("commit", { value: this.value });
        }

        onPress() {}

        onKeyDown(e) {
            const k = e.keyCode, st = e.shiftKey ? 0.1 : 0.01;
            const d = k == 37 || k == 40 ? -1 : k == 39 || k == 38 ? 1 : 0;
            if (!d) return super.onKeyDown(e);
            const cl = (v) => Math.max(0, Math.min(1, v));
            if (k == 37 || k == 39) this._s = cl(this._s + d * st);
            else this._v = cl(this._v + d * st);
            this.update(true);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const [r, g, b] = hsv2rgb(this._h, 1, 1);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            /* Saturation / value square: white to the hue, then transparent to black */
            ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
            ctx.fillRect(0, 0, W, SQ, 8);
            let grad = ctx.createLinearGradient(0, 0, W, 0);
            grad.addColorStop(0, "rgba(255,255,255,1)");
            grad.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, SQ, 8);
            grad = ctx.createLinearGradient(0, 0, 0, SQ);
            grad.addColorStop(0, "rgba(0,0,0,0)");
            grad.addColorStop(1, "rgba(0,0,0,1)");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, SQ, 8);

            const sx = this.tween("sx", this._s * W, this.pressed ? 0 : 80);
            const sy = this.tween("sy", (1 - this._v) * SQ, this.pressed ? 0 : 80);
            this.knob(ctx, sx, sy, this.css());

            /* Hue bar */
            const hy = SQ + GAP;
            grad = ctx.createLinearGradient(0, 0, W, 0);
            for (let i = 0; i <= 6; i++) {
                const c = hsv2rgb(i * 60, 1, 1);
                grad.addColorStop(i / 6, `rgb(${c[0]}, ${c[1]}, ${c[2]})`);
            }
            ctx.fillStyle = grad;
            ctx.fillRect(0, hy, W, BAR, BAR / 2);
            const hx = this.tween("hx", 7 + this._h / 360 * (W - 14), this.pressed ? 0 : 80);
            const hc = hsv2rgb(this._h, 1, 1);
            this.knob(ctx, hx, hy + BAR / 2, `rgb(${hc[0]}, ${hc[1]}, ${hc[2]})`);

            let y = hy + BAR + GAP;
            if (this.alpha) {
                /* A checkerboard under the gradient */
                ctx.save();
                ctx.beginPath(); ctx.rect(0, y, W, BAR); ctx.clip();
                for (let i = 0; i < W / 7; i++) for (let j = 0; j < 2; j++) {
                    ctx.fillStyle = (i + j) % 2 ? "#52525b" : "#a1a1aa";
                    ctx.fillRect(i * 7, y + j * 7, 7, 7);
                }
                grad = ctx.createLinearGradient(0, 0, W, 0);
                const [cr, cg, cb] = hsv2rgb(this._h, this._s, this._v);
                grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
                grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 1)`);
                ctx.fillStyle = grad;
                ctx.fillRect(0, y, W, BAR);
                ctx.restore();
                const ax = this.tween("ax", 7 + this._a * (W - 14), this.pressed ? 0 : 80);
                this.knob(ctx, ax, y + BAR / 2, this.css());
                y += BAR + GAP;
            }

            /* The swatch and the hex code */
            ctx.fillStyle = this.css();
            ctx.fillRect(0, y, 22, 22, 6);
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, y + 0.5, 21, 21, 6);
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyMono });
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.toValue().toUpperCase(), 32, y + 11.5);

            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, w, h, 8);
        }

        knob(ctx, x, y, color) {
            ctx.fillStyle = "rgba(0,0,0,0.35)";
            ctx.beginPath(); ctx.arc(x, y + 1, 8, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = color;
            ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
        }
    }
    UI.define("color-picker", ColorPicker);
})();
