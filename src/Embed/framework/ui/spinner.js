/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-spinner size="24">
*/
(function() {
    class Spinner extends UI.Component {
        static get props() {
            return { size: { type: Number, default: 24, layout: true } };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
        }

        measure() {
            this.style.width = this.size;
            this.style.height = this.size;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const time = Date.now();
            const lw = Math.max(2, w / 10);
            const r = w / 2 - lw / 2;
            /* The arc grows and shrinks while it turns */
            const turn = (time / 900) % 1 * Math.PI * 2;
            const g = (Math.sin(time / 500) + 1) / 2;
            const len = Math.PI * (0.35 + 1.1 * g);
            ctx.lineWidth = lw;
            ctx.lineCap = "round";
            ctx.strokeStyle = UI.alpha(t.mutedForeground, 0.25);
            ctx.beginPath(); ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = t.primary;
            ctx.beginPath(); ctx.arc(w / 2, h / 2, r, turn, turn + len); ctx.stroke();
            this._uiRepaintSoon();
        }
    }
    UI.define("spinner", Spinner);
})();
