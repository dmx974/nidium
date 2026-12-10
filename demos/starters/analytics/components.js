/*
 * Meridian components, all painted by hand:
 *   <ui-an-stat>   a KPI card: text, delta and a sparkline of Path2D
 *   <ui-an-chart>  a revenue chart drawn with Path2D (area, line, grid), with a crosshair and a tooltip
 * The 3D (bars, globe) are the <ui-chart3d> and <ui-globe> of the kit.
 * Nothing here runs while nothing moves: they paint on demand.
 */
const { money, compact } = require("./data.js");

const lerp = (a, b, t) => a + (b - a) * t;
const niceMax = (v) => {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, v))));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
};

{
    /* ------------------------------------------------------------------ the chart */
    class AnChart extends UI.Component {
        static get props() {
            return {
                values: { type: Array, default: [] },
                labels: { type: Array, default: [] },
                color: { type: String, default: "" },
                prefix: { type: String, default: "" },
                chartHeight: { type: Number, default: 240, layout: true }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._from = null;
            this._to = [];
            this._gen = 0;
            this._hi = -1;
            this.on("mousemove", (e) => {
                const i = this.indexAt(e.layerX);
                if (i !== this._hi) { this._hi = i; this.requestPaint(); }
            });
            this.on("mouseleave", () => {
                if (this._hi !== -1) { this._hi = -1; this.requestPaint(); }
            });
        }

        measure() { this.style.height = this.chartHeight; }

        propChanged(name, value) {
            if (name != "values") return;
            /* Morph from what is shown to the new values (resampled when the count differs) */
            const shown = this._shown || this._to;
            const n = value.length;
            this._from = n && shown.length
                ? Array.from({ length: n }, (_, i) => shown[Math.min(shown.length - 1, Math.round(i / Math.max(1, n - 1) * (shown.length - 1)))])
                : value.slice();
            this._to = value.slice();
            this._gen++;
            this.requestPaint();
        }

        plot(w, h) { return { l: 52, r: 16, t: 14, b: 28, w: w - 68, h: h - 42 }; }

        indexAt(x) {
            const n = this._to.length, p = this.plot(this.getDimensions().width, 0);
            if (n < 2) return -1;
            const i = Math.round((x - p.l) / p.w * (n - 1));
            return i < 0 || i > n - 1 ? -1 : i;
        }

        paint(ctx, w, h) {
            const t = UI.theme, color = this.color || t.primary, n = this._to.length;
            if (n < 2 || !(w > 80)) return;
            const k = this.tween("morph", this._gen, 520) - (this._gen - 1);
            const shown = this._shown = this._to.map((v, i) => lerp(this._from[i], v, Math.min(1, Math.max(0, k))));
            const max = this.tween("max", niceMax(Math.max.apply(null, this._to) * 1.08), 520);
            const p = this.plot(w, h);
            const X = (i) => p.l + i / (n - 1) * p.w, Y = (v) => p.t + p.h - v / max * p.h;

            /* The grid: all its lines are one path */
            const grid = new Path2D();
            UI.setFont(ctx, { fontSize: 11 });
            ctx.textBaseline = "middle";
            ctx.fillStyle = t.mutedForeground;
            for (let g = 0; g <= 4; g++) {
                const y = Math.round(Y(max * g / 4)) + 0.5;
                grid.moveTo(p.l, y);
                grid.lineTo(p.l + p.w, y);
                const label = this.prefix + compact(max * g / 4);
                ctx.fillText(label, p.l - 8 - UI.measureText(label, { fontSize: 11 }), y);
            }
            ctx.strokeStyle = t.border;
            ctx.lineWidth = 1;
            ctx.stroke(grid);

            /* The labels of the x axis: about six of them */
            const step = Math.max(1, Math.ceil(n / 6));
            for (let i = 0; i < n; i += step) {
                const s = String(this.labels[i] || "");
                ctx.fillText(s, X(i) - UI.measureText(s, { fontSize: 11 }) / 2, h - 10);
            }

            /* The curve: horizontal bezier steps (no overshoot), then the same path closed down to the axis */
            const line = new Path2D();
            line.moveTo(X(0), Y(shown[0]));
            for (let i = 1; i < n; i++) {
                const xm = (X(i - 1) + X(i)) / 2;
                line.bezierCurveTo(xm, Y(shown[i - 1]), xm, Y(shown[i]), X(i), Y(shown[i]));
            }
            const area = new Path2D(line);
            area.lineTo(X(n - 1), p.t + p.h);
            area.lineTo(X(0), p.t + p.h);
            area.closePath();
            const g = ctx.createLinearGradient(0, p.t, 0, p.t + p.h);
            g.addColorStop(0, UI.alpha(color, 0.42));
            g.addColorStop(1, UI.alpha(color, 0));
            ctx.fillStyle = g;
            ctx.fill(area);
            ctx.lineJoin = "round";
            ctx.strokeStyle = UI.alpha(color, 0.25);
            ctx.lineWidth = 7;
            ctx.stroke(line);
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.5;
            ctx.stroke(line);

            /* The crosshair and its tooltip */
            const i = this._hi;
            if (i >= 0 && i < n) {
                const x = X(i), y = Y(shown[i]);
                ctx.strokeStyle = UI.alpha(t.foreground, 0.25);
                ctx.lineWidth = 1;
                const cross = new Path2D();
                cross.moveTo(Math.round(x) + 0.5, p.t);
                cross.lineTo(Math.round(x) + 0.5, p.t + p.h);
                ctx.stroke(cross);
                ctx.fillStyle = t.card;
                ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = color;
                ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();

                const text = this.prefix + Math.round(this._to[i]).toLocaleString("en-US");
                const sub = String(this.labels[i] || "");
                const tw = Math.max(UI.measureText(text, { fontSize: 13, fontFamily: t.fontFamilyStrong }), UI.measureText(sub, { fontSize: 11 })) + 20;
                const tx = Math.min(w - tw - 4, Math.max(p.l, x - tw / 2)), ty = Math.max(2, y - 56);
                ctx.fillStyle = t.popover;
                ctx.fillRect(tx, ty, tw, 40, 8);
                ctx.strokeStyle = t.border;
                ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, 39, 8);
                ctx.fillStyle = t.mutedForeground;
                UI.setFont(ctx, { fontSize: 11 });
                ctx.fillText(sub, tx + 10, ty + 12);
                ctx.fillStyle = t.foreground;
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                ctx.fillText(text, tx + 10, ty + 28);
            }
        }
    }
    UI.define("an-chart", AnChart);

    /* ------------------------------------------------------------------ a KPI card: text, delta and a sparkline of Path2D */
    class AnStat extends UI.Component {
        static get props() {
            return {
                label: { type: String }, value: { type: String }, delta: { type: String },
                line: { type: Array, default: [] }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.coating = 24;
            this.style.flexShrink = 0;
            this.style.height = 132;
            this._gen = 0;
        }
        propChanged(name) { if (name == "line") this._gen++; }
        paint(ctx, w, h) {
            const t = UI.theme, down = String(this.delta).charAt(0) == "-";
            ctx.fillStyle = UI.alpha(t.card, 1);
            ctx.fillRect(0, 0, w, h, 12);
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
            UI.setFont(ctx, { fontSize: 13 });
            ctx.textBaseline = "middle";
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(this.label || "", 20, 26);
            UI.setFont(ctx, { fontSize: 28, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.value || "", 20, 58);
            const dc = down ? t.destructive : t.success;
            const d = (down ? "" : "+") + this.delta;
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            const dw = UI.measureText(d, { fontSize: 12, fontFamily: t.fontFamilyStrong }) + 16;
            ctx.fillStyle = UI.alpha(dc, 0.15);
            ctx.fillRect(20, 80, dw, 22, 11);
            ctx.fillStyle = dc;
            ctx.fillText(d, 28, 91.5);
            /* The sparkline, on the right half */
            const v = this.line, n = v.length;
            if (n < 2) return;
            const k = Math.min(1, this.tween("in", this._gen, 600) - (this._gen - 1) + (this._gen ? 0 : 1));
            const max = Math.max.apply(null, v), min = Math.min.apply(null, v);
            const x0 = w * 0.5, pw = w * 0.5 - 20, y0 = 20, ph = h - 52;
            const p = new Path2D();
            v.forEach((val, i) => {
                const x = x0 + i / (n - 1) * pw, y = y0 + ph - (val - min) / Math.max(1, max - min) * ph * k;
                i ? p.lineTo(x, y) : p.moveTo(x, y);
            });
            const a = new Path2D(p);
            a.lineTo(x0 + pw, y0 + ph);
            a.lineTo(x0, y0 + ph);
            a.closePath();
            const g = ctx.createLinearGradient(0, y0, 0, y0 + ph);
            g.addColorStop(0, UI.alpha(t.primary, 0.35));
            g.addColorStop(1, UI.alpha(t.primary, 0));
            ctx.fillStyle = g;
            ctx.fill(a);
            ctx.lineJoin = "round";
            ctx.lineWidth = 2;
            ctx.strokeStyle = t.primary;
            ctx.stroke(p);
        }
    }
    UI.define("an-stat", AnStat);
}
