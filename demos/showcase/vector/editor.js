/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Bezier : a small vector editor. Every shape is a Path2D filled and stroked
    by the GPU through the 2D context ; the paths are built once and moved by
    the matrix, so Skia keeps what it computed for them.

    <ui-bz-board> paints the drawing (an element without surface : its record
    is drawn again at the scale of the window, sharp when zoomed). World
    coordinates : screen = world * zoom + camera.
*/
{
    const P = window.BezierPaths;
    const now = () => (typeof performance != "undefined" && performance.now) ? performance.now() : Date.now();
    const PALETTE = ["#f97316", "#ef4444", "#ec4899", "#a855f7", "#6366f1", "#0ea5e9", "#14b8a6", "#22c55e", "#eab308", "#f8fafc", "#1e293b"];
    const PAGE = { w: 1200, h: 760 };
    const HANDLE = 5;
    const ACCENT = "#38bdf8";
    const keys = { shift: false, ctrl: false, space: false, alt: false };
    const log = (...a) => console.log("[bezier] " + a.join(" "));

    /* A random generator with a seed : the stress test draws the same thing each time */
    function seeded(seed) {
        return () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }

    /* {{{ Shapes */

    let nextId = 1;

    class Shape {
        constructor(contours, style = {}) {
            this.id = nextId++;
            this.contours = contours;
            this.x = style.x || 0;
            this.y = style.y || 0;
            this.rot = style.rot || 0;
            this.fill = Object.assign({ kind: "solid", a: "#f97316", b: "#ec4899" }, style.fill || {});
            this.stroke = style.stroke || null;
            this.lineWidth = style.lineWidth || 3;
            this.alpha = style.alpha === undefined ? 1 : style.alpha;
            this.spin = 0;
            this._path = style.path || null;
        }

        /* The path in local coordinates : built once, until the nodes change */
        get path() {
            if (!this._path) this._path = P.toPath(this.contours);
            return this._path;
        }

        changed() {
            this._path = null;
            this._bounds = null;
            this._paint = null;
        }

        localBounds() {
            if (!this._bounds) this._bounds = this.path.getBounds();
            return this._bounds;
        }

        center() {
            const b = this.localBounds();
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }

        /* World point -> local point */
        toLocal(wx, wy) {
            let x = wx - this.x, y = wy - this.y;
            if (this.rot) {
                const c = this.center(), cos = Math.cos(-this.rot), sin = Math.sin(-this.rot);
                const dx = x - c.x, dy = y - c.y;
                x = c.x + dx * cos - dy * sin;
                y = c.y + dx * sin + dy * cos;
            }
            return { x, y };
        }

        hit(wx, wy, tolerance) {
            const p = this.toLocal(wx, wy);
            if (!this.fill.none && this.path.isPointInPath(p.x, p.y)) return true;
            return this.path.isPointInStroke(p.x, p.y, Math.max(this.stroke ? this.lineWidth : 0, tolerance * 2));
        }

        /* The bounding box in world coordinates */
        worldBox() {
            const b = this.localBounds();
            if (!this.rot) return [b.left + this.x, b.top + this.y, b.right + this.x, b.bottom + this.y];
            const c = this.center(), cos = Math.cos(this.rot), sin = Math.sin(this.rot);
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const [px, py] of [[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]]) {
                const dx = px - c.x, dy = py - c.y;
                const x = this.x + c.x + dx * cos - dy * sin, y = this.y + c.y + dx * sin + dy * cos;
                x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
            }
            return [x0, y0, x1, y1];
        }

        /* The path in world coordinates (for the boolean operations) */
        worldPath() {
            let path = this.path;
            if (this.rot) {
                const c = this.center(), cos = Math.cos(this.rot), sin = Math.sin(this.rot);
                path = path.transformed(cos, sin, -sin, cos, c.x - c.x * cos + c.y * sin, c.y - c.x * sin - c.y * cos);
            }
            return this.x || this.y ? path.transformed(1, 0, 0, 1, this.x, this.y) : path;
        }

        /* What the fill is drawn with : a color, or a gradient made for this context */
        paintFor(ctx) {
            if (this.fill.kind == "solid") return this.fill.a;
            if (this._paint && this._paint.ctx === ctx) return this._paint.value;
            const b = this.localBounds();
            let g;
            if (this.fill.kind == "linear") {
                g = ctx.createLinearGradient(b.left, b.top, b.right, b.bottom);
            } else {
                const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
                g = ctx.createRadialGradient(cx - b.width * 0.15, cy - b.height * 0.2, 0, cx, cy, Math.max(b.width, b.height) * 0.6);
            }
            g.addColorStop(0, this.fill.a);
            g.addColorStop(1, this.fill.b);
            this._paint = { ctx, value: g };
            return g;
        }

        clone() {
            const s = new Shape(P.cloneContours(this.contours), this);
            s.fill = Object.assign({}, this.fill);
            return s;
        }

        snapshot() {
            return { id: this.id, contours: P.cloneContours(this.contours), x: this.x, y: this.y, rot: this.rot,
                     fill: Object.assign({}, this.fill), stroke: this.stroke, lineWidth: this.lineWidth, alpha: this.alpha };
        }

        static restore(o) {
            const s = new Shape(o.contours, o);
            s.id = o.id;
            return s;
        }
    }

    /* }}} */
    /* {{{ The board */

    class Board extends UI.Component {
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            /* Out of the flow, over its parent (the stage) */
            this.style.position = "relative";
            this.style.left = 0;
            this.style.top = 0;
            this.style.width = "100%";
            this.style.height = "100%";

            this.shapes = [];
            this.selection = new Set();
            this.tool = "select";
            this.cam = { x: 120, y: 40, z: 1 };
            this.mouse = { x: 0, y: 0 };
            this.drag = null;
            this.pen = null;          /* the contour being drawn by the pen */
            this.undoStack = [];
            this.anim = null;         /* "draw", "morph" */
            this.spinning = false;
            this.perf = { paint: 0, fps: 0, frames: 0, since: now() };
            this.color = PALETTE[0];
            this.color2 = PALETTE[2];

            this.scrollableX = true;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                this.wheel(e.relX || 0, e.relY || 0);
            });
            this.on("mousemove", (e) => {
                this.mouse = { x: e.layerX, y: e.layerY };
                if (this.tool == "pen" && this.pen) this.requestPaint();
                else if (this.tool == "select" && !this.drag) this.updateHover();
            });
        }

        /* {{{ Coordinates */

        toWorld(sx, sy) {
            return { x: (sx - this.cam.x) / this.cam.z, y: (sy - this.cam.y) / this.cam.z };
        }

        wheel(dx, dy) {
            if (keys.shift || keys.ctrl === false && Math.abs(dx) > Math.abs(dy)) {
                this.cam.x -= dx;
                this.cam.y -= keys.shift ? dy : 0;
            } else {
                const k = Math.pow(1.0015, -dy);
                const z = Math.max(0.1, Math.min(40, this.cam.z * k));
                const w = this.toWorld(this.mouse.x, this.mouse.y);
                this.cam.z = z;
                this.cam.x = this.mouse.x - w.x * z;
                this.cam.y = this.mouse.y - w.y * z;
            }
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Editing */

        pushUndo() {
            this.undoStack.push(this.shapes.map((s) => s.snapshot()));
            if (this.undoStack.length > 60) this.undoStack.shift();
        }

        undo() {
            const state = this.undoStack.pop();
            if (!state) return;
            this.stopAnimations();
            this.shapes = state.map(Shape.restore);
            this.selection = new Set(this.shapes.filter((s) => this.selection.has(s.id)).map((s) => s.id));
            this.requestPaint();
        }

        add(shape, select = true) {
            this.shapes.push(shape);
            if (select) this.selection = new Set([shape.id]);
            this.requestPaint();
            return shape;
        }

        selected() {
            return this.shapes.filter((s) => this.selection.has(s.id));
        }

        removeSelected() {
            if (!this.selection.size) return;
            this.pushUndo();
            this.shapes = this.shapes.filter((s) => !this.selection.has(s.id));
            this.selection.clear();
            this.requestPaint();
        }

        duplicate() {
            const list = this.selected();
            if (!list.length) return;
            this.pushUndo();
            this.selection.clear();
            for (const s of list) {
                const c = s.clone();
                c.x += 24;
                c.y += 24;
                this.shapes.push(c);
                this.selection.add(c.id);
            }
            this.requestPaint();
        }

        setTool(tool) {
            if (this.pen) this.finishPen();
            this.tool = tool;
            this.emit("tool", { tool });
            this.requestPaint();
        }

        /* A boolean operation on the selection, bottom shape first */
        booleanOp(op) {
            const list = this.selected();
            if (list.length < 2) return log("op", op, ": select two shapes or more");
            this.pushUndo();
            const t0 = now();
            let path = list[0].worldPath();
            if (op == "difference") {
                let others = list[1].worldPath();
                for (let i = 2; i < list.length; i++) others = others.op(list[i].worldPath(), "union");
                path = path.op(others, "difference");
            } else {
                for (let i = 1; i < list.length; i++) path = path.op(list[i].worldPath(), op);
            }
            const ms = now() - t0;
            const base = list[0];
            const shape = new Shape(P.fromPath(path), { fill: base.fill, stroke: base.stroke, lineWidth: base.lineWidth, alpha: base.alpha });
            const index = this.shapes.indexOf(base);
            this.shapes = this.shapes.filter((s) => !this.selection.has(s.id));
            this.shapes.splice(Math.min(index, this.shapes.length), 0, shape);
            this.selection = new Set([shape.id]);
            log("op", op, list.length, "shapes in", ms.toFixed(2), "ms :", shape.contours.length, "contours");
            this.requestPaint();
        }

        setFill(kind) {
            const list = this.selected();
            if (!list.length) return;
            this.pushUndo();
            for (const s of list) {
                s.fill.kind = kind;
                s.fill.none = false;
                s._paint = null;
            }
            this.requestPaint();
        }

        toggleStroke() {
            const list = this.selected();
            if (!list.length) return;
            this.pushUndo();
            const on = !list[0].stroke;
            for (const s of list) {
                s.stroke = on ? "#f8fafc" : null;
                s.lineWidth = 3;
            }
            this.requestPaint();
        }

        pickColor(color, second) {
            if (second) this.color2 = color;
            else this.color = color;
            const list = this.selected();
            if (!list.length) return;
            this.pushUndo();
            for (const s of list) {
                if (second) s.fill.b = color;
                else s.fill.a = color;
                s.fill.none = false;
                s._paint = null;
            }
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Pointer */

        shapeAt(wx, wy) {
            const tol = 4 / this.cam.z;
            for (let i = this.shapes.length - 1; i >= 0; i--) {
                if (this.shapes[i].hit(wx, wy, tol)) return this.shapes[i];
            }
            return null;
        }

        /* The node or handle of the selected shape under the pointer */
        nodeAt(sx, sy) {
            const list = this.selected();
            if (list.length != 1 || list[0].rot) return null;
            const s = list[0], r = (HANDLE + 3);
            const close = (x, y) => Math.abs((x + s.x) * this.cam.z + this.cam.x - sx) <= r && Math.abs((y + s.y) * this.cam.z + this.cam.y - sy) <= r;
            for (const c of s.contours) {
                for (const n of c.nodes) {
                    if (close(n.x, n.y)) return { shape: s, node: n, part: "node" };
                }
                for (const n of c.nodes) {
                    if (!P.straight(n)) {
                        if (close(n.ox, n.oy)) return { shape: s, node: n, part: "out" };
                        if (close(n.ix, n.iy)) return { shape: s, node: n, part: "in" };
                    }
                }
            }
            return null;
        }

        updateHover() {
            const w = this.toWorld(this.mouse.x, this.mouse.y);
            const s = this.shapeAt(w.x, w.y);
            const id = s ? s.id : 0;
            if (id != this.hoverId) {
                this.hoverId = id;
                this.requestPaint();
            }
        }

        onPointerDown(e) {
            const sx = e.layerX, sy = e.layerY, w = this.toWorld(sx, sy);
            this.mouse = { x: sx, y: sy };
            this.drag = { sx, sy, wx: w.x, wy: w.y, kind: null };

            if (keys.space || this.tool == "hand") {
                this.drag.kind = "pan";
                this.drag.cam = Object.assign({}, this.cam);
                return;
            }

            switch (this.tool) {
                case "select": {
                    const hitNode = this.nodeAt(sx, sy);
                    if (hitNode) {
                        this.pushUndo();
                        this.drag.kind = "node";
                        this.drag.hit = hitNode;
                        this.drag.orig = Object.assign({}, hitNode.node);
                        return;
                    }
                    const s = this.shapeAt(w.x, w.y);
                    if (s) {
                        if (keys.shift) {
                            if (this.selection.has(s.id)) this.selection.delete(s.id);
                            else this.selection.add(s.id);
                        } else if (!this.selection.has(s.id)) {
                            this.selection = new Set([s.id]);
                        }
                        this.pushUndo();
                        this.drag.kind = "move";
                        this.drag.start = this.selected().map((o) => ({ s: o, x: o.x, y: o.y }));
                    } else {
                        if (!keys.shift) this.selection.clear();
                        this.drag.kind = "marquee";
                    }
                    break;
                }
                case "pen":
                    this.penDown(w);
                    break;
                case "rect":
                case "ellipse":
                case "star":
                    this.pushUndo();
                    this.drag.kind = "create";
                    this.drag.shape = this.add(new Shape([], { fill: { kind: "solid", a: this.color, b: this.color2 } }));
                    break;
            }
            this.requestPaint();
        }

        onPointerMove(dx, dy, ev) {
            const d = this.drag;
            if (!d) return;
            const sx = d.sx + dx, sy = d.sy + dy, w = this.toWorld(sx, sy);
            this.mouse = { x: sx, y: sy };

            switch (d.kind) {
                case "pan":
                    this.cam.x = d.cam.x + dx;
                    this.cam.y = d.cam.y + dy;
                    break;
                case "move":
                    for (const o of d.start) {
                        o.s.x = o.x + (w.x - d.wx);
                        o.s.y = o.y + (w.y - d.wy);
                    }
                    break;
                case "node": {
                    const n = d.hit.node, o = d.orig, s = d.hit.shape;
                    const lx = w.x - s.x, ly = w.y - s.y;
                    if (d.hit.part == "node") {
                        const mx = lx - o.x, my = ly - o.y;
                        Object.assign(n, { x: o.x + mx, y: o.y + my, ix: o.ix + mx, iy: o.iy + my, ox: o.ox + mx, oy: o.oy + my });
                    } else {
                        const out = d.hit.part == "out";
                        if (out) { n.ox = lx; n.oy = ly; } else { n.ix = lx; n.iy = ly; }
                        /* Smooth unless Alt is held : the other handle turns with it */
                        if (!keys.alt) {
                            const ox = out ? o.ix : o.ox, oy = out ? o.iy : o.oy;
                            const len = Math.hypot(ox - o.x, oy - o.y), a = Math.atan2(ly - o.y, lx - o.x) + Math.PI;
                            if (len > 0.01) {
                                if (out) { n.ix = o.x + Math.cos(a) * len; n.iy = o.y + Math.sin(a) * len; }
                                else { n.ox = o.x + Math.cos(a) * len; n.oy = o.y + Math.sin(a) * len; }
                            }
                        }
                    }
                    s.changed();
                    break;
                }
                case "marquee":
                    d.box = [Math.min(d.wx, w.x), Math.min(d.wy, w.y), Math.max(d.wx, w.x), Math.max(d.wy, w.y)];
                    break;
                case "create": {
                    let x0 = Math.min(d.wx, w.x), y0 = Math.min(d.wy, w.y), ww = Math.abs(w.x - d.wx), hh = Math.abs(w.y - d.wy);
                    if (keys.shift) { ww = hh = Math.max(ww, hh); x0 = w.x < d.wx ? d.wx - ww : d.wx; y0 = w.y < d.wy ? d.wy - hh : d.wy; }
                    const s = d.shape;
                    if (this.tool == "rect") s.contours = P.rect(x0, y0, ww, hh);
                    else if (this.tool == "ellipse") s.contours = P.ellipse(x0 + ww / 2, y0 + hh / 2, ww / 2, hh / 2);
                    else s.contours = P.star(d.wx, d.wy, Math.hypot(w.x - d.wx, w.y - d.wy), 5);
                    s.changed();
                    break;
                }
                case "pen":
                    this.penDrag(w);
                    break;
            }
            this.requestPaint();
        }

        onPointerUp(dx, dy, ev) {
            const d = this.drag;
            this.drag = null;
            if (!d) return;
            if (d.kind == "marquee" && d.box) {
                for (const s of this.shapes) {
                    const b = s.worldBox();
                    if (b[0] >= d.box[0] && b[1] >= d.box[1] && b[2] <= d.box[2] && b[3] <= d.box[3]) this.selection.add(s.id);
                }
            } else if (d.kind == "create") {
                const s = d.shape;
                if (!s.contours.length || s.localBounds().width < 2 && s.localBounds().height < 2) {
                    this.shapes = this.shapes.filter((o) => o !== s);
                    this.undoStack.pop();
                    this.selection.clear();
                }
            }
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Pen */

        penDown(w) {
            if (!this.pen) {
                this.pushUndo();
                this.pen = { contour: { closed: false, nodes: [] } };
                this.pen.shape = this.add(new Shape([this.pen.contour], { fill: { kind: "solid", a: this.color, b: this.color2, none: true },
                                                                           stroke: "#f8fafc", lineWidth: 3 }));
            }
            const nodes = this.pen.contour.nodes;
            /* On the first node : the contour is closed */
            if (nodes.length > 2) {
                const f = nodes[0];
                if (Math.hypot((f.x - w.x) * this.cam.z, (f.y - w.y) * this.cam.z) < HANDLE + 4) {
                    this.pen.contour.closed = true;
                    this.drag.kind = "pen";
                    this.drag.node = f;
                    this.drag.closing = true;
                    this.pen.shape.changed();
                    return;
                }
            }
            const n = P.node(w.x, w.y);
            nodes.push(n);
            this.drag.kind = "pen";
            this.drag.node = n;
            this.pen.shape.changed();
        }

        /* Dragging from a new node pulls its handles (symmetric) */
        penDrag(w) {
            const n = this.drag.node;
            n.ox = w.x; n.oy = w.y;
            n.ix = 2 * n.x - w.x; n.iy = 2 * n.y - w.y;
            if (this.drag.closing) { n.ix = w.x; n.iy = w.y; n.ox = 2 * n.x - w.x; n.oy = 2 * n.y - w.y; }
            this.pen.shape.changed();
        }

        finishPen() {
            const pen = this.pen;
            this.pen = null;
            if (!pen) return;
            if (pen.contour.nodes.length < 2) {
                this.shapes = this.shapes.filter((s) => s !== pen.shape);
                this.selection.clear();
            } else if (pen.contour.closed) {
                /* A closed contour is filled */
                pen.shape.fill.none = false;
                pen.shape.stroke = null;
                pen.shape.changed();
            }
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Animations */

        stopAnimations() {
            this.anim = null;
            this.emit("anim", {});
        }

        /* The outlines are drawn, then the shapes filled : trimmed paths */
        startDraw() {
            this.anim = { kind: "draw", t0: now(), duration: 2200 };
            this.emit("anim", { kind: "draw" });
            this.loop();
        }

        /* Two selected shapes : the first one turns into the second one and back */
        startMorph() {
            const list = this.selected();
            if (list.length != 2) return log("morph : select two shapes");
            const t0 = now();
            const [a, b] = P.morphPair(list[0].worldPath(), list[1].worldPath());
            log("morph : pair made in", (now() - t0).toFixed(2), "ms, interpolatable", a.isInterpolatable(b));
            this.anim = { kind: "morph", t0: now(), a, b, from: list[0], to: list[1] };
            this.emit("anim", { kind: "morph" });
            this.loop();
        }

        toggleSpin() {
            this.spinning = !this.spinning;
            const r = seeded(7);
            for (const s of this.shapes) s.spin = this.spinning ? (r() - 0.5) * 2.4 : 0;
            this.emit("anim", { kind: this.spinning ? "spin" : null });
            this.loop();
        }

        loop() {
            if (this._raf) return;
            this.perf.frames = 0;
            this.perf.since = now();
            this._last = now();
            const step = () => {
                this._raf = null;
                const t = now(), dt = Math.min(0.05, (t - this._last) / 1000);
                this._last = t;
                this.perf.frames++;
                if (t - this.perf.since > 500) {
                    this.perf.fps = this.perf.frames * 1000 / (t - this.perf.since);
                    this.perf.frames = 0;
                    this.perf.since = t;
                }
                if (this.spinning) {
                    for (const s of this.shapes) if (s.spin) s.rot += s.spin * dt;
                }
                if (this.anim && this.anim.kind == "draw" && t - this.anim.t0 > this.anim.duration + 400) {
                    this.anim = null;
                    this.emit("anim", {});
                }
                this.requestPaint();
                if (this.anim || this.spinning) this._raf = requestAnimationFrame(step);
                else this.perf.fps = 0;
            };
            this._raf = requestAnimationFrame(step);
        }

        /* }}} */
        /* {{{ Painting */

        paint(ctx, w, h) {
            const t0 = now();
            const z = this.cam.z;

            ctx.save();
            ctx.translate(this.cam.x, this.cam.y);
            ctx.scale(z, z);

            /* The page */
            ctx.shadowColor = "rgba(0,0,0,0.5)";
            ctx.shadowBlur = 30;
            ctx.shadowOffsetY = 8;
            ctx.fillStyle = "#151821";
            ctx.fillRect(0, 0, PAGE.w, PAGE.h);
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;

            const anim = this.anim;
            const progress = anim && anim.kind == "draw" ? Math.min(1, (now() - anim.t0) / anim.duration) : 1;

            for (const s of this.shapes) {
                if (anim && anim.kind == "morph" && (s === anim.from || s === anim.to)) continue;
                this.paintShape(ctx, s, progress);
            }

            if (anim && anim.kind == "morph") this.paintMorph(ctx, anim);

            ctx.restore();

            this.paintSelection(ctx);
            this.paintStatus(ctx, w, h);

            this.perf.paint = now() - t0;
        }

        paintShape(ctx, s, progress) {
            ctx.save();
            ctx.translate(s.x, s.y);
            if (s.rot) {
                const c = s.center();
                ctx.translate(c.x, c.y);
                ctx.rotate(s.rot);
                ctx.translate(-c.x, -c.y);
            }
            if (progress < 1) {
                /* The outline first, then the fill fades in */
                const fillAlpha = Math.max(0, (progress - 0.6) / 0.4);
                if (fillAlpha > 0 && !s.fill.none) {
                    ctx.globalAlpha = s.alpha * fillAlpha;
                    ctx.fillStyle = s.paintFor(ctx);
                    ctx.fill(s.path);
                }
                ctx.globalAlpha = s.alpha;
                ctx.strokeStyle = s.stroke || s.fill.a;
                ctx.lineWidth = Math.max(2, s.stroke ? s.lineWidth : 2);
                ctx.lineJoin = "round";
                ctx.lineCap = "round";
                ctx.stroke(s.path.trimmed(0, Math.min(1, progress / 0.6)));
            } else {
                if (s.alpha < 1) ctx.globalAlpha = s.alpha;
                if (!s.fill.none) {
                    ctx.fillStyle = s.paintFor(ctx);
                    ctx.fill(s.path);
                }
                if (s.stroke) {
                    ctx.strokeStyle = s.stroke;
                    ctx.lineWidth = s.lineWidth;
                    ctx.lineJoin = "round";
                    ctx.stroke(s.path);
                }
            }
            ctx.restore();
        }

        paintMorph(ctx, anim) {
            /* Back and forth, eased, with a pause at both ends */
            const period = 2600, t = ((now() - anim.t0) % (period * 2)) / period;
            const u = t < 1 ? t : 2 - t;
            const k = Math.min(1, Math.max(0, (u - 0.1) / 0.8));
            const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
            const path = anim.a.interpolate(anim.b, e);
            if (!path) return;
            ctx.fillStyle = UI.mix(anim.from.fill.a, anim.to.fill.a, e);
            ctx.fill(path);
            ctx.strokeStyle = "rgba(248,250,252,0.6)";
            ctx.lineWidth = 1.5 / this.cam.z;
            ctx.stroke(path);
        }

        /* Screen space : the box of the selection, the nodes of a single shape, the pen */
        paintSelection(ctx) {
            const z = this.cam.z, cx = this.cam.x, cy = this.cam.y;
            const scr = (x, y) => [x * z + cx, y * z + cy];

            if (this.hoverId && !this.selection.has(this.hoverId) && !this.drag) {
                const s = this.shapes.find((o) => o.id == this.hoverId);
                if (s) {
                    ctx.save();
                    ctx.translate(cx, cy);
                    ctx.scale(z, z);
                    ctx.translate(s.x, s.y);
                    if (s.rot) { const c = s.center(); ctx.translate(c.x, c.y); ctx.rotate(s.rot); ctx.translate(-c.x, -c.y); }
                    ctx.strokeStyle = ACCENT;
                    ctx.lineWidth = 1.5 / z;
                    ctx.stroke(s.path);
                    ctx.restore();
                }
            }

            const list = this.selected();
            if (list.length) {
                let b = null;
                for (const s of list) {
                    const a = s.worldBox();
                    b = b ? [Math.min(b[0], a[0]), Math.min(b[1], a[1]), Math.max(b[2], a[2]), Math.max(b[3], a[3])] : a;
                }
                const [x0, y0] = scr(b[0], b[1]), [x1, y1] = scr(b[2], b[3]);
                ctx.strokeStyle = ACCENT;
                ctx.lineWidth = 1;
                ctx.strokeRect(Math.round(x0) - 0.5, Math.round(y0) - 0.5, Math.round(x1 - x0) + 1, Math.round(y1 - y0) + 1);
            }

            /* Nodes and handles of the selected shape (or of the pen) */
            const edited = this.pen ? this.pen.shape : (list.length == 1 && !list[0].rot ? list[0] : null);
            if (edited && !this.anim) {
                const s = edited;
                const handles = new Path2D(), anchors = new Path2D(), lines = new Path2D();
                for (const c of s.contours) {
                    for (const n of c.nodes) {
                        const [x, y] = scr(n.x + s.x, n.y + s.y);
                        if (!P.straight(n)) {
                            for (const [hx, hy] of [[n.ix, n.iy], [n.ox, n.oy]]) {
                                if (hx == n.x && hy == n.y) continue;
                                const [sx, sy] = scr(hx + s.x, hy + s.y);
                                lines.moveTo(x, y);
                                lines.lineTo(sx, sy);
                                handles.moveTo(sx + 3.5, sy);
                                handles.arc(sx, sy, 3.5, 0, Math.PI * 2);
                            }
                        }
                        anchors.rect(x - 4, y - 4, 8, 8);
                    }
                }
                ctx.strokeStyle = "rgba(56,189,248,0.7)";
                ctx.lineWidth = 1;
                ctx.stroke(lines);
                ctx.fillStyle = "#0b0d12";
                ctx.fill(anchors);
                ctx.fill(handles);
                ctx.strokeStyle = ACCENT;
                ctx.lineWidth = 1.5;
                ctx.stroke(anchors);
                ctx.stroke(handles);
            }

            /* The next segment of the pen */
            if (this.pen && !this.drag && this.pen.contour.nodes.length) {
                const nodes = this.pen.contour.nodes, last = nodes[nodes.length - 1];
                const w = this.toWorld(this.mouse.x, this.mouse.y);
                const p = new Path2D();
                p.moveTo(...scr(last.x, last.y));
                p.bezierCurveTo(...scr(last.ox, last.oy), ...scr(w.x, w.y), ...scr(w.x, w.y));
                ctx.strokeStyle = "rgba(56,189,248,0.8)";
                ctx.lineWidth = 1;
                ctx.stroke(p);
            }

            /* The marquee */
            if (this.drag && this.drag.kind == "marquee" && this.drag.box) {
                const b = this.drag.box, [x0, y0] = scr(b[0], b[1]), [x1, y1] = scr(b[2], b[3]);
                ctx.fillStyle = "rgba(56,189,248,0.08)";
                ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
                ctx.strokeStyle = "rgba(56,189,248,0.7)";
                ctx.lineWidth = 1;
                ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
            }
        }

        paintStatus(ctx, w, h) {
            let text = this.shapes.length + " shapes   zoom " + Math.round(this.cam.z * 100) + "%   paint " + this.perf.paint.toFixed(2) + " ms";
            if (this.perf.fps) text += "   " + Math.round(this.perf.fps) + " fps";
            text += "   " + this.tool;
            UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamilyMono });
            ctx.textBaseline = "middle";
            ctx.fillStyle = "rgba(11,13,18,0.8)";
            const tw = ctx.measureText(text).width;
            ctx.fillRect(10, h - 34, tw + 20, 24, 6);
            ctx.fillStyle = "#94a3b8";
            ctx.fillText(text, 20, h - 22);
        }

        /* }}} */
        /* {{{ Import, export, stress */

        exportSVG() {
            const svg = P.toSVG(this.shapes, PAGE.w, PAGE.h);
            const file = new File("export.svg");
            file.openSync("w+");
            file.writeSync(svg);
            file.closeSync();
            document.setPasteBuffer(svg);
            log("export :", this.shapes.length, "shapes,", svg.length, "bytes -> export.svg (and the clipboard)");
            return svg;
        }

        importSVG(text, at = { x: 40, y: 40 }, fit = 320) {
            const doc = P.fromSVG(text);
            if (!doc.shapes.length) return log("import : no shape");
            this.pushUndo();
            /* Scaled to |fit| and placed at |at| */
            let b = null;
            for (const o of doc.shapes) {
                const a = o.path.getBounds();
                b = b ? [Math.min(b[0], a.left), Math.min(b[1], a.top), Math.max(b[2], a.right), Math.max(b[3], a.bottom)]
                      : [a.left, a.top, a.right, a.bottom];
            }
            const k = Math.min(1e3, fit / Math.max(1, b[2] - b[0], b[3] - b[1]));
            this.selection.clear();
            for (const o of doc.shapes) {
                const path = o.path.transformed(k, 0, 0, k, at.x - b[0] * k, at.y - b[1] * k);
                const s = new Shape(P.fromPath(path), { fill: o.fill, stroke: o.stroke, lineWidth: o.lineWidth * k, alpha: o.alpha });
                this.shapes.push(s);
                this.selection.add(s.id);
            }
            log("import :", doc.shapes.length, "shapes");
            this.requestPaint();
        }

        /* |count| shapes with gradients over the page : blobs, stars, rings (boolean ops) */
        stress(count = 200) {
            this.pushUndo();
            const r = seeded(this.shapes.length + 1);
            const t0 = now();
            for (let i = 0; i < count; i++) {
                const x = 40 + r() * (PAGE.w - 80), y = 40 + r() * (PAGE.h - 80), size = 14 + r() * 38;
                const kind = i % 4;
                let contours;
                if (kind == 0) contours = P.blob(x, y, size, 7, r);
                else if (kind == 1) contours = P.star(x, y, size, 5 + (i % 3), 0.45);
                else if (kind == 2) contours = P.fromPath(P.toPath(P.ellipse(x, y, size, size)).op(P.toPath(P.ellipse(x, y, size * 0.55, size * 0.55)), "difference"));
                else contours = P.rect(x - size, y - size * 0.6, size * 2, size * 1.2);
                const a = PALETTE[Math.floor(r() * 9)], b = PALETTE[Math.floor(r() * 9)];
                const s = new Shape(contours, { fill: { kind: ["solid", "linear", "radial"][i % 3], a, b }, alpha: 0.92 });
                if (kind == 3) s.rot = r() * Math.PI;
                if (this.spinning) s.spin = (r() - 0.5) * 2.4;
                this.shapes.push(s);
            }
            log("stress : +" + count, "shapes in", (now() - t0).toFixed(1), "ms, total", this.shapes.length);
            this.requestPaint();
        }

        /* }}} */
    }
    UI.define("bz-board", Board);

    /* }}} */
    /* {{{ Toolbar */

    /* The glyphs of the buttons, as SVG paths on a 20x20 grid */
    const GLYPHS = {
        select: "M5 3 L5 16 L8.5 12.5 L11 18 L13 17 L10.5 11.5 L15 11.5 Z",
        pen: "M10 2 L15 9 L12 16 L8 16 L5 9 Z M10 2 L10 10 M8 16 L8 18 L12 18 L12 16",
        rect: "M4 5 L16 5 L16 15 L4 15 Z",
        ellipse: "M10 4 C14 4 17 6.7 17 10 C17 13.3 14 16 10 16 C6 16 3 13.3 3 10 C3 6.7 6 4 10 4 Z",
        star: "M10 2.5 L12.2 7.4 L17.5 7.8 L13.4 11.2 L14.7 16.5 L10 13.6 L5.3 16.5 L6.6 11.2 L2.5 7.8 L7.8 7.4 Z",
        union: "M3 3 L12 3 L12 8 L17 8 L17 17 L8 17 L8 12 L3 12 Z",
        difference: "M3 3 L12 3 L12 8 L8 8 L8 12 L3 12 Z",
        intersect: "M8 8 L12 8 L12 12 L8 12 Z",
        xor: "M3 3 L12 3 L12 8 L8 8 L8 12 L3 12 Z M12 8 L17 8 L17 17 L8 17 L8 12 L12 12 Z",
        solid: "M4 4 L16 4 L16 16 L4 16 Z",
        linear: "M4 4 L16 4 L16 16 L4 16 Z",
        radial: "M10 3 C13.9 3 17 6.1 17 10 C17 13.9 13.9 17 10 17 C6.1 17 3 13.9 3 10 C3 6.1 6.1 3 10 3 Z",
        stroke: "M4 4 L16 4 L16 16 L4 16 Z"
    };
    const glyphPaths = {};
    for (const k in GLYPHS) glyphPaths[k] = new Path2D(GLYPHS[k]);
    /* The outlines of the operations : both squares */
    const opFrame = new Path2D("M3 3 L12 3 L12 12 L3 12 Z M8 8 L17 8 L17 17 L8 17 Z");

    class Tool extends UI.Component {
        static get props() {
            return { glyph: { type: String }, active: { type: Boolean } };
        }
        constructor(attributes) {
            super(attributes);
            this.style.width = 34;
            this.style.height = 34;
            this.style.flexShrink = 0;
        }
        paint(ctx, w, h) {
            const a = this.tween("h", this.hovered ? 1 : 0, 120);
            if (this.active) {
                ctx.fillStyle = "#1e3a5f";
                ctx.fillRect(2, 2, w - 4, h - 4, 8);
            } else if (a > 0) {
                ctx.fillStyle = "rgba(255,255,255," + (0.08 * a).toFixed(3) + ")";
                ctx.fillRect(2, 2, w - 4, h - 4, 8);
            }
            const g = this.glyph, path = glyphPaths[g];
            if (!path) return;
            const color = this.active ? ACCENT : "#d4d4dc";
            ctx.save();
            ctx.translate((w - 20) / 2, (h - 20) / 2);
            if (g in { union: 1, difference: 1, intersect: 1, xor: 1 }) {
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.9;
                ctx.fill(path);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.stroke(opFrame);
            } else if (g == "linear" || g == "radial") {
                const grad = g == "linear" ? ctx.createLinearGradient(4, 4, 16, 16) : ctx.createRadialGradient(8, 8, 0, 10, 10, 9);
                grad.addColorStop(0, "#f97316");
                grad.addColorStop(1, "#6366f1");
                ctx.fillStyle = grad;
                ctx.fill(path);
            } else if (g == "solid") {
                ctx.fillStyle = "#f97316";
                ctx.fill(path);
            } else if (g == "stroke" || g == "pen") {
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.6;
                ctx.lineJoin = "round";
                ctx.stroke(path);
            } else {
                ctx.fillStyle = color;
                ctx.fill(path);
            }
            ctx.restore();
        }
    }
    UI.define("bz-tool", Tool);

    /* The palette : a click sets the first color of the fill, Shift + click the second one */
    class Swatches extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.width = PALETTE.length * 20 + 8;
            this.style.height = 34;
            this.style.flexShrink = 0;
            this.style.marginLeft = 4;
        }
        onPress(e) {
            const i = Math.floor((e.layerX - 4) / 20);
            if (i >= 0 && i < PALETTE.length) this.emit("pick", { color: PALETTE[i], second: keys.shift });
        }
        paint(ctx, w, h) {
            const dot = new Path2D();
            PALETTE.forEach((c, i) => {
                const p = new Path2D();
                p.arc(4 + i * 20 + 10, h / 2, 7, 0, Math.PI * 2);
                ctx.fillStyle = c;
                ctx.fill(p);
                dot.addPath(p);
            });
            ctx.strokeStyle = "rgba(255,255,255,0.22)";
            ctx.lineWidth = 1;
            ctx.stroke(dot);
        }
    }
    UI.define("bz-swatches", Swatches);

    /* }}} */
    /* {{{ Wiring */

    window.on("keydown", (e) => {
        if (e.keyCode == 16) keys.shift = true;
        if (e.keyCode == 17) keys.ctrl = true;
        if (e.keyCode == 18) keys.alt = true;
        if (e.keyCode == 32) keys.space = true;
    });
    window.on("keyup", (e) => {
        if (e.keyCode == 16) keys.shift = false;
        if (e.keyCode == 17) keys.ctrl = false;
        if (e.keyCode == 18) keys.alt = false;
        if (e.keyCode == 32) keys.space = false;
    });

    window.addEventListener("ready", () => {
        const $ = (id) => document.getElementById(id);
        const board = $("board");
        const tools = ["select", "pen", "rect", "ellipse", "star"];
        window.Bezier = { board, Shape, P };

        const showTool = () => {
            for (const t of tools) $("tool-" + t).active = board.tool == t;
        };
        for (const t of tools) $("tool-" + t).on("press", () => board.setTool(t));
        board.on("tool", showTool);
        showTool();

        for (const op of ["union", "difference", "intersect", "xor"]) $("op-" + op).on("press", () => board.booleanOp(op));
        for (const f of ["solid", "linear", "radial"]) $("fill-" + f).on("press", () => board.setFill(f));
        $("stroke").on("press", () => board.toggleStroke());
        $("swatches").on("pick", (e) => board.pickColor(e.color, e.second));

        $("anim-draw").on("press", () => board.anim && board.anim.kind == "draw" ? board.stopAnimations() : board.startDraw());
        $("anim-morph").on("press", () => board.anim && board.anim.kind == "morph" ? board.stopAnimations() : board.startMorph());
        $("anim-spin").on("press", () => board.toggleSpin());
        $("stress").on("press", () => board.stress(200));
        board.on("anim", () => {
            $("anim-draw").variant = board.anim && board.anim.kind == "draw" ? "secondary" : "ghost";
            $("anim-morph").variant = board.anim && board.anim.kind == "morph" ? "secondary" : "ghost";
            $("anim-spin").variant = board.spinning ? "secondary" : "ghost";
        });

        const samples = ["samples/badge.svg", "samples/leaf.svg", "samples/rocket.svg"];
        let sample = 0;
        $("import").on("press", () => {
            const name = samples[sample++ % samples.length];
            File.read(name, { encoding: "utf8" }, (err, text) => {
                if (err) return log("import : can't read", name);
                board.importSVG(text, { x: 60 + (sample - 1) * 360, y: 380 });
            });
        });
        $("export").on("press", () => board.exportSVG());

        window.on("keydown", (e) => {
            if (UI.focused && UI.focused.acceptsText) return;
            const k = e.keyCode;
            if (keys.ctrl) {
                if (k == 90) board.undo();
                else if (k == 68) board.duplicate();
                else if (k == 65) { board.selection = new Set(board.shapes.map((s) => s.id)); board.requestPaint(); }
                return;
            }
            if (k == 86) board.setTool("select");
            else if (k == 80) board.setTool("pen");
            else if (k == 82) board.setTool("rect");
            else if (k == 69) board.setTool("ellipse");
            else if (k == 83) board.setTool("star");
            else if (k == 72) board.setTool("hand");
            else if (k == 13 || k == 27) {
                if (board.pen) board.finishPen();
                else if (k == 27) { board.selection.clear(); board.stopAnimations(); board.requestPaint(); }
            } else if (k == 46 || k == 8) board.removeSelected();
        });

        buildScene(board);

        if (process.argv.indexOf("--selftest") != -1) setTimeout(() => selfTest(board), 600);
        const stressArg = process.argv.indexOf("--stress");
        if (stressArg != -1) setTimeout(() => benchmark(board, parseInt(process.argv[stressArg + 1]) || 400), 600);
    });

    /* The drawing at startup */
    function buildScene(board) {
        const add = (contours, style) => board.add(new Shape(contours, style), false);
        /* A sun : a disc minus rays (boolean ops), radial gradient */
        let rays = P.toPath(P.star(300, 260, 190, 12, 0.72));
        const disc = P.toPath(P.ellipse(300, 260, 120, 120));
        add(P.fromPath(rays.op(disc, "difference")), { fill: { kind: "linear", a: "#f97316", b: "#eab308" } });
        add(P.ellipse(300, 260, 104, 104), { fill: { kind: "radial", a: "#fde68a", b: "#f97316" } });
        /* Waves drawn with the pen tool's model : smooth nodes */
        const wave = (y, color, color2) => {
            const pts = [];
            for (let i = 0; i <= 8; i++) pts.push([560 + i * 70, y + Math.sin(i * 1.3) * 28]);
            const nodes = P.smoothNodes(pts, false);
            nodes.push(P.node(1120, y + 140), P.node(560, y + 140));
            add([{ closed: true, nodes }], { fill: { kind: "linear", a: color, b: color2 }, alpha: 0.9 });
        };
        wave(140, "#0ea5e9", "#6366f1");
        wave(220, "#14b8a6", "#0ea5e9");
        wave(300, "#22c55e", "#14b8a6");
        /* A ring and a rounded card, outlined */
        add(P.fromPath(P.toPath(P.ellipse(160, 560, 80, 80)).op(P.toPath(P.ellipse(160, 560, 46, 46)), "difference")),
            { fill: { kind: "solid", a: "#ec4899" } });
        const card = new Path2D();
        card.roundRect(300, 480, 220, 150, 22);
        add(P.fromPath(card), { fill: { kind: "linear", a: "#a855f7", b: "#6366f1" }, stroke: "#f8fafc", lineWidth: 2 });
        add(P.star(700, 580, 80, 5), { fill: { kind: "radial", a: "#fde68a", b: "#ea580c" } });
    }

    /* }}} */
    /* {{{ Self test and benchmark */

    /* Draws with the real pointer path (simulated mouse events), logs [bezier] lines */
    function selfTest(board) {
        const at = (ms, fn) => setTimeout(fn, ms);
        /* The coordinates below are the ones of the page at 100% */
        board.cam = { x: 120, y: 40, z: 1 };
        const d = board.getDimensions();
        const ox = d.aleft || 0, oy = d.atop || 0;
        const scr = (x, y) => [ox + x * board.cam.z + board.cam.x, oy + y * board.cam.z + board.cam.y];
        const click = (x, y) => { const [sx, sy] = scr(x, y); window.simulateMouse("move", sx, sy); window.simulateMouse("down", sx, sy, 1); window.simulateMouse("up", sx, sy, 1); };
        const drag = (x0, y0, x1, y1, steps = 6) => {
            const [a, b] = scr(x0, y0), [c, e] = scr(x1, y1);
            window.simulateMouse("move", a, b);
            window.simulateMouse("down", a, b, 1);
            for (let i = 1; i <= steps; i++) window.simulateMouse("move", a + (c - a) * i / steps, b + (e - b) * i / steps);
            window.simulateMouse("up", c, e, 1);
        };
        const count0 = board.shapes.length;

        /* Each gesture is given its own frames : the simulated events are delivered at the next frame */
        at(0, () => board.setTool("pen"));
        at(150, () => click(820, 420));
        at(300, () => drag(940, 380, 1000, 380));
        at(450, () => drag(1060, 480, 1060, 540));
        at(600, () => click(900, 560));
        at(750, () => click(820, 420));   /* on the first node : closed */
        at(900, () => {
            board.finishPen();
            const s = board.shapes[board.shapes.length - 1];
            log("pen : shapes", count0, "->", board.shapes.length, ", nodes", s.contours[0].nodes.length, ", closed", s.contours[0].closed,
                ", curved", s.contours[0].nodes.some((n) => !P.straight(n)));
            board.setTool("rect");
        });
        at(1000, () => drag(860, 640, 1040, 720));
        at(1000, () => {
            board.setTool("select");
            const n = board.shapes.length;
            board.selection = new Set([board.shapes[n - 2].id, board.shapes[n - 1].id]);
            board.requestPaint();
        });
        at(1200, () => board.booleanOp("union"));
        at(1400, () => {
            const svg = board.exportSVG();
            const back = P.fromSVG(svg);
            log("export/import round trip : shapes", board.shapes.length, "->", back.shapes.length,
                ", same path data", back.shapes.every((o, i) => o.path.toSVGString() == board.shapes[i].path.toSVGString()));
        });
        at(1600, () => {
            File.read("samples/rocket.svg", { encoding: "utf8" }, (err, text) => {
                if (err) return log("selftest : no sample");
                board.importSVG(text, { x: 860, y: 80 }, 260);
            });
        });
        at(2000, () => {
            const sun = board.shapes[0], star = board.shapes[board.shapes.length - 1];
            board.selection = new Set([board.shapes[1].id, board.shapes[7].id]);
            board.startMorph();
        });
        at(3300, () => log("screenshot : morph"));
        at(4200, () => { board.stopAnimations(); board.selection.clear(); board.startDraw(); });
        at(5300, () => log("screenshot : draw"));
        at(7000, () => {
            log("frames", JSON.stringify(document.getFrameStats()));
            log("selftest done");
        });
    }

    /* N shapes spinning for 6 s : frames per second and time of the paint */
    function benchmark(board, count) {
        board.stress(count);
        board.toggleSpin();
        const s0 = document.getFrameStats();
        const paints = [];
        const sample = setInterval(() => paints.push(board.perf.paint), 100);
        setTimeout(() => {
            clearInterval(sample);
            const s1 = document.getFrameStats();
            const avg = paints.reduce((a, b) => a + b, 0) / paints.length;
            log("benchmark :", board.shapes.length, "shapes,", Math.round(board.perf.fps), "fps (rAF),",
                "paint (JS) avg", avg.toFixed(2), "ms,", "frames", JSON.stringify(s0), "->", JSON.stringify(s1));
            board.toggleSpin();
        }, 6000);
    }

    /* }}} */
}
