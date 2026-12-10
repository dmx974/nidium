/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-radio-group value="b">
        <ui-radio value="a" label="A"></ui-radio>
        <ui-radio value="b" label="B"></ui-radio>
    </ui-radio-group>
    Events : input { value }  (on the group)
*/
(function() {
    class Radio extends UI.Component {
        static get props() {
            return {
                value: { type: String, default: "" },
                label: { type: String, layout: true }
            };
        }
        static get textProp() { return "label"; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
        }

        group() {
            for (let n = this.getParent(); n; n = n.getParent()) {
                if (n instanceof RadioGroup) return n;
            }
            return null;
        }

        get selected() {
            const g = this.group();
            return !!g && g.value === this.value;
        }

        measure() {
            const lw = this.label ? 10 + UI.measureText(this.label, { fontSize: UI.theme.fontSize }) : 0;
            this.style.height = 20;
            this.style.width = Math.ceil(20 + lw);
        }

        onPress(e) {
            const g = this.group();
            g && g.select(this.value);
        }

        onKeyDown(e) {
            const g = this.group();
            if (g && e.keyCode >= 37 && e.keyCode <= 40) {
                g.move(e.keyCode == 37 || e.keyCode == 38 ? -1 : 1);
            } else {
                super.onKeyDown(e);
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const g = this.group();
            const sel = this.tween("sel", g && g.value === this.value ? 1 : 0, 200);
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const press = this.tween("press", this.pressed ? 1 : 0, 80);
            ctx.globalAlpha = this.disabled || (g && g.disabled) ? 0.5 : 1;

            ctx.lineWidth = 1.5;
            ctx.strokeStyle = UI.mix(UI.mix("#52525b", t.foreground, hover * 0.3), t.primary, sel);
            ctx.beginPath();
            ctx.arc(10, 10, 8.25 - press * 0.5, 0, Math.PI * 2);
            ctx.stroke();
            if (sel > 0.01) {
                ctx.fillStyle = t.primary;
                ctx.beginPath();
                ctx.arc(10, 10, 4.5 * UI.ease.spring(sel), 0, Math.PI * 2);
                ctx.fill();
            }
            if (this.label) {
                UI.setFont(ctx, { fontSize: t.fontSize, fontFamily: t.fontFamily });
                ctx.fillStyle = t.foreground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.label, 28, h / 2 + 0.5);
            }
            ctx.globalAlpha = 1;
            this.paintFocusRing(ctx, 20, 20, 10);
        }
    }

    class RadioGroup extends UI.Component {
        static get props() {
            return { value: { type: String, default: "" } };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.flexShrink = 0;
            this.style.gap = 10;
        }

        radios() {
            const out = [];
            (function walk(n) {
                for (const c of n.getChildren()) {
                    c instanceof Radio ? out.push(c) : walk(c);
                }
            })(this);
            return out;
        }

        propChanged(name) {
            if (name == "value") for (const r of this.radios()) r.requestPaint();
        }

        select(value) {
            if (this.disabled || value === this.value) return;
            this.value = value;
            this.emit("input", { value });
        }

        move(dir) {
            const rs = this.radios().filter(r => !r.disabled);
            if (!rs.length) return;
            let i = rs.findIndex(r => r.value === this.value);
            i = (i + dir + rs.length) % rs.length;
            this.select(rs[i].value);
            UI.focus(rs[i]);
        }
    }

    UI.define("radio", Radio);
    UI.define("radio-group", RadioGroup);
})();
