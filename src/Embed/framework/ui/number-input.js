/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-number-input value="42" min="0" max="100" step="1" suffix="px"></ui-number-input>

    An input of numbers, with the editing of <ui-input> and :
    - steppers on the right : a click goes one step, held it repeats (faster
      and faster), dragged up or down it scrubs the value (one step per 4 px)
    - Up/Down : one step (Shift : 10 steps, Alt : a tenth of a step)
    - the value is parsed, clamped and rounded to the precision of the step
      when it's committed (Enter, focus lost); simple expressions are
      computed ("2*8+1")
    Read it as a number with `valueAsNumber`.
    Events : input { value } (a number, NaN while what is typed isn't one),
             commit { value } (a number)
*/
(function() {
    const STEPPER = 26;

    class NumberInput extends UI.Input {
        static get props() {
            return {
                min:    { type: Number, default: -Infinity },
                max:    { type: Number, default: Infinity },
                step:   { type: Number, default: 1 },
                suffix: { type: String }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this._repeat = null;
        }

        measure() {
            super.measure();
            if (this.style.width === 240) {
                this.style.width = 160;
            }
        }

        get precision() {
            const s = String(this.step);
            const dot = s.indexOf(".");
            return dot < 0 ? 0 : s.length - dot - 1;
        }

        /* "12", "1.5e2", "2*8+1"... : NaN if it isn't a number */
        static parse(text) {
            text = String(text).trim().replace(",", ".");
            if (text === "") return NaN;
            if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return parseFloat(text);
            if (/^[-+*/().\d\s]+$/.test(text)) {
                try {
                    const v = Function(`"use strict"; return (${text});`)();
                    return typeof v == "number" && isFinite(v) ? v : NaN;
                } catch (e) {
                    return NaN;
                }
            }
            return NaN;
        }

        get valueAsNumber() {
            return NumberInput.parse(this.value);
        }

        set valueAsNumber(n) {
            this.value = this.format(this.clamp(n));
        }

        clamp(n) {
            n = Math.min(this.max, Math.max(this.min, n));
            const p = Math.pow(10, this.precision);
            return Math.round(n * p) / p;
        }

        format(n) {
            return isNaN(n) ? "" : n.toFixed(this.precision);
        }

        /* One more (or less) step, from the value or from min / 0 */
        stepBy(n) {
            let v = this.valueAsNumber;
            if (isNaN(v)) {
                v = isFinite(this.min) ? this.min : 0;
            }
            const next = this.clamp(v + n * this.step);
            const text = this.format(next);
            if (text !== this.value) {
                this._edit(text, text.length);
            }
        }

        /* Only what a number can be made of */
        insert(text) {
            super.insert(String(text).replace(/[^-+*/().,\deE\s]/g, ""));
        }

        _edit(value, caret) {
            this._editing = true;
            this.value = value;
            this._editing = false;
            this._caret = this._anchor = caret;
            this._preferredX = null;
            this._moved();
            this.emit("input", { value: NumberInput.parse(value) });
        }

        commit() {
            const n = this.valueAsNumber;
            const text = isNaN(n) ? this.value : this.format(this.clamp(n));
            if (text !== this.value) {
                this._editing = true;
                this.value = text;
                this._editing = false;
                this._caret = this._anchor = text.length;
            }
            if (this.value !== this._committed) {
                this._committed = this.value;
                this.emit("commit", { value: this.valueAsNumber });
            }
        }

        onKeyDown(e) {
            if (e.keyCode == 38 || e.keyCode == 40) {
                const n = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
                this.stepBy(e.keyCode == 38 ? n : -n);
                return;
            }
            super.onKeyDown(e);
        }

        /* {{{ Steppers */

        get padRight() {
            return super.padRight + STEPPER - 4;
        }

        onAdornmentDown(x, y) {
            const w = this.getDimensions().width;
            if (x < w - STEPPER || this.disabled || this.readonly) {
                return super.onAdornmentDown(x, y);
            }
            const h = this.getDimensions().height;
            const dir = y < h / 2 ? 1 : -1;
            this._stepper = { dir, scrubbed: 0, start: this.valueAsNumber };
            this.stepBy(dir);
            /* Held : repeats, faster and faster */
            let delay = 400;
            const tick = () => {
                if (!this._stepper || this._stepper.scrubbed) return;
                this.stepBy(this._stepper.dir);
                delay = Math.max(30, delay * 0.8);
                this._repeat = setTimeout(tick, delay);
            };
            this._repeat = setTimeout(tick, delay);
            return true;
        }

        onPointerMove(dx, dy, e) {
            if (this._stepper) {
                /* Dragged : scrubs, one step per 4 pixels (up is more) */
                const steps = Math.round(-dy / 4);
                if (Math.abs(dy) > 3 || this._stepper.scrubbed) {
                    clearTimeout(this._repeat);
                    /* From the value before the press (its first step is undone) */
                    this._stepper.scrubbed = 1;
                    const base = isNaN(this._stepper.start) ? 0 : this._stepper.start;
                    const text = this.format(this.clamp(base + steps * this.step));
                    if (text !== this.value) {
                        this._edit(text, text.length);
                    }
                }
                return;
            }
            super.onPointerMove(dx, dy, e);
        }

        onPointerUp(dx, dy, e) {
            clearTimeout(this._repeat);
            if (this._stepper) {
                this._stepper = null;
                this.commit();
                this.requestPaint();
            }
        }

        /* }}} */

        paint(ctx, w, h) {
            super.paint(ctx, w, h);
            const t = UI.theme;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            /* The suffix, after the text */
            if (this.suffix && this.value) {
                const widths = this.widths();
                const x = this.padLeft - this._scrollX + widths[widths.length - 1] + 3;
                if (x < w - this.padRight) {
                    UI.setFont(ctx, this.font);
                    ctx.fillStyle = t.mutedForeground;
                    ctx.textBaseline = "middle";
                    ctx.fillText(this.suffix, x, h / 2 + 0.5);
                }
            }

            /* The steppers : two halves, the one pressed is lit */
            const x = w - STEPPER;
            const hover = this.tween("stepHover", this.hovered ? 1 : 0, 120);
            ctx.fillStyle = t.input;
            ctx.fillRect(x, 6, 1, h - 12);
            if (this._stepper) {
                ctx.fillStyle = t.accent;
                ctx.fillRect(x + 1, this._stepper.dir > 0 ? 3 : h / 2, STEPPER - 4, h / 2 - 3, 3);
            }
            const v = this.valueAsNumber;
            const color = (on) => on ? t.foreground : UI.alpha(t.mutedForeground, 0.5);
            const atMax = !isNaN(v) && v >= this.max, atMin = !isNaN(v) && v <= this.min;
            ctx.globalAlpha = (this.disabled ? 0.5 : 1) * (0.6 + 0.4 * hover);
            UI.drawIcon(ctx, "ion-chevron-up", x + STEPPER / 2, h / 2 - 7, 10, color(!atMax));
            UI.drawIcon(ctx, "ion-chevron-down", x + STEPPER / 2, h / 2 + 7, 10, color(!atMin));
            ctx.globalAlpha = 1;
        }
    }

    UI.define("number-input", NumberInput);
})();
