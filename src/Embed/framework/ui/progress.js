/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-progress value="40" max="100" width="240">
    <ui-progress indeterminate="true">
*/
(function() {
    class Progress extends UI.Component {
        static get props() {
            return {
                value: { type: Number, default: 0 },
                max:   { type: Number, default: 100 },
                indeterminate: { type: Boolean, default: false },
                trackWidth: { type: Number, default: 240, layout: true }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
        }

        measure() {
            this.style.height = 8;
            this.style.width = this.trackWidth;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.track || t.secondary;
            ctx.fillRect(0, 0, w, h, h / 2);
            ctx.fillStyle = t.primary;
            if (this.indeterminate) {
                /* A bar sweeping with an ease, asked from paint(): stops when hidden */
                const p = (Date.now() % 1600) / 1600;
                const e = UI.ease.inOut(p);
                const bw = w * 0.35;
                const x = -bw + (w + bw) * e;
                const x0 = Math.max(0, x), x1 = Math.min(w, x + bw);
                if (x1 > x0) ctx.fillRect(x0, 0, x1 - x0, h, h / 2);
                this._uiRepaintSoon();
            } else {
                const r = this.max > 0 ? Math.max(0, Math.min(1, this.value / this.max)) : 0;
                const v = this.tween("v", r, 300);
                if (v > 0) ctx.fillRect(0, 0, Math.max(h, w * v), h, h / 2);
            }
        }
    }
    UI.define("progress", Progress);
})();
