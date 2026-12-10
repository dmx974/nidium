/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-checkbox checked="true" indeterminate="true" label="Accept">
    Events : input { checked }
*/
(function() {
    class Checkbox extends UI.Component {
        static get props() {
            return {
                checked:       { type: Boolean, default: false },
                indeterminate: { type: Boolean, default: false },
                label:         { type: String, layout: true }
            };
        }
        static get textProp() { return "label"; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
        }

        measure() {
            const lw = this.label ? 10 + UI.measureText(this.label, { fontSize: UI.theme.fontSize }) : 0;
            this.style.height = 20;
            this.style.width = Math.ceil(20 + lw);
        }

        onPress(e) {
            this.indeterminate = false;
            this.checked = !this.checked;
            this.emit("input", { checked: this.checked });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const on = this.tween("on", (this.checked || this.indeterminate) ? 1 : 0, 160);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const press = this.tween("press", this.pressed ? 1 : 0, 80);
            const draw = this.tween("draw", (this.checked && !this.indeterminate) ? 1 : 0, 220);
            const dash = this.tween("dash", this.indeterminate ? 1 : 0, 160);
            const s = 18, o = 1 + press * 0.5, bs = s - press;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            ctx.globalAlpha = (this.disabled ? 0.5 : 1) * on;
            ctx.fillStyle = t.primary;
            ctx.fillRect(o, o, bs, bs, 5);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = UI.mix(UI.mix("#52525b", t.foreground, hover * 0.3), t.primary, on);
            ctx.strokeRect(o + 0.75, o + 0.75, bs - 1.5, bs - 1.5, 5);

            ctx.strokeStyle = t.primaryForeground;
            ctx.lineWidth = 2;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            if (draw > 0.01) {
                /* The check mark is drawn along its path */
                const pts = [[5, 9.5], [8, 12.5], [13.5, 6]];
                const l1 = Math.hypot(3, 3), l2 = Math.hypot(5.5, 6.5);
                let d = draw * (l1 + l2);
                ctx.beginPath();
                ctx.moveTo(pts[0][0] + 0, pts[0][1] + 0);
                if (d <= l1) {
                    const k = d / l1;
                    ctx.lineTo(pts[0][0] + 3 * k, pts[0][1] + 3 * k);
                } else {
                    ctx.lineTo(pts[1][0], pts[1][1]);
                    const k = (d - l1) / l2;
                    ctx.lineTo(pts[1][0] + 5.5 * k, pts[1][1] - 6.5 * k);
                }
                ctx.stroke();
            }
            if (dash > 0.01) {
                ctx.beginPath();
                ctx.moveTo(9.5 - 4 * dash, 10);
                ctx.lineTo(9.5 + 4 * dash, 10);
                ctx.stroke();
            }

            if (this.label) {
                UI.setFont(ctx, { fontSize: t.fontSize, fontFamily: t.fontFamily });
                ctx.fillStyle = t.foreground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.label, 28, h / 2 + 0.5);
            }
            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, 20, 20, 6);
        }
    }
    UI.define("checkbox", Checkbox);
})();
