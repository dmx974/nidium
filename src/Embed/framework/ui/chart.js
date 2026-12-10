/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-chart type="area" data='[{"name": "Visits", "values": [3, 5, 4, 8]}]' labels='["Mon", "Tue", "Wed", "Thu"]'>

    type        : line, area, bar, donut, sparkline
    data        : series [{ name, color, values: [...] }] (a JSON string, or a JS array). A plain array of numbers
                  is one series. A donut takes [{ name, color, value }].
    labels      : the x axis labels
    legend      : the legend (default: shown when there are several series, or for a donut)
    smooth      : smooth curves (default true)
    prefix, suffix : around the values ("$", "%")
    chartHeight : the height in pixels (default: 240, donut 200, sparkline 36)
    Setting `data` again animates from what is displayed to the new values (and the axis follows).
    Hover (mousemove): crosshair (bars: highlighted band, donut: the segment) and a tooltip with the values.
    The colors default to the theme (primary, info, success, warning, destructive...).
*/
{
    const ease = UI.ease.out;
    const DURATION = 700;

    const palette = () => {
        const t = UI.theme;
        return [t.primary, t.info, t.success, t.warning, t.destructive, "#ec4899"];
    };

    /* A tick step of 1, 2, 2.5 or 5 times a power of ten */
    function niceStep(raw) {
        const pow = Math.pow(10, Math.floor(Math.log10(raw)));
        const f = raw / pow;
        return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
    }
    function niceAxis(min, max) {
        min = Math.min(0, min);
        if (max <= min) max = min + 1;
        const step = niceStep((max - min) / 4);
        const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
        const ticks = [];
        for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
        return { min: lo, max: hi, ticks };
    }
    function compact(v) {
        const a = Math.abs(v);
        if (a >= 1e9) return +(v / 1e9).toFixed(1) + "B";
        if (a >= 1e6) return +(v / 1e6).toFixed(1) + "M";
        if (a >= 1e4) return +(v / 1e3).toFixed(1) + "K";
        return String(+v.toFixed(2));
    }
    function grouped(v) {
        const s = String(Math.round(v * 100) / 100);
        const [i, f] = s.split(".");
        return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
    }
    const lerp = (a, b, p) => a + (b - a) * p;

    class Chart extends UI.Component {
        static get props() {
            return {
                type:        { type: String, default: "line", layout: true },
                data:        { type: Array, default: [] },
                labels:      { type: Array, default: [] },
                legend:      { type: Boolean, default: true },
                smooth:      { type: Boolean, default: true },
                prefix:      { type: String },
                suffix:      { type: String },
                chartHeight: { type: Number, default: 0, layout: true }
            };
        }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._to = null;
            this._from = null;
            this._start = 0;
            this._hover = -1;
            this.measure();
            this.load(this.data, true);
            this.on("mousemove", (e) => {
                console.log('MM ' + this.type + ' target=' + (e.target && e.target.constructor && e.target.constructor.name) + ' same=' + (e.target === this) + ' lx=' + e.layerX + ' ly=' + e.layerY);
                const i = this.hitIndex(e.layerX, e.layerY);
                if (i !== this._hover) { this._hover = i; this.requestPaint(); }
                this._mx = e.layerX; this._my = e.layerY;
                if (this.type == "donut") this.requestPaint();
            });
        }
        cursorStyle() { return "default"; }
        measure() {
            const type = this.type;
            this.style.height = this.chartHeight || (type == "sparkline" ? 36 : type == "donut" ? 200 : 240);
            if (type == "sparkline") {
                this.style.width = this.style.width || 120;
            } else {
                this.style.alignSelf = "stretch";
            }
        }
        stateChanged(name, value) {
            if (name == "hovered" && !value && this._hover !== -1) { this._hover = -1; this.requestPaint(); }
        }
        propChanged(name, value) {
            if (name == "data" && this._to !== undefined) this.load(value, false);
            if (name == "type" && this._to) { this.load(this.data, true); }
            if (name == "labels") this._labels = null;
        }

        /* {{{ Data */
        normalize(data) {
            if (typeof data == "string") { try { data = JSON.parse(data); } catch (e) { data = []; } }
            data = data || [];
            if (data.length && typeof data[0] == "number") data = [{ name: "", values: data }];
            const colors = palette();
            return data.map((s, i) => ({
                name: s.name || "",
                color: s.color ? (s.color in UI.theme ? UI.theme[s.color] : s.color) : colors[i % colors.length],
                values: s.values ? s.values.slice() : [s.value || 0]
            }));
        }
        /* Becomes the target of the animation, from what is displayed now */
        load(data, entry) {
            const series = this.normalize(data);
            let min = 0, max = 0;
            for (const s of series) for (const v of s.values) { min = Math.min(min, v); max = Math.max(max, v); }
            const axis = niceAxis(min, max);
            const shown = this._to ? this.displayed() : null;
            this._from = entry || !shown ? null : shown;
            this._entry = entry || !shown;
            this._to = { series, axis };
            this._start = Date.now();
            this.requestPaint();
        }
        progress() {
            const k = Math.min(1, (Date.now() - this._start) / DURATION);
            if (k < 1) this._uiRepaintSoon();
            return ease(k);
        }
        /* What is shown at this time: { series: [{ values }], axis: { min, max } } */
        displayed(p = this.progress()) {
            const to = this._to, from = this._from;
            if (!to) return null;
            const out = { series: [], axis: { min: to.axis.min, max: to.axis.max } };
            to.series.forEach((s, si) => {
                const f = from && from.series[si];
                out.series.push({
                    values: s.values.map((v, i) => {
                        const base = f && f.values[i] !== undefined ? f.values[i] : (this._entry ? 0 : v);
                        return this.type == "donut" && this._entry ? v : lerp(base, v, p);
                    })
                });
            });
            if (from) {
                out.axis.min = lerp(from.axis.min, to.axis.min, p);
                out.axis.max = lerp(from.axis.max, to.axis.max, p);
            } else if (this.type != "donut") {
                out.axis.max = lerp(to.axis.min, to.axis.max, Math.max(p, 0.001));
            }
            return out;
        }
        labelAt(i) {
            const l = this.labels;
            return l && l[i] !== undefined ? String(l[i]) : String(i + 1);
        }
        count() {
            return this._to ? Math.max(0, ...this._to.series.map((s) => s.values.length)) : 0;
        }
        fmt(v) { return (this.prefix || "") + grouped(v) + (this.suffix || ""); }
        showLegend() {
            const n = this._to ? this._to.series.length : 0;
            return this.legend && (this.type == "donut" ? n > 0 : n > 1);
        }
        /* }}} */

        /* {{{ Geometry */
        plot(w, h) {
            const t = UI.theme, font = { fontSize: 11 };
            let widest = 0;
            for (const v of this._to.axis.ticks) {
                widest = Math.max(widest, UI.measureText((this.prefix || "") + compact(v) + (this.suffix || ""), font));
            }
            const left = Math.ceil(widest) + 14;
            const top = this.showLegend() ? 34 : 12;
            return { x: left, y: top, w: Math.max(10, w - left - 14), h: Math.max(10, h - top - 28) };
        }
        donutGeometry(w, h) {
            const legendW = this.showLegend() ? Math.min(150, w * 0.4) : 0;
            const size = Math.min(w - legendW - 8, h);
            const R = size / 2 - 6;
            return { cx: (w - legendW) / 2, cy: h / 2, R, thick: Math.max(10, R * 0.26), legendW };
        }
        hitIndex(x, y) {
            if (!this._to) return -1;
            const { width: w, height: h } = this.getDimensions();
            const n = this.count();
            if (this.type == "donut") {
                const g = this.donutGeometry(w, h), dx = x - g.cx, dy = y - g.cy, d = Math.hypot(dx, dy);
                if (d < g.R - g.thick - 4 || d > g.R + g.thick / 2 + 4) return -1;
                let a = Math.atan2(dy, dx) + Math.PI / 2;
                if (a < 0) a += Math.PI * 2;
                const vals = this._to.series.map((s) => s.values[0]);
                const total = vals.reduce((u, v) => u + v, 0) || 1;
                let acc = 0;
                for (let i = 0; i < vals.length; i++) {
                    acc += vals[i] / total * Math.PI * 2;
                    if (a <= acc) return i;
                }
                return -1;
            }
            if (this.type == "sparkline" || !n) return -1;
            const p = this.plot(w, h);
            if (x < p.x - 4 || x > p.x + p.w + 4) return -1;
            if (this.type == "bar") return Math.max(0, Math.min(n - 1, Math.floor((x - p.x) / (p.w / n))));
            return n < 2 ? 0 : Math.max(0, Math.min(n - 1, Math.round((x - p.x) / p.w * (n - 1))));
        }
        /* }}} */

        /* {{{ Painting */
        paint(ctx, w, h) {
            if (!this._to) return;
            this._pc = (this._pc || 0) + 1;
            let d;
            try { d = this.displayed(); } catch (e) { console.log('CHART displayed ' + e + e.stack); return; }
            ctx.textBaseline = "middle";
            try {
            switch (this.type) {
                case "donut":     this.paintDonut(ctx, w, h, d); break;
                case "sparkline": this.paintSparkline(ctx, w, h, d); break;
                default:          this.paintCartesian(ctx, w, h, d);
            }
            } catch (e) { console.log('CHART ' + e + ' ' + e.stack); }
        }
        /* A path through the points: horizontal bezier curves (no overshoot) or straight segments */
        trace(ctx, pts) {
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) {
                if (this.smooth) {
                    const xm = (pts[i - 1][0] + pts[i][0]) / 2;
                    ctx.bezierCurveTo(xm, pts[i - 1][1], xm, pts[i][1], pts[i][0], pts[i][1]);
                } else {
                    ctx.lineTo(pts[i][0], pts[i][1]);
                }
            }
        }
        gradient(ctx, color, y0, y1, a) {
            const g = ctx.createLinearGradient(0, y0, 0, y1);
            g.addColorStop(0, UI.alpha(color, a));
            g.addColorStop(1, UI.alpha(color, 0));
            return g;
        }
        paintLegend(ctx, x, y) {
            const t = UI.theme;
            UI.setFont(ctx, { fontSize: 12 });
            for (const s of this._to.series) {
                ctx.fillStyle = s.color;
                ctx.beginPath();
                ctx.arc(x + 4, y, 4, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(s.name, x + 14, y + 0.5);
                x += 14 + UI.measureText(s.name, { fontSize: 12 }) + 16;
            }
        }
        paintCartesian(ctx, w, h, d) {
            const t = UI.theme, type = this.type, n = this.count(), p = this.plot(w, h);
            const axis = this._to.axis, range = (d.axis.max - d.axis.min) || 1;
            const yOf = (v) => p.y + p.h - (v - d.axis.min) / range * p.h;
            const slot = n ? p.w / n : p.w;
            const xOf = (i) => type == "bar" ? p.x + slot * (i + 0.5) : p.x + (n < 2 ? p.w / 2 : p.w * i / (n - 1));
            /* Grid and y labels */
            const small = { fontSize: 11 };
            UI.setFont(ctx, small);
            for (const v of axis.ticks) {
                const y = Math.round(yOf(v)) + 0.5;
                if (y < p.y - 1 || y > p.y + p.h + 1) continue;
                ctx.fillStyle = v === 0 ? UI.alpha(t.foreground, 0.2) : t.border;
                ctx.fillRect(p.x, y - 0.5, p.w, 1);
                const label = (this.prefix || "") + compact(v) + (this.suffix || "");
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(label, p.x - 8 - UI.measureText(label, small), y);
            }
            /* x labels, thinned out to fit */
            let widest = 0;
            for (let i = 0; i < n; i++) widest = Math.max(widest, UI.measureText(this.labelAt(i), small));
            const every = Math.max(1, Math.ceil((widest + 12) / (type == "bar" ? slot : (n < 2 ? p.w : p.w / (n - 1)))));
            for (let i = 0; i < n; i += every) {
                const l = this.labelAt(i);
                ctx.fillStyle = this._hover === i ? t.foreground : t.mutedForeground;
                ctx.fillText(l, xOf(i) - UI.measureText(l, small) / 2, p.y + p.h + 16);
            }
            if (this.showLegend()) this.paintLegend(ctx, p.x, 14);
            /* Series */
            const ns = this._to.series.length;
            if (type == "bar") {
                const gap = Math.min(10, slot * 0.2), bw = Math.max(2, Math.min(40, (slot - gap * 2) / ns));
                if (this._hover >= 0) {
                    ctx.fillStyle = UI.alpha(t.foreground, 0.05);
                    ctx.fillRect(p.x + slot * this._hover, p.y, slot, p.h, 6);
                }
                this._to.series.forEach((s, si) => {
                    ctx.fillStyle = s.color;
                    d.series[si].values.forEach((v, i) => {
                        const x = xOf(i) - bw * ns / 2 + bw * si, y0 = yOf(0), y1 = yOf(v);
                        const top = Math.min(y0, y1), bh = Math.abs(y0 - y1);
                        if (bh > 0.5) ctx.fillRect(x + 1, top, bw - 2, bh, Math.min(4, bw / 2, bh));
                    });
                });
            } else {
                const base = yOf(Math.max(0, d.axis.min));
                this._to.series.forEach((s, si) => {
                    const pts = d.series[si].values.map((v, i) => [xOf(i), yOf(v)]);
                    if (pts.length < 2) return;
                    if (type == "area") {
                        ctx.beginPath();
                        this.trace(ctx, pts);
                        ctx.lineTo(pts[pts.length - 1][0], base);
                        ctx.lineTo(pts[0][0], base);
                        ctx.closePath();
                        ctx.fillStyle = this.gradient(ctx, s.color, p.y, base, ns > 1 ? 0.25 : 0.4);
                        ctx.fill();
                    }
                    ctx.beginPath();
                    this.trace(ctx, pts);
                    ctx.lineWidth = 2.5;
                    ctx.strokeStyle = s.color;
                    ctx.stroke();
                });
                if (this._hover >= 0) {
                    const x = xOf(this._hover);
                    ctx.fillStyle = UI.alpha(t.foreground, 0.25);
                    ctx.fillRect(Math.round(x), p.y, 1, p.h);
                    this._to.series.forEach((s, si) => {
                        const y = yOf(d.series[si].values[this._hover]);
                        ctx.fillStyle = t.card;
                        ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill();
                        ctx.fillStyle = s.color;
                        ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
                    });
                }
            }
            if (this._hover >= 0) {
                console.log('TT ' + this.type + ' ' + this._hover + ' w=' + w + ' h=' + h + ' dim=' + JSON.stringify(this.getDimensions()));
                const x = xOf(this._hover);
                this.paintTooltip(ctx, w, h, x, p.y + 8, this.labelAt(this._hover),
                    this._to.series.map((s) => [s.color, s.name, s.values[this._hover]]));
            }
        }
        paintTooltip(ctx, w, h, ax, ay, title, rows) {
            const t = UI.theme;
            const tf = { fontSize: 12, fontFamily: t.fontFamilyStrong }, rf = { fontSize: 12 };
            let tw = title ? UI.measureText(title, tf) : 0;
            const texts = rows.map(([c, name, v]) => [c, name, this.fmt(v)]);
            for (const [, name, v] of texts) tw = Math.max(tw, 16 + UI.measureText(name ? name + "  " : "", rf) + UI.measureText(v, tf));
            const bw = Math.ceil(tw) + 24, bh = (title ? 24 : 12) + rows.length * 20 + 4;
            let x = ax + 14, y = ay;
            if (x + bw > w - 4) x = ax - 14 - bw;
            x = Math.max(4, x);
            y = Math.max(4, Math.min(y, h - bh - 4));
            ctx.shadowColor = t.shadow; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
            ctx.fillStyle = t.popover;
            ctx.fillRect(x, y, bw, bh, 8);
            ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1; ctx.strokeStyle = t.border;
            ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 8);
            let ty = y + 12;
            ctx.textBaseline = "middle";
            if (title) {
                UI.setFont(ctx, tf); ctx.fillStyle = t.popoverForeground;
                ctx.fillText(title, x + 12, ty + 0.5);
                ty += 22;
            }
            for (const [c, name, v] of texts) {
                ctx.fillStyle = c;
                ctx.beginPath(); ctx.arc(x + 16, ty, 4, 0, Math.PI * 2); ctx.fill();
                UI.setFont(ctx, rf); ctx.fillStyle = t.mutedForeground;
                ctx.fillText(name, x + 28, ty + 0.5);
                UI.setFont(ctx, tf); ctx.fillStyle = t.popoverForeground;
                ctx.fillText(v, x + bw - 12 - UI.measureText(v, tf), ty + 0.5);
                ty += 20;
            }
        }
        paintSparkline(ctx, w, h, d) {
            const s = this._to.series[0];
            if (!s) return;
            const vals = d.series[0].values, n = vals.length;
            if (n < 2) return;
            let min = Math.min(...vals), max = Math.max(...vals);
            if (max === min) { max += 1; min -= 1; }
            const pad = 3, px = 3;
            const pts = vals.map((v, i) => [px + (w - px * 2) * i / (n - 1), pad + (h - pad * 2) * (1 - (v - min) / (max - min))]);
            ctx.beginPath();
            this.trace(ctx, pts);
            ctx.lineTo(pts[n - 1][0], h); ctx.lineTo(pts[0][0], h);
            ctx.closePath();
            ctx.fillStyle = this.gradient(ctx, s.color, 0, h, 0.3);
            ctx.fill();
            ctx.beginPath();
            this.trace(ctx, pts);
            ctx.lineWidth = 2; ctx.strokeStyle = s.color;
            ctx.stroke();
            ctx.fillStyle = s.color;
            ctx.beginPath(); ctx.arc(pts[n - 1][0], pts[n - 1][1], 2.5, 0, Math.PI * 2); ctx.fill();
        }
        paintDonut(ctx, w, h, d) {
            const t = UI.theme, g = this.donutGeometry(w, h), series = this._to.series;
            const p = this._entry ? this.progress() : 1;
            const vals = d.series.map((s) => s.values[0]);
            const total = vals.reduce((u, v) => u + v, 0) || 1;
            let a = -Math.PI / 2;
            const gap = vals.length > 1 ? 0.025 : 0;
            ctx.lineCap = "butt";
            vals.forEach((v, i) => {
                const sweep = v / total * Math.PI * 2 * p;
                const hot = this._hover === i;
                ctx.beginPath();
                ctx.arc(g.cx, g.cy, g.R - g.thick / 2, a + gap / 2, a + Math.max(gap / 2 + 0.001, sweep - gap / 2));
                ctx.lineWidth = g.thick + (hot ? 6 : 0);
                ctx.strokeStyle = series[i].color;
                ctx.globalAlpha = this._hover >= 0 && !hot ? 0.45 : 1;
                ctx.stroke();
                ctx.globalAlpha = 1;
                a += sweep;
            });
            /* The centre: the total, or the segment under the mouse */
            const hot = this._hover;
            const big = hot >= 0 ? this.fmt(series[hot].values[0]) : this.fmt(total);
            const cap = hot >= 0 ? series[hot].name : "Total";
            const bf = { fontSize: 22, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, bf);
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ctx.fillText(big, g.cx - UI.measureText(big, bf) / 2, g.cy - 8);
            UI.setFont(ctx, { fontSize: 12 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(cap, g.cx - UI.measureText(cap, { fontSize: 12 }) / 2, g.cy + 14);
            /* Legend, to the right: name, share */
            if (g.legendW) {
                const x = w - g.legendW, rowH = 26;
                let y = h / 2 - series.length * rowH / 2 + rowH / 2;
                series.forEach((s, i) => {
                    ctx.fillStyle = s.color;
                    ctx.fillRect(x, y - 5, 10, 10, 3);
                    UI.setFont(ctx, { fontSize: 12 });
                    ctx.fillStyle = this._hover === i ? t.foreground : t.mutedForeground;
                    ctx.fillText(s.name, x + 18, y + 0.5);
                    const share = Math.round(s.values[0] / (this._to.series.reduce((u, q) => u + q.values[0], 0) || 1) * 100) + "%";
                    ctx.fillText(share, x + g.legendW - UI.measureText(share, { fontSize: 12 }), y + 0.5);
                    y += rowH;
                });
            }
        }
        /* }}} */
    }
    UI.define("chart", Chart);
}
