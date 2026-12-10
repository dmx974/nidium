/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-skeleton width="200" height="16" radius="6">   (shimmering placeholder)
*/
(function() {
    class Skeleton extends UI.Component {
        static get props() {
            return {
                boxWidth:  { type: Number, default: 200, layout: true },
                boxHeight: { type: Number, default: 16, layout: true },
                radius: { type: Number, default: -1 }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
        }

        measure() {
            this.style.width = this.boxWidth;
            this.style.height = this.boxHeight;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const r = this.radius >= 0 ? this.radius : t.radius;
            ctx.fillStyle = t.track || t.muted;
            ctx.fillRect(0, 0, w, h, r);
            /* A soft band sweeping across, in 3 slices of alpha to fake a gradient */
            const p = (Date.now() % 1800) / 1800;
            const bw = Math.max(40, w * 0.4);
            const x = -bw + (w + bw) * p;
            /* Clipped to the rounded shape, the band is a stack of thin slices (a soft gradient) */
            const rr = Math.min(r, w / 2, h / 2);
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(rr, 0);
            ctx.lineTo(w - rr, 0);
            ctx.arc(w - rr, rr, rr, -Math.PI / 2, 0);
            ctx.lineTo(w, h - rr);
            ctx.arc(w - rr, h - rr, rr, 0, Math.PI / 2);
            ctx.lineTo(rr, h);
            ctx.arc(rr, h - rr, rr, Math.PI / 2, Math.PI);
            ctx.lineTo(0, rr);
            ctx.arc(rr, rr, rr, Math.PI, Math.PI * 1.5);
            ctx.closePath();
            ctx.clip();
            const n = 32;
            for (let i = 0; i < n; i++) {
                const k = Math.sin((i + 0.5) / n * Math.PI);
                ctx.fillStyle = UI.alpha(t.foreground, 0.08 * k * k);
                ctx.fillRect(x + i * bw / n, 0, bw / n + 1, h);
            }
            ctx.restore();
            this._uiRepaintSoon();
        }
    }
    UI.define("skeleton", Skeleton);
})();
