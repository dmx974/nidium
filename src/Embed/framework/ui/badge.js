/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-badge variant="default">New</ui-badge>
    variant : default, secondary, outline, destructive, success
*/
{
    class Badge extends UI.Component {
        static get props() {
            return {
                label:   { type: String, layout: true },
                variant: { type: String, default: "default" }
            };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            this.measure();
        }
        measure() {
            this.style.height = 22;
            this.style.width = Math.ceil(UI.measureText(this.label, { fontSize: 12, fontFamily: UI.theme.fontFamilyStrong }) + 20);
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            let bg, fg, border;
            switch (this.variant) {
                case "secondary":   bg = t.secondary; fg = t.secondaryForeground; break;
                case "outline":     bg = "rgba(0,0,0,0)"; fg = t.foreground; border = t.input; break;
                case "destructive": bg = UI.alpha(t.destructive, 0.18); fg = t.destructive; border = UI.alpha(t.destructive, 0.4); break;
                case "success":     bg = UI.alpha(t.success, 0.16); fg = t.success; border = UI.alpha(t.success, 0.4); break;
                default:            bg = t.primary; fg = t.primaryForeground;
            }
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h, h / 2);
            if (border) {
                ctx.lineWidth = 1;
                ctx.strokeStyle = border;
                ctx.strokeRect(0.5, 0.5, w - 1, h - 1, h / 2);
            }
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = fg;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, 10, h / 2 + 0.5);
        }
    }
    UI.define("badge", Badge);
}
