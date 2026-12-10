/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-button variant="default" size="md" icon="ion-plus" loading>Save</ui-button>

    variant : default, secondary, outline, ghost, destructive, link
    size    : sm, md, lg, icon (square, the icon only)
    icon    : a shape of window.fontShapes (ionicons "ion-...", fontawesome "fa-...")
    Events  : press

    The reference component of the kit : see framework/ui/base.js.
*/
(function() {
    const SIZES = {
        sm:   { height: 32, padding: 12, fontSize: 13, iconSize: 14 },
        md:   { height: 38, padding: 16, fontSize: 14, iconSize: 16 },
        lg:   { height: 46, padding: 22, fontSize: 16, iconSize: 18 },
        icon: { height: 38, padding: 0,  fontSize: 14, iconSize: 18 }
    };

    class Button extends UI.Component {
        static get props() {
            return {
                label:   { type: String, layout: true },
                variant: { type: String, default: "default" },
                size:    { type: String, default: "md", layout: true },
                icon:    { type: String, layout: true },
                loading: { type: Boolean, layout: true }
            };
        }

        static get textProp() {
            return "label";
        }

        get focusable() {
            return true;
        }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
        }

        measure() {
            const size  = SIZES[this.size] || SIZES.md;
            const glyph = this.icon || this.loading;
            let width;

            if (this.size == "icon") {
                width = size.height;
            } else {
                width = size.padding * 2 + UI.measureText(this.label, {
                    fontSize: size.fontSize, fontFamily: UI.theme.fontFamilyStrong
                });
                if (glyph) {
                    width += size.iconSize + (this.label ? 8 : 0);
                }
            }

            this.style.height = size.height;

            /* A width given by the style (inline, NSS or script) is kept: the label only sizes a button without one */
            const given = this.style.width;
            if (given !== undefined && given !== null && given !== "" && given !== this._autoWidth) {
                return;
            }
            this._autoWidth = Math.ceil(width);
            this.style.width = this._autoWidth;
        }

        colors() {
            const t = UI.theme;
            switch (this.variant) {
                case "secondary":   return { bg: t.secondary, fg: t.secondaryForeground, hover: t.accent };
                case "outline":     return { bg: "rgba(0,0,0,0)", fg: t.foreground, hover: t.accent, border: t.input };
                case "ghost":       return { bg: "rgba(0,0,0,0)", fg: t.foreground, hover: t.accent };
                case "destructive": return { bg: t.destructive, fg: t.destructiveForeground };
                case "link":        return { bg: "rgba(0,0,0,0)", fg: t.primary, link: true };
                default:            return { bg: t.primary, fg: t.primaryForeground };
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const size = SIZES[this.size] || SIZES.md;
            const c = this.colors();
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const press = this.tween("press", this.pressed ? 1 : 0, 80);
            const radius = t.radius;

            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            /* Pressed : a little smaller */
            const inset = press * 1;
            const x = inset, y = inset, bw = w - inset * 2, bh = h - inset * 2;

            if (!c.link) {
                ctx.fillStyle = c.bg;
                ctx.fillRect(x, y, bw, bh, radius);

                if (hover > 0) {
                    /* Lighter, or the accent color of the transparent variants */
                    ctx.globalAlpha = (this.disabled ? 0.5 : 1) * hover;
                    ctx.fillStyle = c.hover || "rgba(255, 255, 255, 0.12)";
                    ctx.fillRect(x, y, bw, bh, radius);
                    ctx.globalAlpha = this.disabled ? 0.5 : 1;
                }

                if (c.border) {
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = c.border;
                    ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1, radius);
                }
            }

            /* The content : icon (or spinner) and label, centered */
            const glyph = !this.loading && this.icon && window.fontShapes[this.icon];
            const font = { fontSize: size.fontSize, fontFamily: t.fontFamilyStrong };
            const labelWidth = this.label ? UI.measureText(this.label, font) : 0;
            const iconWidth = (glyph || this.loading) ? size.iconSize : 0;
            const gap = iconWidth && labelWidth ? 8 : 0;
            let cx = (w - (iconWidth + gap + labelWidth)) / 2;
            const cy = h / 2;

            ctx.fillStyle = c.fg;
            ctx.textBaseline = "middle";

            if (this.loading) {
                const angle = (Date.now() / 600) % 1 * Math.PI * 2;
                const r = size.iconSize / 2 - 1;
                ctx.lineWidth = 2;
                ctx.strokeStyle = c.fg;
                ctx.beginPath();
                ctx.arc(cx + r + 1, cy, r, angle, angle + Math.PI * 1.4);
                ctx.stroke();
                this._uiRepaintSoon();
            } else if (glyph) {
                UI.drawIcon(ctx, this.icon, cx + iconWidth / 2, cy, size.iconSize, c.fg);
            }
            cx += iconWidth + gap;

            if (this.label) {
                UI.setFont(ctx, font);
                ctx.fillText(this.label, cx, cy + 0.5);

                if (c.link && hover > 0) {
                    ctx.globalAlpha = hover;
                    ctx.fillRect(cx, cy + size.fontSize / 2 + 1, labelWidth, 1);
                }
            }

            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, w, h, radius);
        }
    }

    UI.define("button", Button);
})();
