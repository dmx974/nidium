/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-toggle active="true" icon="ion-star">Bold</ui-toggle>
    Events : input { active }  (not "pressed": the base class uses that name for the pointer state)
*/
(function() {
    class Toggle extends UI.Component {
        static get props() {
            return {
                active:  { type: Boolean, default: false },
                label:   { type: String, layout: true },
                icon:    { type: String, layout: true },
                value:   { type: String, default: "" }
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
            let w = 24;
            if (this.label) w += UI.measureText(this.label, { fontSize: 14, fontFamily: UI.theme.fontFamilyStrong });
            if (this.icon) w += 16 + (this.label ? 8 : 0);
            if (!this.label) w = Math.max(w, 38);
            this.style.height = 38;
            this.style.width = Math.ceil(w);
        }

        onPress() {
            this.active = !this.active;
            this.emit("input", { active: this.active });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const on = this.tween("on", this.active ? 1 : 0, 150);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            ctx.fillStyle = t.muted;
            ctx.globalAlpha = (this.disabled ? 0.5 : 1) * Math.max(hover * 0.8, on);
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.fillStyle = t.accent;
            ctx.globalAlpha = (this.disabled ? 0.5 : 1) * on;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            const glyph = this.icon && window.fontShapes[this.icon];
            const font = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            const lw = this.label ? UI.measureText(this.label, font) : 0;
            const iw = glyph ? 16 : 0;
            let x = (w - (iw + lw + (iw && lw ? 8 : 0))) / 2;
            const fg = UI.mix(t.mutedForeground, t.accentForeground || t.foreground, Math.max(on, hover));
            if (glyph) {
                UI.drawIcon(ctx, this.icon, x + 8, h / 2, 16, fg);
                x += iw + 8;
            }
            if (this.label) {
                UI.setFont(ctx, font);
                ctx.fillStyle = fg;
                ctx.textBaseline = "middle";
                ctx.fillText(this.label, x, h / 2 + 0.5);
            }
            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, w, h, t.radius);
        }
    }
    UI.define("toggle", Toggle);
})();
