/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-field label="Email" hint="We never share it" error="" required="true">
        <ui-input ...></ui-input>
    </ui-field>

    A control with its label above and a hint (or an error, which replaces
    it, in red) below. An error also makes the control invalid. A click on
    the label focuses the control.
*/
(function() {
    const LABEL = 22, NOTE = 22;

    class Field extends UI.Component {
        static get props() {
            return {
                label:    { type: String, layout: true },
                hint:     { type: String, layout: true },
                error:    { type: String, layout: true },
                required: { type: Boolean }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.alignItems = "stretch";
            this.style.flexShrink = 0;

            this.on("mousedown", (e) => {
                if (e.target === this && e.layerY < LABEL) {
                    const control = this.control();
                    control && !control.disabled && UI.focus(control);
                }
            });
        }

        control() {
            const find = (node) => {
                for (const child of node.getChildren()) {
                    if (child._uiFocusable) return child;
                    const inner = find(child);
                    if (inner) return inner;
                }
                return null;
            };
            return find(this);
        }

        measure() {
            this.style.paddingTop = this.label ? LABEL : 0;
            this.style.paddingBottom = this.hint || this.error ? NOTE : 0;
        }

        propChanged(name, value) {
            if (name == "error") {
                setTimeout(() => {
                    const control = this.control();
                    if (control && "invalid" in control) {
                        control.invalid = !!this.error;
                    }
                }, 0);
            }
        }

        onload() {
            super.onload();
            this.propChanged("error", this.error);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";

            if (this.label) {
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                const control = this.control();
                ctx.fillStyle = control && control.disabled ? t.mutedForeground : t.foreground;
                ctx.fillText(this.label, 0, LABEL / 2 - 2);
                if (this.required) {
                    const lw = ctx.measureText(this.label).width;
                    ctx.fillStyle = t.destructive;
                    ctx.fillText("*", lw + 3, LABEL / 2 - 2);
                }
            }

            /* The error slides in over the hint */
            const err = this.tween("error", this.error ? 1 : 0, 180);
            const y = h - NOTE / 2 + 2;
            UI.setFont(ctx, { fontSize: 12 });
            if (this.hint && err < 1) {
                ctx.globalAlpha = 1 - err;
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.hint, 0, y);
            }
            if (this.error && err > 0) {
                ctx.globalAlpha = err;
                UI.drawIcon(ctx, "ion-alert-circled", 6, y, 12, t.destructive) ||
                    UI.drawIcon(ctx, "ion-close-circled", 6, y, 12, t.destructive);
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.destructive;
                ctx.fillText(this.error, 16, y - (1 - err) * 4);
            }
            ctx.globalAlpha = 1;
        }
    }

    UI.define("field", Field);
})();
