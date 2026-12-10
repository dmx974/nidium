/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-alert variant="default" title="Heads up">The message, wrapped to the width.</ui-alert>
    variant : default, info, success, warning, destructive
    icon    : another shape than the one of the variant
*/
(function() {
    const ICONS = {
        default: "ion-information-circled", info: "ion-information-circled", success: "ion-checkmark-circled",
        warning: "ion-alert-circled", destructive: "ion-close-circled"
    };
    class Alert extends UI.Component {
        static get props() {
            return {
                title:   { type: String, layout: true },
                content: { type: String, layout: true },
                variant: { type: String, default: "default" },
                icon:    { type: String }
            };
        }
        static get textProp() { return "content"; }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "stretch";
            this.measure();
        }
        measure() {
            this.style.height = 16 * 2 + (this.title ? 22 : 0) + 20;
            this._lines = null;
        }
        color() {
            const t = UI.theme;
            return { destructive: t.destructive, success: t.success, warning: t.warning, info: t.info }[this.variant] || t.foreground;
        }
        paint(ctx, w, h) {
            const t = UI.theme, c = this.color();
            const font = { fontSize: 13 };
            if (!this._lines || this._lineWidth !== w) {
                this._lines = UI.wrapText(this.content, w - 56, font);
                this._lineWidth = w;
            }
            const need = 16 * 2 + (this.title ? 22 : 0) + this._lines.length * 20 * (this.content ? 1 : 0);
            if (this._need !== need && Math.abs(need - h) > 0.5) {
                this._need = need;
                setTimeout(() => { this.style.height = need; }, 0);
            }
            ctx.fillStyle = this.variant == "default" ? t.card : UI.alpha(c, 0.08);
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.lineWidth = 1;
            ctx.strokeStyle = this.variant == "default" ? t.border : UI.alpha(c, 0.35);
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            ctx.textBaseline = "middle";
            UI.drawIcon(ctx, this.icon || ICONS[this.variant] || ICONS.default, 30, 16 + 11, 18, c);
            let y = 16;
            if (this.title) {
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = this.variant == "default" ? t.foreground : c;
                ctx.fillText(this.title, 48, y + 11 + 0.5);
                y += 22;
            }
            UI.setFont(ctx, font);
            ctx.fillStyle = t.mutedForeground;
            for (const line of this._lines) {
                ctx.fillText(line, 48, y + 10 + 0.5);
                y += 20;
            }
        }
    }
    UI.define("alert", Alert);
})();
