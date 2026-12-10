/* The custom elements of Stride. All the colors come from UI.theme (or are the fixed colors of the rings and the heart). */
"use strict";
{
    const font = (ctx, size, strong) => UI.setFont(ctx, { fontSize: size, fontFamily: strong ? UI.theme.fontFamilyStrong : UI.theme.fontFamily });
    const outCubic = (p) => 1 - Math.pow(1 - p, 3);
    const rightText = (ctx, text, x, y, size, strong) => {
        ctx.fillText(text, x - UI.measureText(text, { fontSize: size, fontFamily: strong ? UI.theme.fontFamilyStrong : UI.theme.fontFamily }), y);
    };

    class Base extends UI.Component {
        get interactive() { return false; }
        anim(ms) {
            const p = Math.min(1, (Date.now() - this.t0) / ms);
            if (p < 1) this._uiRepaintSoon();
            return p;
        }
    }
    require("ElementsStyles").ElementStyle.Inherit(Base);

    /* The three activity rings, drawn in one paint: arcs in small steps give a sweep gradient, round caps are circles */
    class Rings extends Base {
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.t0 = Date.now();
            this.rings = [];
        }
        restart() { this.t0 = Date.now(); this.requestPaint(); }
        paint(ctx, w, h) {
            const t = UI.theme, cx = w / 2, cy = h / 2;
            const p = outCubic(this.anim(1400));
            const th = 24, gap = 5;
            let total = 0;
            this.rings.forEach((r, i) => {
                const rad = Math.min(w, h) / 2 - th / 2 - 4 - i * (th + gap);
                const v = Math.min(1, r.value / r.goal) * outCubic(Math.min(1, Math.max(0, (Date.now() - this.t0 - i * 160) / 1300)));
                ctx.lineWidth = th;
                ctx.lineCap = "butt";
                ctx.strokeStyle = t.track;
                ctx.beginPath();
                ctx.arc(cx, cy, rad, 0, Math.PI * 2);
                ctx.stroke();
                if (v > 0.002) {
                    const a0 = -Math.PI / 2, steps = Math.max(2, Math.ceil(v * 72));
                    for (let k = 0; k < steps; k++) {
                        const s0 = a0 + (k / steps) * v * Math.PI * 2, s1 = a0 + ((k + 1) / steps) * v * Math.PI * 2 + 0.012;
                        ctx.strokeStyle = UI.mix(r.colors[0], r.colors[1], k / steps);
                        ctx.beginPath();
                        ctx.arc(cx, cy, rad, s0, s1);
                        ctx.stroke();
                    }
                    // Round caps: a disc at the start and one at the tip
                    ctx.fillStyle = r.colors[0];
                    ctx.beginPath(); ctx.arc(cx + Math.cos(a0) * rad, cy + Math.sin(a0) * rad, th / 2, 0, Math.PI * 2); ctx.fill();
                    const ae = a0 + v * Math.PI * 2;
                    ctx.fillStyle = r.colors[1];
                    ctx.beginPath(); ctx.arc(cx + Math.cos(ae) * rad, cy + Math.sin(ae) * rad, th / 2, 0, Math.PI * 2); ctx.fill();
                }
                total += Math.min(1, r.value / r.goal);
            });
            ctx.textBaseline = "middle";
            font(ctx, 34, true);
            ctx.fillStyle = t.foreground;
            const txt = Math.round(total / this.rings.length * 100 * p) + "%";
            ctx.fillText(txt, cx - UI.measureText(txt, { fontSize: 34, fontFamily: t.fontFamilyStrong }) / 2, cy - 6);
            font(ctx, 12);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText("of your goals", cx - UI.measureText("of your goals", { fontSize: 12 }) / 2, cy + 20);
        }
    }

    /* A beating heart: drawn with beziers, the beat follows bpm */
    class Heart extends Base {
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.bpm = 72;
            this.t0 = Date.now();
        }
        paint(ctx, w, h) {
            const cx = w / 2, cy = h / 2 + 6;
            const period = 60000 / this.bpm, ph = ((Date.now() - this.t0) % period) / period;
            const beat = Math.exp(-ph * 7) * (1 - ph) + 0.55 * Math.exp(-Math.pow((ph - 0.28) * 9, 2));
            const s = (Math.min(w, h) / 120) * (1 + 0.16 * beat);
            const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.5);
            g.addColorStop(0, "rgba(255,45,85," + (0.22 + 0.3 * beat) + ")");
            g.addColorStop(1, "rgba(255,45,85,0)");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(s, s);
            ctx.beginPath();
            ctx.moveTo(0, 38);
            ctx.bezierCurveTo(-60, -2, -42, -48, -20, -40);
            ctx.bezierCurveTo(-8, -37, 0, -26, 0, -22);
            ctx.bezierCurveTo(0, -26, 8, -37, 20, -40);
            ctx.bezierCurveTo(42, -48, 60, -2, 0, 38);
            ctx.closePath();
            const hg = ctx.createLinearGradient(0, -45, 0, 40);
            hg.addColorStop(0, "#ff6b8b");
            hg.addColorStop(1, "#e11d48");
            ctx.fillStyle = hg;
            ctx.fill();
            ctx.restore();
            this._uiRepaintSoon();
        }
    }

    /* The live heart rate: the last samples as a line with a fill */
    class Live extends Base {
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.samples = [];
        }
        paint(ctx, w, h) {
            const t = UI.theme, s = this.samples;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius + 4);
            ctx.strokeStyle = t.border;
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius + 4);
            const lo = 60, hi = 190, x0 = 16, x1 = w - 16, y0 = 28, y1 = h - 14;
            const yOf = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
            ctx.textBaseline = "middle";
            font(ctx, 11);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText("LIVE HEART RATE", x0, 14);
            [100, 140, 170].forEach((v) => {
                ctx.fillStyle = t.border;
                ctx.fillRect(x0, yOf(v), x1 - x0, 1);
            });
            if (s.length < 2) return;
            const n = 60, step = (x1 - x0) / (n - 1);
            const pts = s.map((v, i) => [x1 - (s.length - 1 - i) * step, yOf(v)]);
            const grad = ctx.createLinearGradient(0, y0, 0, y1);
            grad.addColorStop(0, "rgba(255,45,85,0.35)");
            grad.addColorStop(1, "rgba(255,45,85,0)");
            ctx.beginPath();
            pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.lineTo(pts[pts.length - 1][0], y1);
            ctx.lineTo(pts[0][0], y1);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();
            ctx.beginPath();
            pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.lineWidth = 2;
            ctx.lineCap = "round";
            ctx.strokeStyle = "#ff2d55";
            ctx.stroke();
        }
    }

    /* The big clock: fixed width cells so digits do not jump */
    class Clock extends Base {
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.ms = 0;
        }
        paint(ctx, w, h) {
            const t = UI.theme, text = fmtClock(this.ms);
            ctx.textBaseline = "middle";
            const size = 72, f = { fontSize: size, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, f);
            ctx.fillStyle = t.foreground;
            const cell = UI.measureText("0", f) + 2;
            let total = 0;
            for (const ch of text) total += (ch == ":" || ch == ".") ? cell * 0.5 : cell;
            let x = (w - total) / 2;
            for (const ch of text) {
                const cw = (ch == ":" || ch == ".") ? cell * 0.5 : cell;
                ctx.fillText(ch, x + (cw - UI.measureText(ch, f)) / 2, h / 2);
                x += cw;
            }
        }
    }

    /* A lap */
    class Lap extends Base {
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.lap = null;
        }
        paint(ctx, w, h) {
            const t = UI.theme, l = this.lap;
            if (!l) return;
            ctx.fillStyle = l.best ? UI.alpha(t.success, 0.12) : l.worst ? UI.alpha(t.destructive, 0.1) : "rgba(0,0,0,0)";
            ctx.fillRect(0, 0, w, h, 8);
            ctx.textBaseline = "middle";
            font(ctx, 14, true);
            ctx.fillStyle = t.foreground;
            ctx.fillText("Lap " + l.n, 12, h / 2 + 0.5);
            font(ctx, 14);
            ctx.fillStyle = l.best ? t.success : l.worst ? t.destructive : t.foreground;
            ctx.fillText(fmtClock(l.split), 100, h / 2 + 0.5);
            ctx.fillStyle = t.mutedForeground;
            rightText(ctx, fmtClock(l.total), w - 12, h / 2 + 0.5, 14);
            ctx.fillStyle = UI.alpha(t.mutedForeground, 0.2);
            ctx.fillRect(12, h - 1, w - 24, 1);
        }
    }

    /* A line of the week list */
    class Row extends UI.Component {
        get interactive() { return true; }
        constructor(a) {
            super(a);
            this.style.flexShrink = 0;
            this.item = null;
        }
        onPress() { this.emit("pick", { item: this.item }); }
        paint(ctx, w, h) {
            const t = UI.theme, it = this.item;
            if (!it) return;
            const hv = this.tween("h", this.hovered ? 1 : 0, 120);
            ctx.fillStyle = UI.alpha(t.accent, hv);
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.fillStyle = UI.alpha(t.mutedForeground, 0.2);
            ctx.fillRect(14, h - 1, w - 28, 1);
            ctx.fillStyle = UI.alpha("#ff2d55", 0.14);
            ctx.beginPath(); ctx.arc(40, h / 2, 18, 0, Math.PI * 2); ctx.fill();
            UI.drawIcon(ctx, it.icon, 40, h / 2, 20, "#ff2d55");
            ctx.textBaseline = "middle";
            font(ctx, 15, true);
            ctx.fillStyle = t.foreground;
            ctx.fillText(it.name, 72, h / 2 - 9);
            font(ctx, 12);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(it.day + "  -  " + it.min + " min", 72, h / 2 + 11);
            font(ctx, 14, true);
            ctx.fillStyle = t.foreground;
            rightText(ctx, it.kcal + " kcal", w - 150, h / 2 + 0.5, 14, true);
            UI.drawIcon(ctx, "ion-ios-heart", w - 118, h / 2, 14, "#ff2d55");
            font(ctx, 14);
            ctx.fillStyle = t.foreground;
            ctx.fillText(it.avg + " avg", w - 104, h / 2 + 0.5);
            UI.drawIcon(ctx, "ion-ios-arrow-forward", w - 28, h / 2, 14, t.mutedForeground);
        }
    }

    UI.define("stride-rings", Rings);
    UI.define("stride-heart", Heart);
    UI.define("stride-live", Live);
    UI.define("stride-clock", Clock);
    UI.define("stride-lap", Lap);
    UI.define("stride-row", Row);
}
