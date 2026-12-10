/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-switch checked="true" label="Wi-Fi">
    Events : input { checked }
*/
(function() {
    class Switch extends UI.Component {
        static get props() {
            return {
                checked: { type: Boolean, default: false },
                label:   { type: String, layout: true }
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
            this.style.height = 24;
            this.style.width = Math.ceil(44 + lw);
        }

        toggle() {
            this.checked = !this.checked;
            this.emit("input", { checked: this.checked });
        }

        onPress(e) { this.toggle(); }

        paint(ctx, w, h) {
            const t = UI.theme;
            const on = this.tween("on", this.checked ? 1 : 0, 220, UI.ease.out);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const press = this.tween("press", this.pressed ? 1 : 0, 100);
            const tw = 44, th = 24;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            ctx.fillStyle = UI.mix(t.track || t.secondary, t.primary, on);
            ctx.fillRect(0, 0, tw, th, th / 2);
            if (hover > 0) {
                ctx.globalAlpha = (this.disabled ? 0.5 : 1) * hover * 0.1;
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, tw, th, th / 2);
                ctx.globalAlpha = this.disabled ? 0.5 : 1;
            }

            /* The knob stretches while pressed and overshoots a bit on its way */
            const kw = 18 + press * 4;
            const travel = tw - 3 * 2 - kw;
            const x = 3 + on * travel;
            ctx.fillStyle = "rgba(0,0,0,0.25)";
            ctx.fillRect(x, 3 + 1, kw, 18, 9);
            ctx.fillStyle = on > 0.5 ? t.primaryForeground : t.foreground;
            ctx.fillRect(x, 3, kw, 18, 9);

            if (this.label) {
                UI.setFont(ctx, { fontSize: t.fontSize, fontFamily: t.fontFamily });
                ctx.fillStyle = t.foreground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.label, tw + 10, h / 2 + 0.5);
            }
            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, w, h, h / 2);
        }
    }
    UI.define("switch", Switch);
})();
