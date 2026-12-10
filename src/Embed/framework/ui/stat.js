/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-stat label="Revenue" value="$12,480" delta="+12.5%"></ui-stat>
    delta : starts with "-" => red with a down arrow, otherwise green with an up arrow
    inverse : lower is better, the colors are swapped (the arrows are not)
*/
(function() {
    class Stat extends UI.Component {
        static get props() {
            return {
                label: { type: String },
                value: { type: String },
                delta: { type: String },
                hint:  { type: String },
                /* Lower is better : a falling delta is green, a rising one red */
                inverse: { type: Boolean, default: false }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.coating = 16;
            this.style.flexShrink = 0;
            /* Defaults : a width or a height given by a class or by style are kept */
            if (this.style.width == null) this.style.width = 200;
            if (this.style.height == null) this.style.height = 104;
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.shadowColor = t.name == "light" ? UI.alpha(t.shadow, 0.08) : t.shadow;
            ctx.shadowBlur = 8;
            ctx.shadowOffsetY = 2;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius + 4);
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius + 4);
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 13 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(this.label, 20, 26);
            const vf = { fontSize: 28, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, vf);
            ctx.fillStyle = t.cardForeground;
            ctx.fillText(this.value, 20, 58);
            if (this.delta) {
                const down = this.delta.trim()[0] == "-";
                const c = down != this.inverse ? t.destructive : t.success;
                UI.drawIcon(ctx, down ? "ion-arrow-down-b" : "ion-arrow-up-b", 26, 86, 12, c);
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = c;
                ctx.fillText(this.delta.replace(/^[+-]/, ""), 38, 86.5);
                if (this.hint) {
                    const x = 38 + UI.measureText(this.delta.replace(/^[+-]/, ""), { fontSize: 13, fontFamily: t.fontFamilyStrong }) + 8;
                    UI.setFont(ctx, { fontSize: 12 });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(this.hint, x, 86.5);
                }
            }
        }
    }
    UI.define("stat", Stat);
})();
