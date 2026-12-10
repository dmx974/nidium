/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-separator></ui-separator>, <ui-separator orientation="vertical">, <ui-separator label="or">
*/
(function() {
    class Separator extends UI.Component {
        static get props() {
            return {
                orientation: { type: String, default: "horizontal", layout: true },
                label:       { type: String, layout: true }
            };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.measure();
        }
        measure() {
            if (this.orientation == "vertical") {
                this.style.width = 1;
                this.style.alignSelf = "stretch";
                this.style.height = undefined;
            } else {
                this.style.height = this.label ? 20 : 1;
                this.style.alignSelf = "stretch";
            }
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.border;
            if (this.orientation == "vertical") {
                ctx.fillRect(0, 0, 1, h);
            } else if (!this.label) {
                ctx.fillRect(0, 0, w, 1);
            } else {
                const font = { fontSize: 12 };
                const tw = UI.measureText(this.label, font);
                const x = (w - tw) / 2;
                ctx.fillRect(0, h / 2, x - 10, 1);
                ctx.fillRect(x + tw + 10, h / 2, w - x - tw - 10, 1);
                UI.setFont(ctx, font);
                ctx.fillStyle = t.mutedForeground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.label, x, h / 2 + 0.5);
            }
        }
    }
    UI.define("separator", Separator);
})();
