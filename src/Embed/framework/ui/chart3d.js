/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-chart3d type="bars" data="[[3, 5, 2], [4, 1, 6]]" labels='{"x": ["A", "B", "C"], "z": ["2025", "2026"]}'>

    A 3D chart on a WebGL 2 canvas (4x MSAA), with the colors of the theme.

    type        : "bars" (default), "surface" or "scatter"
    data        : bars and surface: a grid [[...], [...]] (rows go back, columns go right), or one row of numbers.
                  scatter: [{ x, y, z, size?, color?, label? }]
    labels      : { x: [...], z: [...] } names of the columns and of the rows (the ticks of the axes of a scatter are numbers)
    names       : the title of the tooltip of each cell, row after row (default: "row / column")
    colorScale  : [from, to] colors of the low and of the high values (default: the primary and info colors)
    prefix, suffix : around the values of the tooltips and the axis ("$", "%")
    pointSize   : the size of the points of a scatter (default 1)
    duration    : the transition between two data, in ms (default 600, 0: none)
    autoRotate  : the camera turns by itself
    wheelZoom   : the wheel zooms (off: it scrolls the page)
    yaw, pitch, zoom, canvasHeight : the camera and the height of the component (see UI.Surface3D)

    Drag to orbit (it keeps its inertia), the wheel zooms. The element under the mouse is picked with a ray, lifted, and
    described in a tooltip. Setting `data` again moves the bars, the surface or the points to the new values (the axes
    follow), and nothing renders once it stopped.

    Events : hover { index, row, col, value, point } (index -1 when the mouse leaves), select { ... } (a click)
    Methods : setData(data, { animate }), highlight(index) (from outside: a row of a table), resetView()
*/
(function() {
    const G = UI.GL3D;
    const ease = UI.ease.inOut;
    const SPAN = 8, HEIGHT = 3.4;

    const niceStep = (raw) => {
        const pow = Math.pow(10, Math.floor(Math.log10(raw)));
        const f = raw / pow;
        return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
    };

    /* The axis of [min, max] with round ends and its ticks */
    function niceAxis(min, max, zero) {
        if (!isFinite(min) || !isFinite(max)) {
            min = 0; max = 1;
        }
        if (zero) {
            min = Math.min(0, min);
            max = Math.max(0, max);
        }
        if (max - min < 1e-9) {
            max = min + 1;
        }
        const step = niceStep((max - min) / 4);
        const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step;
        const ticks = [];
        for (let v = lo; v <= hi + step / 2; v += step) {
            ticks.push(Math.round(v / step) * step);
        }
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
        const [i, f] = String(Math.round(v * 100) / 100).split(".");
        return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
    }

    const lerp = (a, b, t) => a + (b - a) * t;

    class Chart3D extends UI.Surface3D {
        static get props() {
            return {
                type: { type: String, default: "bars" },
                data: { type: Array, default: [] },
                labels: { type: Object, default: {} },
                names: { type: Array, default: [] },
                colorScale: { type: Array, default: [] },
                prefix: { type: String, default: "" },
                suffix: { type: String, default: "" },
                pointSize: { type: Number, default: 1 },
                duration: { type: Number, default: 600 }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._kind = "grid";
            this._dims = { R: 0, C: 0 };
            this._final = null;
            this._from = this._to = this._cur = new Float32Array(0);
            this._hl = new Float32Array(0);
            this._ext = -1;
            this._anim = null;
            this._ax = null;
            this._geom = null;
        }

        propChanged(name, value, old, initial) {
            super.propChanged(name, value, old, initial);
            if (name == "data") {
                this.setData(value, { animate: !initial });
            } else if (name == "type") {
                if (!initial) {
                    this.setData(this.data, { animate: false });
                }
            } else if (name == "labels" || name == "colorScale" || name == "prefix" || name == "suffix" || name == "pointSize") {
                this.schedule();
            }
        }

        cameraTarget() { return [0, HEIGHT * 0.32, 0]; }
        cameraDistance() { return 13.5; }

        /* {{{ The data */

        buildModel(data) {
            const kind = this.type == "scatter" ? "points" : "grid";
            if (kind == "points") {
                const pts = (data || []).filter((p) => p && typeof p == "object");
                const n = pts.length;
                const val = new Float32Array(n * 4);
                pts.forEach((p, i) => {
                    val[i * 4] = +p.x || 0; val[i * 4 + 1] = +p.y || 0; val[i * 4 + 2] = +p.z || 0;
                    val[i * 4 + 3] = p.size > 0 ? +p.size : 1;
                });
                const range = (k) => {
                    let lo = Infinity, hi = -Infinity;
                    for (let i = 0; i < n; i++) {
                        lo = Math.min(lo, val[i * 4 + k]);
                        hi = Math.max(hi, val[i * 4 + k]);
                    }
                    return niceAxis(lo, hi, false);
                };
                return { kind, n, val, points: pts, ax: { x: range(0), y: range(1), z: range(2) } };
            }
            let rows = Array.isArray(data) ? data : [];
            if (rows.length && !Array.isArray(rows[0])) {
                rows = [rows];
            }
            const R = rows.length, C = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
            const val = new Float32Array(R * C);
            let lo = Infinity, hi = -Infinity;
            for (let r = 0; r < R; r++) {
                for (let c = 0; c < C; c++) {
                    const v = +(rows[r] && rows[r][c]) || 0;
                    val[r * C + c] = v;
                    lo = Math.min(lo, v);
                    hi = Math.max(hi, v);
                }
            }
            return { kind, R, C, val, ax: { y: niceAxis(lo, hi, this.type != "surface") } };
        }

        /* The grid R0 x C0 given as R x C (what isn't there is |fill|) */
        static pad(src, R0, C0, R, C, fill) {
            if (R0 == R && C0 == C) {
                return Float32Array.from(src);
            }
            const out = new Float32Array(R * C).fill(fill);
            for (let r = 0; r < Math.min(R0, R); r++) {
                for (let c = 0; c < Math.min(C0, C); c++) {
                    out[r * C + c] = src[r * C0 + c];
                }
            }
            return out;
        }

        setData(data, opts = {}) {
            const m = this.buildModel(data);
            const prev = this._final;
            const animate = opts.animate !== false && this.duration > 0;
            const same = prev && prev.kind == m.kind;

            let from, to;
            if (m.kind == "grid") {
                const base = this.type == "surface" ? m.ax.y.min : 0;
                if (same && this._cur.length) {
                    const R = Math.max(this._dims.R, m.R), C = Math.max(this._dims.C, m.C);
                    from = Chart3D.pad(this._cur, this._dims.R, this._dims.C, R, C, base);
                    to = Chart3D.pad(m.val, m.R, m.C, R, C, base);
                    this._dims = { R, C };
                } else {
                    to = Float32Array.from(m.val);
                    from = new Float32Array(to.length).fill(base);
                    this._dims = { R: m.R, C: m.C };
                }
                this._axFrom = same && this._ax ? { y: Object.assign({}, this._ax.y) } : { y: { min: m.ax.y.min, max: m.ax.y.max } };
                if (!same || !this._cur.length) {
                    this._axFrom = { y: { min: m.ax.y.min, max: m.ax.y.min + (m.ax.y.max - m.ax.y.min) } };
                }
            } else {
                const n = Math.max(this._kind == "points" && same ? this._cur.length / 4 : 0, m.n);
                to = new Float32Array(n * 4);
                from = new Float32Array(n * 4);
                const old = same ? this._cur : new Float32Array(0), oldN = old.length / 4;
                for (let i = 0; i < n; i++) {
                    for (let k = 0; k < 4; k++) {
                        const nv = i < m.n ? m.val[i * 4 + k] : (i < oldN ? old[i * 4 + k] : 0);
                        to[i * 4 + k] = nv;
                        from[i * 4 + k] = i < oldN ? old[i * 4 + k] : nv;
                    }
                    if (i >= m.n) to[i * 4 + 3] = 0;
                    if (i >= oldN) from[i * 4 + 3] = 0;
                }
                this._dims = { R: 0, C: 0 };
                this._axFrom = same && this._ax ? { x: Object.assign({}, this._ax.x), y: Object.assign({}, this._ax.y), z: Object.assign({}, this._ax.z) } :
                    { x: Object.assign({}, m.ax.x), y: Object.assign({}, m.ax.y), z: Object.assign({}, m.ax.z) };
            }
            this._kind = m.kind;
            this._final = m;
            this._axTo = m.ax;
            this._from = from;
            this._to = to;
            this._cur = Float32Array.from(animate ? from : to);
            this._ax = animate ? this._axFrom : m.ax;
            this._anim = animate ? { t0: null, dur: this.duration } : null;
            this._pending = !animate;
            if (this._hl.length != (m.kind == "grid" ? this._dims.R * this._dims.C : to.length / 4)) {
                this._hl = new Float32Array(m.kind == "grid" ? this._dims.R * this._dims.C : to.length / 4);
            }
            if (this._hit) {
                this.setHit(null, 0, 0);
            }
            this.schedule();
        }

        /* Lifts an element from outside (the row of a table under the mouse) : -1 for none */
        highlight(index) {
            this._ext = index;
            this.schedule();
        }

        hoverChanged(hit) {
            this.schedule();
        }

        /* }}} */
        /* {{{ Animation */

        step(dt) {
            let moving = false;
            const a = this._anim;
            if (a) {
                const t = performance.now();
                if (a.t0 === null) {
                    a.t0 = t;
                }
                const p = Math.min(1, (t - a.t0) / a.dur), e = ease(p);
                const f = this._from, to = this._to, cur = this._cur;
                for (let i = 0; i < cur.length; i++) {
                    cur[i] = lerp(f[i], to[i], e);
                }
                const ax = {}, af = this._axFrom, at = this._axTo;
                for (const k in at) {
                    ax[k] = { min: lerp(af[k].min, at[k].min, e), max: lerp(af[k].max, at[k].max, e), ticks: at[k].ticks };
                }
                this._ax = ax;
                if (p >= 1) {
                    this._anim = null;
                    this.settle();
                } else {
                    moving = true;
                }
            }
            const want = this._hit ? this._hit.index : this._ext;
            const hl = this._hl, k = 1 - Math.exp(-dt * 16);
            for (let i = 0; i < hl.length; i++) {
                const target = i === want ? 1 : 0, d = target - hl[i];
                if (Math.abs(d) > 0.01) {
                    hl[i] += d * k;
                    moving = true;
                } else {
                    hl[i] = target;
                }
            }
            return moving;
        }

        /* The transition ended: the padding (rows and columns that left, points removed) goes away */
        settle() {
            const m = this._final;
            this._ax = m.ax;
            if (m.kind == "grid") {
                if (this._dims.R != m.R || this._dims.C != m.C) {
                    this._cur = Chart3D.pad(this._cur, this._dims.R, this._dims.C, m.R, m.C, 0);
                    this._to = this._from = Float32Array.from(this._cur);
                    this._dims = { R: m.R, C: m.C };
                    this._hl = new Float32Array(m.R * m.C);
                }
            } else if (this._cur.length / 4 != m.n) {
                this._cur = this._cur.slice(0, m.n * 4);
                this._to = this._from = Float32Array.from(this._cur);
                this._hl = new Float32Array(m.n);
            }
            this._pending = true;
        }

        /* True once the transition ended: the displayed values are the ones of the data */
        get settled() {
            return !this._anim;
        }

        /* }}} */
        /* {{{ Geometry (positions of what is drawn, shared by draw() and pick()) */

        colors() {
            const t = UI.theme, s = this.colorScale || [];
            return { lo: G.rgb(s[0] || t.primary), hi: G.rgb(s[1] || t.info) };
        }

        /* The y (world) of a value, the x and z of a cell or of a point */
        layout() {
            const ax = this._ax || this._axTo || { y: { min: 0, max: 1, ticks: [] } };
            const hy = (v) => (v - ax.y.min) / (ax.y.max - ax.y.min) * HEIGHT;
            const L = { ax, hy };
            if (this._kind == "grid") {
                const { R, C } = this._dims;
                const surface = this.type == "surface";
                const step = SPAN / Math.max(1, surface ? Math.max(R, C) - 1 : Math.max(R, C));
                L.step = step;
                L.R = R; L.C = C;
                L.cx = (c) => (c - (C - 1) / 2) * step;
                L.cz = (r) => (r - (R - 1) / 2) * step;
                L.fx = (surface ? (C - 1) : C) * step / 2 + 0.35;
                L.fz = (surface ? (R - 1) : R) * step / 2 + 0.35;
                L.base = Math.max(0, Math.min(HEIGHT, hy(0)));
            } else {
                L.fx = L.fz = SPAN / 2 + 0.4;
                const mapx = (v) => (v - ax.x.min) / (ax.x.max - ax.x.min) * SPAN - SPAN / 2;
                L.px = mapx;
                L.pz = (v) => (v - ax.z.min) / (ax.z.max - ax.z.min) * SPAN - SPAN / 2;
            }
            return L;
        }

        value(index) {
            const m = this._final;
            return m && m.kind == "grid" ? m.val[index] : undefined;
        }

        cellOf(i) {
            const m = this._final, C = this._dims.C;
            return { row: Math.floor(i / C), col: i % C };
        }

        label(list, i, fallback) {
            return list && list[i] !== undefined ? String(list[i]) : fallback;
        }

        /* }}} */
        /* {{{ Drawing */

        draw(gl, w, h, cam) {
            if (!this._final) {
                return;
            }
            const t = UI.theme, L = this.layout(), b = this._batch;
            const white = [1, 1, 1];
            const border = G.rgb(t.border), muted = G.rgb(t.mutedForeground), card = G.rgb(t.card);
            const sx = cam.eye[0] >= 0 ? 1 : -1, sz = cam.eye[2] >= 0 ? 1 : -1;
            const ov = this.overlay, labels = ov.labels;
            const fmt = (v) => this.prefix + compact(v) + this.suffix;

            /* The floor and the two walls behind */
            const { fx, fz } = L;
            b.quad([-fx, 0, -fz], [-fx, 0, fz], [fx, 0, fz], [fx, 0, -fz], [0, 1, 0], G.mixRgb(card, white, 0.06), 0.92);
            const wallA = -sx * fx, wallB = -sz * fz;
            const wc = G.mixRgb(card, white, 0.12);
            b.quad([wallA, 0, -fz], [wallA, HEIGHT, -fz], [wallA, HEIGHT, fz], [wallA, 0, fz], [sx, 0, 0], wc, 0.16);
            b.quad([-fx, 0, wallB], [fx, 0, wallB], [fx, HEIGHT, wallB], [-fx, HEIGHT, wallB], [0, 0, sz], wc, 0.16);
            this.flush(b, gl.TRIANGLES, cam);

            /* The labels of the y axis go on the vertical edge that is leftmost on the screen: nothing hides them */
            let edge = [wallA, wallB], best = Infinity;
            for (const cx of [-fx, fx]) {
                for (const cz of [-fz, fz]) {
                    const q = G.project(cam.vp, [cx, 0, cz], w, h);
                    if (q && q[0] < best) {
                        best = q[0];
                        edge = [cx, cz];
                    }
                }
            }
            const line = (p, q, a) => b.line(p, q, muted, a);
            for (const tick of L.ax.y.ticks || []) {
                const y = L.hy(tick);
                if (y < -0.01 || y > HEIGHT + 0.01) {
                    continue;
                }
                line([wallA, y, -fz], [wallA, y, fz], 0.22);
                line([-fx, y, wallB], [fx, y, wallB], 0.22);
                const p = G.project(cam.vp, [edge[0], y, edge[1]], w, h);
                if (p) {
                    labels.push({ text: fmt(tick), x: p[0] - 8, y: p[1], align: "right" });
                }
            }
            const grid = (n, pos, a0, a1, axisX) => {
                for (let i = 0; i <= n; i++) {
                    const v = pos(i);
                    axisX ? b.line([v, 0.003, a0], [v, 0.003, a1], border, 0.9) : b.line([a0, 0.003, v], [a1, 0.003, v], border, 0.9);
                }
            };
            if (this._kind == "grid") {
                const { R, C, step } = L;
                const surface = this.type == "surface";
                if (!surface) {
                    grid(C, (i) => (i - C / 2) * step, -fz + 0.35, fz - 0.35, true);
                    grid(R, (i) => (i - R / 2) * step, -fx + 0.35, fx - 0.35, false);
                }
            } else {
                grid(4, (i) => (i - 2) * SPAN / 4, -fz + 0.4, fz - 0.4, true);
                grid(4, (i) => (i - 2) * SPAN / 4, -fx + 0.4, fx - 0.4, false);
            }
            this.flush(b, gl.LINES, cam);

            if (this._kind == "grid") {
                this.type == "surface" ? this.drawSurface(gl, w, h, cam, L) : this.drawBars(gl, w, h, cam, L);
                this.axisLabels(w, h, cam, L, sx, sz);
            } else {
                this.drawPoints(gl, w, h, cam, L);
                this.pointAxisLabels(w, h, cam, L, sx, sz);
            }
        }

        axisLabels(w, h, cam, L, sx, sz) {
            const lab = this.labels || {}, labels = this.overlay.labels;
            const stride = (n) => Math.max(1, Math.ceil(n / 9));
            for (let c = 0; c < L.C; c += stride(L.C)) {
                const p = G.project(cam.vp, [L.cx(c), 0, sz * (L.fz + 0.35)], w, h);
                if (p) labels.push({ text: this.label(lab.x, c, ""), x: p[0], y: p[1] + 8, align: "center" });
            }
            for (let r = 0; r < L.R; r += stride(L.R)) {
                const p = G.project(cam.vp, [sx * (L.fx + 0.35), 0, L.cz(r)], w, h);
                if (p) labels.push({ text: this.label(lab.z, r, ""), x: p[0] + (sx > 0 ? 6 : -6), y: p[1] + 6, align: sx > 0 ? "left" : "right" });
            }
        }

        pointAxisLabels(w, h, cam, L, sx, sz) {
            const labels = this.overlay.labels, ax = L.ax;
            for (const tick of ax.x.ticks || []) {
                const v = L.px(tick);
                if (Math.abs(v) > SPAN / 2 + 0.01) continue;
                const p = G.project(cam.vp, [v, 0, sz * (L.fz + 0.1)], w, h);
                if (p) labels.push({ text: compact(tick), x: p[0], y: p[1] + 8, align: "center" });
            }
            for (const tick of ax.z.ticks || []) {
                const v = L.pz(tick);
                if (Math.abs(v) > SPAN / 2 + 0.01) continue;
                const p = G.project(cam.vp, [sx * (L.fx + 0.1), 0, v], w, h);
                if (p) labels.push({ text: compact(tick), x: p[0] + (sx > 0 ? 6 : -6), y: p[1] + 6, align: sx > 0 ? "left" : "right" });
            }
        }

        /* The color of a value */
        tint(L, v, cs) {
            const k = Math.max(0, Math.min(1, (v - L.ax.y.min) / (L.ax.y.max - L.ax.y.min)));
            return G.mixRgb(cs.lo, cs.hi, k);
        }

        drawBars(gl, w, h, cam, L) {
            const b = this._batch, cs = this.colors(), cur = this._cur, hl = this._hl;
            const { R, C, step } = L, hw0 = step * 0.36;
            const ext = this._ext;
            for (let r = 0; r < R; r++) {
                for (let c = 0; c < C; c++) {
                    const i = r * C + c, v = cur[i], lift = hl[i];
                    const top = L.hy(v) + lift * 0.1, y0 = Math.min(L.base, top), y1 = Math.max(L.base, top);
                    if (y1 - y0 < 0.004) {
                        continue;
                    }
                    const x = L.cx(c), z = L.cz(r), hw = hw0 + lift * step * 0.04;
                    let col = this.tint(L, v, cs);
                    col = G.mixRgb(col, [1, 1, 1], lift * 0.32);
                    const A = [x - hw, y0, z - hw], B = [x + hw, y0, z - hw], Cc = [x + hw, y0, z + hw], D = [x - hw, y0, z + hw];
                    const A2 = [A[0], y1, A[2]], B2 = [B[0], y1, B[2]], C2 = [Cc[0], y1, Cc[2]], D2 = [D[0], y1, D[2]];
                    b.quad(A2, D2, C2, B2, [0, 1, 0], col);
                    b.quad(D, Cc, C2, D2, [0, 0, 1], col);
                    b.quad(Cc, B, B2, C2, [1, 0, 0], col);
                    b.quad(B, A, A2, B2, [0, 0, -1], col);
                    b.quad(A, D, D2, A2, [-1, 0, 0], col);
                }
            }
            this.flush(b, gl.TRIANGLES, cam);
            this._geom = { L, R, C, hw0 };
        }

        drawSurface(gl, w, h, cam, L) {
            const b = this._batch, cs = this.colors(), cur = this._cur;
            const { R, C, step } = L;
            if (R < 2 || C < 2) {
                return;
            }
            const pos = new Float32Array(R * C * 3), nrm = new Float32Array(R * C * 3);
            const y = (r, c) => L.hy(cur[Math.max(0, Math.min(R - 1, r)) * C + Math.max(0, Math.min(C - 1, c))]);
            for (let r = 0; r < R; r++) {
                for (let c = 0; c < C; c++) {
                    const i = (r * C + c) * 3;
                    pos[i] = L.cx(c); pos[i + 1] = y(r, c); pos[i + 2] = L.cz(r);
                    const dx = (y(r, c + 1) - y(r, c - 1)) / (2 * step), dz = (y(r + 1, c) - y(r - 1, c)) / (2 * step);
                    const l = Math.hypot(dx, 1, dz);
                    nrm[i] = -dx / l; nrm[i + 1] = 1 / l; nrm[i + 2] = -dz / l;
                }
            }
            const V = (r, c) => {
                const i = (r * C + c) * 3;
                b.v(pos[i], pos[i + 1], pos[i + 2], nrm[i], nrm[i + 1], nrm[i + 2], this.tint(L, cur[r * C + c], cs), 1);
            };
            for (let r = 0; r < R - 1; r++) {
                for (let c = 0; c < C - 1; c++) {
                    V(r, c); V(r + 1, c); V(r, c + 1);
                    V(r, c + 1); V(r + 1, c); V(r + 1, c + 1);
                }
            }
            this.flush(b, gl.TRIANGLES, cam);

            /* The mesh, slightly above the surface */
            const wire = G.rgb(UI.theme.foreground);
            const P = (r, c) => { const i = (r * C + c) * 3; return [pos[i], pos[i + 1] + 0.012, pos[i + 2]]; };
            for (let r = 0; r < R; r++) for (let c = 0; c < C - 1; c++) b.line(P(r, c), P(r, c + 1), wire, 0.16);
            for (let c = 0; c < C; c++) for (let r = 0; r < R - 1; r++) b.line(P(r, c), P(r + 1, c), wire, 0.16);
            this.flush(b, gl.LINES, cam);

            const sel = this._hit ? this._hit.index : this._ext;
            if (sel >= 0 && sel < R * C) {
                b.v(pos[sel * 3], pos[sel * 3 + 1] + 0.05, pos[sel * 3 + 2], 0.34, 0, 0, [1, 1, 1], 1);
                this.flush(b, gl.POINTS, cam);
            }
            this._geom = { L, R, C, pos };
        }

        drawPoints(gl, w, h, cam, L) {
            const b = this._batch, cs = this.colors(), cur = this._cur, hl = this._hl, m = this._final;
            const n = cur.length / 4, size = 0.17 * (this.pointSize || 1);
            const drop = G.rgb(UI.theme.mutedForeground);
            const centers = [];
            for (let i = 0; i < n; i++) {
                const x = L.px(cur[i * 4]), y = L.hy(cur[i * 4 + 1]), z = L.pz(cur[i * 4 + 2]), s = cur[i * 4 + 3];
                centers.push([x, y, z, s]);
                if (s < 0.02) continue;
                b.line([x, 0.003, z], [x, y, z], drop, 0.16 * Math.min(1, s));
            }
            this.flush(b, gl.LINES, cam);
            /* Far to near: the soft edges of the points blend in the right order */
            const order = centers.map((c, i) => i).sort((p, q) => {
                const a = centers[p], c = centers[q];
                return ((c[0] - cam.eye[0]) ** 2 + (c[1] - cam.eye[1]) ** 2 + (c[2] - cam.eye[2]) ** 2) -
                       ((a[0] - cam.eye[0]) ** 2 + (a[1] - cam.eye[1]) ** 2 + (a[2] - cam.eye[2]) ** 2);
            });
            for (const i of order) {
                const [x, y, z, s] = centers[i];
                if (s < 0.02) continue;
                const p = m.points && m.points[i], own = p && p.color ? G.rgb(p.color) : null;
                const col = G.mixRgb(own || this.tint(L, cur[i * 4 + 1], cs), [1, 1, 1], (hl[i] || 0) * 0.35);
                b.v(x, y, z, size * s * (1 + (hl[i] || 0) * 0.5), 0, 0, col, 1);
            }
            this.flush(b, gl.POINTS, cam);
            this._geom = { L, centers, size };
        }

        /* }}} */
        /* {{{ Picking */

        pick(ray) {
            const g = this._geom, m = this._final, cam = this._camState;
            if (!g || !m || !cam) {
                return null;
            }
            const L = g.L, fmt = (v) => this.prefix + grouped(v) + this.suffix, lab = this.labels || {};
            let best = Infinity, hit = null;
            if (this._kind == "grid" && this.type != "surface") {
                const cur = this._cur;
                for (let r = 0; r < L.R; r++) {
                    for (let c = 0; c < L.C; c++) {
                        const i = r * L.C + c, top = L.hy(cur[i]), y0 = Math.min(L.base, top), y1 = Math.max(L.base, top);
                        if (y1 - y0 < 0.004) continue;
                        const x = L.cx(c), z = L.cz(r), hw = g.hw0;
                        const t = G.rayBox(ray, [x - hw, y0, z - hw], [x + hw, y1, z + hw]);
                        if (t < best) {
                            best = t;
                            hit = { index: i, row: r, col: c, y: y1 };
                        }
                    }
                }
                if (hit && hit.row < m.R && hit.col < m.C) {
                    const v = m.val[hit.row * m.C + hit.col], p = G.project(cam.vp, [L.cx(hit.col), hit.y, L.cz(hit.row)], cam.w, cam.h);
                    const xl = this.label(lab.x, hit.col, "Column " + (hit.col + 1)), zl = this.label(lab.z, hit.row, "Row " + (hit.row + 1));
                    hit.value = v;
                    hit.title = this.names[hit.row * m.C + hit.col] || (m.R > 1 ? zl + " / " + xl : xl);
                    hit.sub = fmt(v);
                    if (p) { hit.sx = p[0]; hit.sy = p[1]; }
                    return hit;
                }
                return null;
            }
            if (this._kind == "grid") {
                const pos = g.pos, { R, C } = g;
                if (!pos) return null;
                const P = (r, c) => { const i = (r * C + c) * 3; return [pos[i], pos[i + 1], pos[i + 2]]; };
                for (let r = 0; r < R - 1; r++) {
                    for (let c = 0; c < C - 1; c++) {
                        const a = P(r, c), b = P(r + 1, c), d = P(r, c + 1), e = P(r + 1, c + 1);
                        let t = G.rayTriangle(ray, a, b, d), cell = null;
                        const t2 = G.rayTriangle(ray, d, b, e);
                        if (t2 < t) t = t2;
                        if (t < best) {
                            best = t;
                            const q = [ray.o[0] + ray.d[0] * t, 0, ray.o[2] + ray.d[2] * t];
                            const cc = Math.max(0, Math.min(C - 1, Math.round(q[0] / L.step + (C - 1) / 2)));
                            const rr = Math.max(0, Math.min(R - 1, Math.round(q[2] / L.step + (R - 1) / 2)));
                            hit = { index: rr * C + cc, row: rr, col: cc };
                        }
                    }
                }
                if (hit && hit.row < m.R && hit.col < m.C) {
                    const v = m.val[hit.row * m.C + hit.col], i = hit.index * 3;
                    const p = G.project(cam.vp, [pos[i], pos[i + 1], pos[i + 2]], cam.w, cam.h);
                    const xl = this.label(lab.x, hit.col, "Column " + (hit.col + 1)), zl = this.label(lab.z, hit.row, "Row " + (hit.row + 1));
                    hit.value = v;
                    hit.title = this.names[hit.row * m.C + hit.col] || (m.R > 1 ? zl + " / " + xl : xl);
                    hit.sub = fmt(v);
                    if (p) { hit.sx = p[0]; hit.sy = p[1]; }
                    return hit;
                }
                return null;
            }
            for (let i = 0; i < g.centers.length; i++) {
                const c = g.centers[i];
                if (c[3] < 0.3 || i >= m.n) continue;
                const t = G.raySphere(ray, c, g.size * c[3] * 1.8);
                if (t < best) {
                    best = t;
                    hit = { index: i, point: m.points[i], x: c[0], y: c[1], z: c[2] };
                }
            }
            if (hit) {
                const p = hit.point, v = m.val, i = hit.index * 4;
                const pr = G.project(cam.vp, [hit.x, hit.y, hit.z], cam.w, cam.h);
                hit.value = v[i + 1];
                hit.title = p.label !== undefined ? String(p.label) : "Point " + (hit.index + 1);
                hit.sub = compact(v[i]) + ", " + this.prefix + compact(v[i + 1]) + this.suffix + ", " + compact(v[i + 2]);
                if (pr) { hit.sx = pr[0]; hit.sy = pr[1]; }
                delete hit.x; delete hit.y; delete hit.z;
            }
            return hit;
        }

        /* }}} */
    }
    UI.define("chart3d", Chart3D);
})();
