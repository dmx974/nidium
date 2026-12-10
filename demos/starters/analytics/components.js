/*
 * Meridian components, all painted by hand:
 *   <ui-an-chart>      a revenue chart drawn with Path2D (area, line, grid), with a crosshair and a tooltip
 *   <ui-an-landscape>  the 3D hero: one bar per country on a WebGL canvas, rotates to the hovered row
 *   <ui-an-tip>        the label that follows a bar of the landscape
 * Nothing here runs while nothing moves: they paint on demand, and the landscape renders on requestAnimationFrame
 * only while it is easing to a new state.
 */
const { money, compact } = require("./data.js");

const lerp = (a, b, t) => a + (b - a) * t;
const niceMax = (v) => {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, v))));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
};
const hexRgb = (hex) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex) || [0, "80", "80", "80"];
    return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
};
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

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

    /* ------------------------------------------------------------------ the tip of the landscape */
    class AnTip extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.width = 170;
            this.style.height = 46;
            this.style.left = -999;
            this.style.top = 0;
            this.pointerEvents = false;
            this.title = "";
            this.sub = "";
        }
        show(title, sub, x, y, boxW, boxH) {
            this.title = title; this.sub = sub;
            this.style.left = Math.round(Math.min(boxW - 176, Math.max(6, x - 85)));
            this.style.top = Math.round(Math.min(boxH - 52, Math.max(6, y - 64)));
            this.requestPaint();
        }
        hide() {
            if (this.style.left != -999) { this.style.left = -999; this.requestPaint(); }
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = UI.alpha(t.popover, 0.94);
            ctx.fillRect(0, 0, w, h, 10);
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 10);
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
            ctx.textBaseline = "middle";
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title, 12, 16);
            UI.setFont(ctx, { fontSize: 11 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(this.sub, 12, 33);
        }
    }
    UI.define("an-tip", AnTip);

    /* ------------------------------------------------------------------ the 3D landscape */
    const VS = `attribute vec3 a_pos; attribute vec4 a_col; uniform mat4 u_vp; varying vec4 v_col;
        void main() { gl_Position = u_vp * vec4(a_pos, 1.0); v_col = a_col; }`;
    const FS = `precision mediump float; varying vec4 v_col;
        void main() { gl_FragColor = vec4(v_col.rgb * v_col.a, v_col.a); }`;

    const mul = (a, b) => {
        const o = new Float32Array(16);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
            let s = 0;
            for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
            o[c * 4 + r] = s;
        }
        return o;
    };
    const perspective = (fovy, asp, n, f) => {
        const t = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
        o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
        return o;
    };
    const lookAt = (e, c) => {
        let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz);
        zx /= l; zy /= l; zz /= l;
        let xx = zz, xy = 0, xz = -zx; l = Math.hypot(xx, xz); xx /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, o = new Float32Array(16);
        o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
        o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
        o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
        o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
        o[15] = 1;
        return o;
    };
    const project = (m, p, w, h) => {
        const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
        const cw = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
        return [(x / cw * 0.5 + 0.5) * w, (1 - (y / cw * 0.5 + 0.5)) * h];
    };

    const COLS = 6, STEP = 1.25, MAX_H = 3.6;
    const cell = (i) => [(i % COLS - (COLS - 1) / 2) * STEP, (Math.floor(i / COLS) - 1.5) * STEP];

    class AnLandscape extends UI.Component {
        static get props() {
            return {
                rows: { type: Array, default: [] },
                highlight: { type: Number, default: -1 },
                orbit: { type: Boolean, default: false },
                canvasHeight: { type: Number, default: 340, layout: true }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._yaw = 0.55; this._yawT = 0.55;
            this._heights = new Float32Array(24);
            this._targets = new Float32Array(24);
            this._lift = new Float32Array(24);
            this._raf = false;
            this._picked = -1;
            this._drag = null;
            this._buf = new Float32Array(24 * 30 * 7 + 200 * 7 + 7 * 6);
        }

        measure() { this.style.height = this.canvasHeight; }

        onload() {
            super.onload();
            const c = this._canvas = new Canvas(10, 10);
            c.position = "relative";
            c.left = 0; c.top = 0;
            this.add(c);
            const gl = this._gl = c.getContext("webgl", { antialias: true });
            const sh = (type, src) => {
                const s = gl.createShader(type);
                gl.shaderSource(s, src); gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.log("shader: " + gl.getShaderInfoLog(s));
                return s;
            };
            const p = this._prog = gl.createProgram();
            gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
            gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
            gl.linkProgram(p);
            gl.useProgram(p);
            this._loc = { pos: gl.getAttribLocation(p, "a_pos"), col: gl.getAttribLocation(p, "a_col"), vp: gl.getUniformLocation(p, "u_vp") };
            this._vbo = gl.createBuffer();
            gl.enable(gl.DEPTH_TEST);

            this._tip = new UI.AnTip({});
            this.add(this._tip);

            c.on("mousemove", (e) => this.onMove(e));
            c.on("mouseleave", () => { this.pick(-1); });
            c.on("mousedown", (e) => { this._drag = { x: e.layerX, yaw: this._yawT }; });
            c.on("mouseup", () => { this._drag = null; });
            window.on("resize", () => this.schedule());
            [0, 120, 500].forEach((ms) => setTimeout(() => this.schedule(), ms));
            this.syncRows();
        }

        propChanged(name, value) {
            if (!this._gl) return;
            if (name == "rows") this.syncRows();
            else if (name == "highlight") this.onHighlight();
            else if (name == "orbit") this.schedule();
        }

        syncRows() {
            const max = Math.max.apply(null, this.rows.map((r) => r.revenue)) || 1;
            this.rows.forEach((r, i) => { this._targets[i] = r.revenue / max * MAX_H; });
            this.schedule();
        }

        /* A row hovered in the table: turn to face its bar, unless the mouse is on the landscape itself */
        onHighlight() {
            const i = this.highlight;
            if (i >= 0 && i !== this._picked) {
                const [x, z] = cell(i);
                if (Math.hypot(x, z) > 0.3) this._yawT = Math.atan2(x, z) * 0.85 + this._yawT * 0.15;
            }
            this.schedule();
        }

        onMove(e) {
            if (this._drag) {
                this._yawT = this._drag.yaw - (e.layerX - this._drag.x) * 0.012;
                this.schedule();
                return;
            }
            this.pick(this.nearest(e.layerX, e.layerY));
        }

        nearest(mx, my) {
            if (!this._vp) return -1;
            const w = this._canvas.width, h = this._canvas.height;
            let best = -1, bd = 34 * 34;
            this.rows.forEach((r, i) => {
                const [x, z] = cell(i), top = this._heights[i];
                for (const y of [top, top / 2]) {
                    const s = project(this._vp, [x, y, z], w, h);
                    const d = (s[0] - mx) * (s[0] - mx) + (s[1] - my) * (s[1] - my);
                    if (d < bd) { bd = d; best = i; }
                }
            });
            return best;
        }

        pick(i) {
            if (i === this._picked) return;
            this._picked = i;
            this.emit("hover", { index: i });
            this.schedule();
        }

        schedule() {
            if (this._raf || !this._gl) return;
            this._raf = true;
            requestAnimationFrame(() => this.tick());
        }

        tick() {
            this._raf = false;
            const c = this._canvas, d = this.getDimensions();
            if (d && d.width > 20 && (c.width !== Math.round(d.width) || c.height !== Math.round(d.height))) {
                c.width = Math.round(d.width);
                c.height = Math.round(d.height);
            }
            let moving = false;
            for (let i = 0; i < 24; i++) {
                const diff = this._targets[i] - this._heights[i];
                if (Math.abs(diff) > 0.004) { this._heights[i] += diff * 0.16; moving = true; } else this._heights[i] = this._targets[i];
                const want = i === this._picked || i === this.highlight ? 1 : 0;
                const ld = want - this._lift[i];
                if (Math.abs(ld) > 0.01) { this._lift[i] += ld * 0.25; moving = true; } else this._lift[i] = want;
            }
            if (this.orbit && !this._drag) { this._yawT += 0.006; this._yaw = this._yawT; moving = true; }
            else {
                const dy = this._yawT - this._yaw;
                if (Math.abs(dy) > 0.002) { this._yaw += dy * 0.12; moving = true; } else this._yaw = this._yawT;
            }
            this.render();
            if (moving) this.schedule();
        }

        render() {
            const gl = this._gl, c = this._canvas, w = c.width, h = c.height;
            if (!(w > 20 && h > 20)) return;
            const t = UI.theme;
            gl.viewport(0, 0, w, h);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            const dist = 12.4, pitch = 0.55, cy = 1.0;
            const eye = [Math.sin(this._yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist + cy, Math.cos(this._yaw) * Math.cos(pitch) * dist];
            const vp = this._vp = mul(perspective(0.62, w / h, 0.5, 60), lookAt(eye, [0, cy - 0.3, 0]));

            const b = this._buf;
            let n = 0;
            const V = (x, y, z, col, a) => { b[n++] = x; b[n++] = y; b[n++] = z; b[n++] = col[0]; b[n++] = col[1]; b[n++] = col[2]; b[n++] = a; };
            const quad = (p, q, r, s, col, a) => { V(...p, col, a); V(...q, col, a); V(...r, col, a); V(...p, col, a); V(...r, col, a); V(...s, col, a); };

            const up = hexRgb(t.primary), hi = hexRgb(t.info), down = hexRgb(t.destructive), white = [1, 1, 1];
            const half = 0.4;
            const draw = (mode) => {
                gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
                gl.bufferData(gl.ARRAY_BUFFER, b.subarray(0, n), gl.DYNAMIC_DRAW);
                gl.enableVertexAttribArray(this._loc.pos);
                gl.vertexAttribPointer(this._loc.pos, 3, gl.FLOAT, false, 28, 0);
                gl.enableVertexAttribArray(this._loc.col);
                gl.vertexAttribPointer(this._loc.col, 4, gl.FLOAT, false, 28, 12);
                gl.uniformMatrix4fv(this._loc.vp, false, vp);
                gl.drawArrays(mode, 0, n / 7);
                n = 0;
            };

            /* The floor: a plate and a grid, drawn first */
            const fx = (COLS / 2) * STEP + 0.2, fz = 2 * STEP + 0.2;
            const plate = hexRgb(t.card);
            quad([-fx, 0, -fz], [fx, 0, -fz], [fx, 0, fz], [-fx, 0, fz], mixRgb(plate, white, 0.05), 0.9);
            draw(gl.TRIANGLES);
            const gridc = mixRgb(plate, white, 0.35);
            for (let i = 0; i <= COLS; i++) { const x = (i - COLS / 2) * STEP; V(x, 0.002, -fz + 0.2, gridc, 0.5); V(x, 0.002, fz - 0.2, gridc, 0.5); }
            for (let j = 0; j <= 4; j++) { const z = (j - 2) * STEP; V(-fx + 0.2, 0.002, z, gridc, 0.5); V(fx - 0.2, 0.002, z, gridc, 0.5); }
            draw(gl.LINES);

            /* The bars: five faces each, lit by a fixed light (baked in the vertex colors) */
            this.rows.forEach((r, i) => {
                const [x, z] = cell(i), lift = this._lift[i], hgt = this._heights[i] + lift * 0.18 + 0.04;
                let base = r.growth >= 0 ? mixRgb(up, hi, Math.min(1, this._heights[i] / MAX_H)) : down;
                if (r.growth < 0) base = mixRgb(down, up, 0.3);
                base = mixRgb(base, white, lift * 0.45);
                const k = (f) => [base[0] * f, base[1] * f, base[2] * f];
                const hw = half + lift * 0.05;
                const A = [x - hw, 0, z - hw], B = [x + hw, 0, z - hw], C = [x + hw, 0, z + hw], D = [x - hw, 0, z + hw];
                const A2 = [A[0], hgt, A[2]], B2 = [B[0], hgt, B[2]], C2 = [C[0], hgt, C[2]], D2 = [D[0], hgt, D[2]];
                quad(A2, B2, C2, D2, k(1.0), 1);
                quad(D, C, C2, D2, k(0.78), 1);
                quad(C, B, B2, C2, k(0.58), 1);
                quad(B, A, A2, B2, k(0.5), 1);
                quad(A, D, D2, A2, k(0.66), 1);
            });
            draw(gl.TRIANGLES);

            /* A ring on the floor under the hovered bar */
            const sel = this._picked >= 0 ? this._picked : this.highlight;
            if (sel >= 0 && this.rows[sel]) {
                const [x, z] = cell(sel), r = 0.62, col = [1, 1, 1];
                for (let s = 0; s < 40; s++) {
                    const a0 = s / 40 * Math.PI * 2, a1 = (s + 1) / 40 * Math.PI * 2;
                    V(x + Math.cos(a0) * r, 0.01, z + Math.sin(a0) * r, col, 0.85);
                    V(x + Math.cos(a1) * r, 0.01, z + Math.sin(a1) * r, col, 0.85);
                }
                draw(gl.LINES);
                const s = project(vp, [x, this._heights[sel] + 0.2, z], w, h), row = this.rows[sel];
                this._tip.show(row.country, money(row.revenue) + "  " + (row.growth >= 0 ? "+" : "") + row.growth + "%", s[0], s[1], w, h);
            } else if (this._tip) {
                this._tip.hide();
            }
        }
    }
    UI.define("an-landscape", AnLandscape);
}
