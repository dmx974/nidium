/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-calendar value="2026-12-10" min="2026-01-01" max="2027-12-31" week-start="1"></ui-calendar>

    A month : the days in a grid, the month and the arrows above. The months
    slide when they change, the highlight glides from day to day.
    value     : "YYYY-MM-DD" (empty : nothing selected)
    min, max  : the days out of them are disabled
    weekStart : 0 Sunday, 1 Monday (default)
    Keyboard  : arrows (a day, a week), Page up/down (a month, Shift : a
                year), Home/End (the week), Enter/Space choose, T today
    Events    : select { value, date }
*/
(function() {
    const CELL = 36, PAD = 10, HEADER = 40, WEEKDAYS = 26;
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
                    "August", "September", "October", "November", "December"];
    const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

    const pad2 = (n) => (n < 10 ? "0" : "") + n;

    UI.formatDate = function(d) {
        return d ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` : "";
    };

    UI.parseDate = function(s) {
        const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || "").trim());
        return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    };

    const sameDay = (a, b) => a && b && a.getFullYear() == b.getFullYear() &&
                              a.getMonth() == b.getMonth() && a.getDate() == b.getDate();
    const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const addMonths = (d, n) => {
        const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
        const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
        return new Date(r.getFullYear(), r.getMonth(), Math.min(d.getDate(), last));
    };

    class Calendar extends UI.Component {
        static get props() {
            return {
                value:     { type: String },
                min:       { type: String },
                max:       { type: String },
                weekStart: { type: Number, default: 1 },
                /* In a date picker : the picker keeps the focus and gives it the keys */
                embedded:  { type: Boolean }
            };
        }

        get focusable() { return !this.embedded; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
            const d = UI.parseDate(this.value) || new Date();
            this._month = new Date(d.getFullYear(), d.getMonth(), 1);
            this._active = d;
            this._hover = null;
            this._slide = 0;

            this.on("mousemove", (e) => {
                const hit = this.hitTest(e.layerX, e.layerY);
                const day = hit && hit.day && !this.isDisabled(hit.day) ? hit.day : null;
                if (!sameDay(day, this._hover) || hit && hit.arrow != this._hoverArrow) {
                    this._hover = day;
                    this._hoverArrow = hit && hit.arrow;
                    this.requestPaint();
                }
            });
            this.on("mouseleave", () => {
                this._hover = null;
                this._hoverArrow = null;
                this.requestPaint();
            });
        }

        measure() {
            this.style.width = PAD * 2 + CELL * 7;
            this.style.height = PAD * 2 + HEADER + WEEKDAYS + CELL * 6;
        }

        propChanged(name, value) {
            if (name == "value") {
                const d = UI.parseDate(value);
                if (d) {
                    this._active = d;
                    if (this._month) this.showMonth(d, false);
                }
            }
        }

        get selectedDate() { return UI.parseDate(this.value); }

        isDisabled(d) {
            const min = UI.parseDate(this.min), max = UI.parseDate(this.max);
            return (min && d < min) || (max && d > max);
        }

        /* The first day of the grid of |month| */
        gridStart(month) {
            const shift = (month.getDay() - this.weekStart + 7) % 7;
            return addDays(month, -shift);
        }

        showMonth(d, animate = true) {
            const month = new Date(d.getFullYear(), d.getMonth(), 1);
            const diff = (month.getFullYear() - this._month.getFullYear()) * 12 + month.getMonth() - this._month.getMonth();
            if (!diff) return;
            if (animate) {
                /* The old month leaves on one side, the new one comes from the other */
                this._previous = this._month;
                this._slideDir = Math.sign(diff);
                this._uiTweens.slide = { value: 0, from: 0, target: 0, start: Date.now() };
            }
            this._month = month;
            this.requestPaint();
        }

        moveActive(d) {
            this._active = d;
            this.showMonth(d);
            this.requestPaint();
        }

        choose(d) {
            if (!d || this.isDisabled(d)) return;
            this._active = d;
            this.showMonth(d);
            this.value = UI.formatDate(d);
            this.emit("select", { value: this.value, date: d });
        }

        /* {{{ Input */

        hitTest(x, y) {
            const w = PAD * 2 + CELL * 7;
            if (y >= PAD && y < PAD + HEADER - 6) {
                if (x >= PAD && x < PAD + 30) return { arrow: -1 };
                if (x >= w - PAD - 30 && x < w - PAD) return { arrow: 1 };
                return null;
            }
            const gy = y - PAD - HEADER - WEEKDAYS, gx = x - PAD;
            if (gy < 0 || gx < 0 || gx >= CELL * 7 || gy >= CELL * 6) return null;
            const i = Math.floor(gy / CELL) * 7 + Math.floor(gx / CELL);
            return { day: addDays(this.gridStart(this._month), i) };
        }

        onPointerDown(e) {
            const hit = this.hitTest(e.layerX, e.layerY);
            if (!hit) return;
            if (hit.arrow) {
                this.moveActive(addMonths(this._active, hit.arrow));
            } else {
                this.choose(hit.day);
            }
        }

        onKeyDown(e) {
            const a = this._active;
            switch (e.keyCode) {
                case 37: return this.moveActive(addDays(a, -1));
                case 39: return this.moveActive(addDays(a, 1));
                case 38: return this.moveActive(addDays(a, -7));
                case 40: return this.moveActive(addDays(a, 7));
                case 33: return this.moveActive(addMonths(a, e.shiftKey ? -12 : -1));
                case 34: return this.moveActive(addMonths(a, e.shiftKey ? 12 : 1));
                case 36: return this.moveActive(addDays(a, -((a.getDay() - this.weekStart + 7) % 7)));
                case 35: return this.moveActive(addDays(a, 6 - ((a.getDay() - this.weekStart + 7) % 7)));
                case 84: return this.moveActive(new Date());
                case 13: case 32: return this.choose(this._active);
                case 27: return this.embedded ? null : UI.blur();
            }
        }

        /* }}} */

        paintMonth(ctx, month, ox, showActive, alpha = 1) {
            const t = UI.theme;
            const today = new Date();
            const selected = this.selectedDate;
            const start = this.gridStart(month);
            const top = PAD + HEADER + WEEKDAYS;
            UI.setFont(ctx, { fontSize: 13 });
            ctx.textBaseline = "middle";

            for (let i = 0; i < 42; i++) {
                const d = addDays(start, i);
                const x = ox + PAD + (i % 7) * CELL, y = top + Math.floor(i / 7) * CELL;
                const out = d.getMonth() != month.getMonth();
                const disabled = this.isDisabled(d);
                const sel = sameDay(d, selected);
                const label = String(d.getDate());

                if (sel) {
                    ctx.fillStyle = t.primary;
                    ctx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4, t.radius - 2);
                } else if (sameDay(d, today)) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4, t.radius - 2);
                }
                ctx.globalAlpha = alpha;
                ctx.fillStyle = sel ? t.primaryForeground : out || disabled ? t.mutedForeground : t.foreground;
                ctx.globalAlpha = alpha * (disabled ? 0.35 : out ? 0.55 : 1);
                UI.setFont(ctx, { fontSize: 13, fontFamily: sel || sameDay(d, today) ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillText(label, x + (CELL - ctx.measureText(label).width) / 2, y + CELL / 2 + 0.5);
                ctx.globalAlpha = alpha;
            }

            /* The keyboard (or hover) highlight : a ring that glides from day to day */
            const focusDay = showActive && (this.focused || this.embedded) && UI.keyboardFocus() !== false
                ? this._active : null;
            const ringDay = this._hover || focusDay;
            if (ringDay && !this._previous) {
                const i = Math.round((ringDay - start) / 86400000);
                if (i >= 0 && i < 42) {
                    const rx = this.tween("ringX", (i % 7) * CELL, 90);
                    const ry = this.tween("ringY", Math.floor(i / 7) * CELL, 90);
                    ctx.lineWidth = 1.5;
                    ctx.strokeStyle = this._hover ? UI.alpha(t.foreground, 0.35) : t.ring;
                    ctx.strokeRect(ox + PAD + rx + 2.5, top + ry + 2.5, CELL - 5, CELL - 5, t.radius - 2);
                }
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.globalAlpha = this.disabled ? 0.5 : 1;

            /* In a date picker : a floating card, that fades in sliding from the trigger */
            if (this.embedded) {
                const open = this.tween("open", 1, 160);
                ctx.globalAlpha = open;
                ctx.translate(0, (1 - open) * (this._up ? 6 : -6));
                if (UI.Overlays && UI.Overlays.paintCard) {
                    UI.Overlays.paintCard(ctx, w, h, { alpha: open });
                } else {
                    ctx.shadowColor = t.shadow;
                    ctx.shadowBlur = 18;
                    ctx.shadowOffsetY = 6;
                    ctx.fillStyle = t.popover;
                    ctx.fillRect(0, 0, w, h, t.radius);
                    ctx.shadowBlur = 0;
                    ctx.shadowOffsetY = 0;
                    ctx.shadowColor = "rgba(0,0,0,0)";
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = t.border;
                    ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
                }
                ctx.globalAlpha = open;
            }

            /* Header : the arrows and the month */
            const arrow = (dir, x) => {
                if (this._hoverArrow == dir) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(x, PAD + 2, 28, 28, t.radius - 2);
                }
                UI.drawIcon(ctx, dir < 0 ? "ion-chevron-left" : "ion-chevron-right", x + 14, PAD + 16, 12, t.foreground);
            };
            arrow(-1, PAD);
            arrow(1, w - PAD - 28);
            const title = `${MONTHS[this._month.getMonth()]} ${this._month.getFullYear()}`;
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ctx.fillText(title, (w - ctx.measureText(title).width) / 2, PAD + 16);

            /* The names of the days */
            UI.setFont(ctx, { fontSize: 12 });
            ctx.fillStyle = t.mutedForeground;
            for (let i = 0; i < 7; i++) {
                const name = DAYS[(i + this.weekStart) % 7];
                ctx.fillText(name, PAD + i * CELL + (CELL - ctx.measureText(name).width) / 2, PAD + HEADER + WEEKDAYS / 2 - 4);
            }

            /* The grid, sliding when the month changes */
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, PAD + HEADER + WEEKDAYS - 2, w, CELL * 6 + 4);
            ctx.clip();
            if (this._previous) {
                const p = this.tween("slide", 1, 220);
                const dx = (w - PAD) * p * this._slideDir;
                ctx.globalAlpha = 1 - p;
                this.paintMonth(ctx, this._previous, -dx, false, 1 - p);
                ctx.globalAlpha = p;
                this.paintMonth(ctx, this._month, (w - PAD) * this._slideDir - dx, false, p);
                ctx.globalAlpha = 1;
                if (p >= 1) {
                    this._previous = null;
                    this._uiRepaintSoon();
                }
            } else {
                this.paintMonth(ctx, this._month, 0, true);
            }
            ctx.restore();

            this.paintFocusRing(ctx, w, h, t.radius);
        }
    }

    UI.define("calendar", Calendar);
})();
