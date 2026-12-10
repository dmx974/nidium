/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The components of the inspector :
        <ui-insp-boxmodel>  the margin, border, padding and content of an element
        <ui-insp-props>     sections of key / value rows, the values editable
        <ui-insp-suggest>   the completions of the console
*/
(function() {
    const MONO = () => UI.theme.fontFamilyMono;

    /* {{{ Box model */

    class BoxModel extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.height = 190;
            this.style.flexShrink = 0;
            this.info = null;
        }

        setInfo(info) {
            this.info = info;
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const t = UI.theme, info = this.info;
            ctx.textBaseline = "middle";
            if (!info) {
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText("No element", 12, 20);
                return;
            }
            const layers = [
                { name: "margin", v: info.box.margin, color: "rgba(246, 178, 107, 0.30)", line: "rgba(246, 178, 107, 0.8)" },
                { name: "border", v: info.box.border, color: "rgba(253, 221, 155, 0.22)", line: "rgba(253, 221, 155, 0.7)" },
                { name: "padding", v: info.box.padding, color: "rgba(147, 196, 125, 0.30)", line: "rgba(147, 196, 125, 0.8)" }
            ];
            const step = Math.min(26, Math.max(14, (h - 40) / 6));
            let x = 8, y = 8, bw = w - 16, bh = h - 16;
            UI.setFont(ctx, { fontSize: 11, fontFamily: MONO() });
            const num = (v) => (v ? String(Math.round(v * 10) / 10) : "\u2013");
            for (const l of layers) {
                ctx.fillStyle = l.color;
                ctx.fillRect(x, y, bw, bh, 4);
                ctx.strokeStyle = l.line;
                ctx.lineWidth = 1;
                HUD.dash(ctx, l.name == "margin" ? [3, 3] : []);
                ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 4);
                HUD.dash(ctx, []);
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(l.name, x + 6, y + 9);
                ctx.fillStyle = t.foreground;
                const [tp, rp, bp, lp] = l.v;
                const c = (s) => ctx.measureText(s).width / 2;
                ctx.fillText(num(tp), x + bw / 2 - c(num(tp)), y + step / 2);
                ctx.fillText(num(bp), x + bw / 2 - c(num(bp)), y + bh - step / 2);
                ctx.fillText(num(lp), x + step / 2 - c(num(lp)), y + bh / 2);
                ctx.fillText(num(rp), x + bw - step / 2 - c(num(rp)), y + bh / 2);
                x += step;
                y += step;
                bw -= step * 2;
                bh -= step * 2;
            }
            ctx.fillStyle = "rgba(111, 168, 220, 0.35)";
            ctx.fillRect(x, y, bw, bh, 3);
            ctx.strokeStyle = "rgba(111, 168, 220, 0.9)";
            ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 3);
            const p = info.box.padding, b = info.box.border;
            const cw = info.w - p[1] - p[3] - b[1] - b[3], ch = info.h - p[0] - p[2] - b[0] - b[2];
            const label = Math.round(cw * 10) / 10 + " \u00d7 " + Math.round(ch * 10) / 10;
            UI.setFont(ctx, { fontSize: 12, fontFamily: MONO() });
            ctx.fillStyle = t.foreground;
            ctx.fillText(label, x + bw / 2 - ctx.measureText(label).width / 2, y + bh / 2);
        }
    }
    UI.define("insp-boxmodel", BoxModel);

    /* }}} */
    /* {{{ Properties : sections of rows, values editable */

    class Props extends UI.Component {
        get focusable() { return true; }
        get acceptsText() { return !!this._edit; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.sections = [];
            this._rows = [];
            this._edit = null;
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = Math.floor(e.layerY / 22);
                if (i !== this._hover) { this._hover = i; this.requestPaint(); }
            });
            this.on("mouseleave", () => { this._hover = -1; this.requestPaint(); });
        }

        /* [{ title, rows: [{ key, value, editable, color }] }] */
        setSections(sections) {
            this.sections = sections;
            this._rows = [];
            for (const s of sections) {
                this._rows.push({ title: s.title });
                for (const r of s.rows) this._rows.push(Object.assign({ section: s.title }, r));
                if (s.add) this._rows.push({ add: true, section: s.title });
            }
            if (this._edit && !this._rows.some((r) => r.key === this._edit.key && r.section === this._edit.section)) this._edit = null;
            this.style.height = Math.max(22, this._rows.length * 22 + 4);
            this.requestPaint();
        }

        onPointerDown(e) {
            const i = Math.floor(e.layerY / 22);
            const r = this._rows[i];
            this.commit();
            if (!r || r.title) return;
            if (r.add) {
                this._edit = { section: r.section, key: "", text: "", adding: true, field: "key" };
            } else if (r.editable) {
                this._edit = { section: r.section, key: r.key, text: r.value == null ? "" : String(r.value) };
            }
            UI.focus(this);
            this.requestPaint();
        }

        onText(text) {
            if (!this._edit) return;
            if (this._edit.adding && this._edit.field == "key") {
                if (text == ":") { this._edit.field = "value"; this.requestPaint(); return; }
                this._edit.key += text;
            } else {
                this._edit.text += text;
            }
            this.requestPaint();
        }

        onKeyDown(e) {
            const ed = this._edit;
            if (!ed) return super.onKeyDown(e);
            switch (e.keyCode) {
                case 8:
                    if (ed.adding && ed.field == "key") ed.key = ed.key.slice(0, -1);
                    else if (ed.adding && !ed.text) ed.field = "key";
                    else ed.text = ed.text.slice(0, -1);
                    this.requestPaint();
                    return;
                case 9:
                    if (ed.adding && ed.field == "key") { ed.field = "value"; this.requestPaint(); return; }
                    break;
                case 13: this.commit(); return;
                case 27: this._edit = null; this.requestPaint(); return;
                case 38: case 40: {
                    /* A number : the arrows change it (Shift : by 10) */
                    const n = parseFloat(ed.text);
                    if (!isNaN(n)) {
                        ed.text = String(Math.round((n + (e.keyCode == 38 ? 1 : -1) * (e.shiftKey ? 10 : 1)) * 100) / 100);
                        this.emit("edit", { section: ed.section, key: ed.key, value: ed.text, live: true });
                        this.requestPaint();
                    }
                    return;
                }
            }
            super.onKeyDown(e);
        }

        commit() {
            const ed = this._edit;
            if (!ed) return;
            this._edit = null;
            if (ed.key) this.emit("edit", { section: ed.section, key: ed.key, value: ed.text });
            this.requestPaint();
        }

        onBlur() { this.commit(); }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            const kw = Math.min(170, Math.round(w * 0.42));
            this._rows.forEach((r, i) => {
                const y = i * 22;
                if (r.title) {
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(r.title.toUpperCase(), 8, y + 13);
                    ctx.fillStyle = t.border;
                    ctx.fillRect(8 + ctx.measureText(r.title.toUpperCase()).width + 8, y + 12, w, 1);
                    return;
                }
                const ed = this._edit && this._edit.section === r.section && (r.add ? this._edit.adding : this._edit.key === r.key && !this._edit.adding) ? this._edit : null;
                if (i === this._hover && (r.editable || r.add) && !ed) {
                    ctx.fillStyle = UI.mix(t.accent, t.card, 0.5);
                    ctx.fillRect(2, y + 1, w - 4, 20, 4);
                }
                UI.setFont(ctx, { fontSize: 12, fontFamily: MONO() });
                if (r.add && !ed) {
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText("+ add a property", 12, y + 11);
                    return;
                }
                const key = ed && ed.adding ? ed.key : r.key;
                ctx.fillStyle = "rgba(79,227,255,0.85)";
                ctx.fillText(key, 12, y + 11);
                if (ed) {
                    const vx = kw + 6, vw = w - kw - 10;
                    ctx.fillStyle = t.background;
                    ctx.fillRect(vx - 4, y + 2, vw, 18, 4);
                    ctx.strokeStyle = t.ring;
                    ctx.lineWidth = 1;
                    ctx.strokeRect(vx - 3.5, y + 2.5, vw - 1, 17, 4);
                    ctx.fillStyle = t.foreground;
                    const text = ed.adding && ed.field == "key" ? ":" : ed.text;
                    ctx.fillText(text, vx, y + 11);
                    const cx = ed.adding && ed.field == "key" ? 12 + ctx.measureText(ed.key).width + 1 : vx + ctx.measureText(ed.text).width + 1;
                    ctx.fillRect(cx, y + 5, 1.5, 12);
                    return;
                }
                const v = r.value === null || r.value === undefined ? "" : String(r.value);
                ctx.fillStyle = r.color || (typeof r.value == "number" ? "#ffb13b" : typeof r.value == "boolean" ? "#ff6ad5" : t.foreground);
                let text = v;
                const max = w - kw - 16;
                while (text.length > 1 && ctx.measureText(text).width > max) text = text.slice(0, -2);
                if (text !== v) text += "\u2026";
                /* A color : its swatch */
                if (/^(#|rgb|hsl)/.test(v)) {
                    ctx.fillStyle = v;
                    ctx.fillRect(kw + 6, y + 6, 10, 10, 2);
                    ctx.strokeStyle = t.border;
                    ctx.strokeRect(kw + 6.5, y + 6.5, 9, 9, 2);
                    ctx.fillStyle = t.foreground;
                    ctx.fillText(text, kw + 22, y + 11);
                } else {
                    ctx.fillText(text, kw + 6, y + 11);
                }
            });
        }
    }
    UI.define("insp-props", Props);

    /* }}} */
    /* {{{ Suggestions : the completions of the console, above its input */

    class Suggest extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute";
            this.style.width = 320;
            this.style.height = 0;
            this.style.left = -1000;
            this.style.top = -1000;
            this.coating = 20;
            this.items = [];
            this.index = 0;
            this.prefix = "";
            this.onChoose = null;
        }

        isShown() { return this.items.length > 0; }

        show_(items, prefix, x, bottom) {
            this.items = items.slice(0, 40);
            this.prefix = prefix;
            this.index = 0;
            this._first = 0;
            const rows = Math.min(10, this.items.length);
            this.style.height = rows * 24 + 8;
            this.style.left = x;
            this.style.top = bottom - rows * 24 - 12;
            this.getParent() && this.bringToFront && this.bringToFront();
            this.requestPaint();
        }

        hide_() {
            this.items = [];
            this.style.left = -1000;
            this.style.top = -1000;
            this.requestPaint();
        }

        move(d) {
            this.index = (this.index + d + this.items.length) % this.items.length;
            if (this.index < this._first) this._first = this.index;
            if (this.index >= this._first + 10) this._first = this.index - 9;
            this.requestPaint();
        }

        choose() {
            const it = this.items[this.index];
            if (it && this.onChoose) this.onChoose(it);
        }

        onPress(e) {
            const i = this._first + Math.floor((e.layerY - 4) / 24);
            if (i >= 0 && i < this.items.length) {
                this.index = i;
                this.choose();
            }
        }

        paint(ctx, w, h) {
            if (!this.items.length) return;
            const t = UI.theme;
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 16;
            ctx.fillStyle = t.popover;
            ctx.fillRect(0, 0, w, h, 8);
            ctx.shadowBlur = 0;
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 8);
            ctx.textBaseline = "middle";
            const rows = Math.min(10, this.items.length);
            for (let r = 0; r < rows; r++) {
                const i = this._first + r, it = this.items[i];
                if (!it) break;
                const y = 4 + r * 24;
                if (i == this.index) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(4, y, w - 8, 24, 5);
                }
                const kindColor = it.kind == "method" ? "#ffb13b" : it.kind == "getter" ? "#4fe3ff" : "#b18cff";
                ctx.fillStyle = kindColor;
                ctx.fillRect(12, y + 9, 6, 6, 1.5);
                UI.setFont(ctx, { fontSize: 13, fontFamily: MONO() });
                ctx.fillStyle = t.foreground;
                ctx.fillText(this.prefix, 26, y + 12);
                const pw = ctx.measureText(this.prefix).width;
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(it.name.slice(this.prefix.length) + (it.kind == "method" ? "()" : ""), 26 + pw, y + 12);
                UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                ctx.fillStyle = "#52525b";
                ctx.fillText(it.kind, w - 12 - ctx.measureText(it.kind).width, y + 12);
            }
        }
    }
    UI.define("insp-suggest", Suggest);

    /* }}} */
})();
