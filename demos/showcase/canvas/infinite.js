/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Infinite : an infinite canvas (whiteboard / design tool).

    <ui-inf-board> paints the shapes itself (one canvas, culled by a grid, simpler
    drawings when they are small) and holds the live widgets : real elements of the
    UI kit in a world container whose native transform (scale, translate) is the
    camera. The selection, the handles and the guides are painted by a layer above
    the widgets (<ui-inf-overlay>, no mouse).

    World coordinates : screen = world * zoom + camera.
*/
{
    const ZMIN = 0.02, ZMAX = 64;
    const CELL = 512;
    const HANDLE = 8, ROT_GAP = 26;
    const SNAP = 6;
    const now = () => (typeof performance != "undefined" && performance.now) ? performance.now() : Date.now();

    const COLORS = ["#334155", "#2563eb", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#fde68a", "#f8fafc"];
    const STICKY = ["#fde68a", "#fbcfe8", "#bfdbfe", "#bbf7d0", "#fed7aa"];
    const keys = { shift: false, ctrl: false, space: false };
    window.on("keydown", (e) => {
        if (e.keyCode == 16) keys.shift = true;
        if (e.keyCode == 17) keys.ctrl = true;
    });
    window.on("keyup", (e) => {
        if (e.keyCode == 16) keys.shift = false;
        if (e.keyCode == 17) keys.ctrl = false;
        if (e.keyCode == 32) keys.space = false;
    });

    /* {{{ Geometry */

    const rot = (x, y, a) => {
        const c = Math.cos(a), s = Math.sin(a);
        return [x * c - y * s, x * s + y * c];
    };

    /* The bounding box of a shape (its rotation included) : [x0, y0, x1, y1] */
    function aabb(s) {
        if (!s.rot) return [s.x, s.y, s.x + s.w, s.y + s.h];
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        const [ax, ay] = rot(s.w / 2, s.h / 2, s.rot), [bx, by] = rot(s.w / 2, -s.h / 2, s.rot);
        const ex = Math.max(Math.abs(ax), Math.abs(bx)), ey = Math.max(Math.abs(ay), Math.abs(by));
        return [cx - ex, cy - ey, cx + ex, cy + ey];
    }

    function unionBox(list) {
        let b = null;
        for (const s of list) {
            const a = s.type == "arrow" ? s._box : aabb(s);
            if (!a) continue;
            if (!b) b = a.slice();
            else { b[0] = Math.min(b[0], a[0]); b[1] = Math.min(b[1], a[1]); b[2] = Math.max(b[2], a[2]); b[3] = Math.max(b[3], a[3]); }
        }
        return b;
    }

    /* The point of the border of |s| on the way from its center to (px, py) */
    function borderPoint(s, px, py) {
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        let [dx, dy] = rot(px - cx, py - cy, -(s.rot || 0));
        const len = Math.hypot(dx, dy) || 1;
        let t;
        if (s.type == "ellipse") {
            const a = s.w / 2, b = s.h / 2;
            t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
        } else {
            t = Math.min(Math.abs((s.w / 2) / (dx || 1e-9)), Math.abs((s.h / 2) / (dy || 1e-9)));
        }
        t = Math.min(t, 1);
        const [rx, ry] = rot(dx * t, dy * t, s.rot || 0);
        return [cx + rx + (rx / len) * 0, cy + ry];
    }

    function segDist(px, py, ax, ay, bx, by) {
        const dx = bx - ax, dy = by - ay;
        const l = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l));
        return Math.hypot(px - ax - t * dx, py - ay - t * dy);
    }

    /* An ellipse as 4 curves (the canvas has no ellipse()) */
    function ellipsePath(ctx, x, y, w, h) {
        const k = 0.5522848, ox = w / 2 * k, oy = h / 2 * k, xm = x + w / 2, ym = y + h / 2, xe = x + w, ye = y + h;
        ctx.moveTo(x, ym);
        ctx.bezierCurveTo(x, ym - oy, xm - ox, y, xm, y);
        ctx.bezierCurveTo(xm + ox, y, xe, ym - oy, xe, ym);
        ctx.bezierCurveTo(xe, ym + oy, xm + ox, ye, xm, ye);
        ctx.bezierCurveTo(xm - ox, ye, x, ym + oy, x, ym);
    }

    /* Smoothed points of a stroke : moving average, then points too close dropped */
    function smoothStroke(pts) {
        if (pts.length < 3) return pts.slice();
        const out = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
            const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
            out.push([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4]);
        }
        out.push(pts[pts.length - 1]);
        return out;
    }

    /* }}} */
    /* {{{ Widgets : live components of the kit on the board */

    const WIDGETS = {
        button: { w: 220, h: 104, label: "Button" },
        switch: { w: 240, h: 92, label: "Switch" },
        card:   { w: 330, h: 300, label: "Card" },
        slider: { w: 260, h: 92, label: "Slider" }
    };

    class WidgetFrame extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute";
            this.style.flexDirection = "column";
            this.style.alignItems = "center";
            this.style.justifyContent = "center";
            this.style.paddingTop = 24;
            this.style.overflow = false;
            this.originX = 0.5;
            this.originY = 0.5;
            this.shape = null;
            this.board = null;
        }

        cursorStyle() { return "move"; }

        onPointerDown(e) {
            this.board.widgetDown(this.shape, e);
        }
        onPointerMove(dx, dy, e) {
            this.board.widgetMove(dx, dy, e);
        }
        onPointerUp(dx, dy, e) {
            this.board.widgetUp(e);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = "#18181b";
            ctx.fillRect(0, 0, w, h, 10);
            ctx.strokeStyle = "#3f3f46";
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 10);
            ctx.fillStyle = "#27272a";
            ctx.fillRect(1, 1, w - 2, 23, 9);
            ctx.fillRect(1, 12, w - 2, 12);
            /* A grip and the name */
            ctx.fillStyle = "#71717a";
            for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) ctx.fillRect(10 + j * 4, 7 + i * 4, 2, 2);
            UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#a1a1aa";
            ctx.fillText(this.shape ? WIDGETS[this.shape.kind].label + "  ·  live" : "", 24, 12.5);
        }
    }
    UI.define("inf-widget", WidgetFrame);

    /* The live content of a widget */
    function makeWidget(kind) {
        const Elements = require("Elements");
        if (kind == "button") {
            let n = 0;
            const b = UI.create("button", {}, "Clicked 0 times");
            b.on("press", () => { n++; b.label = "Clicked " + n + (n == 1 ? " time" : " times"); });
            return b;
        }
        if (kind == "switch") {
            return UI.create("switch", { checked: true }, "Live switch");
        }
        if (kind == "slider") {
            const s = UI.create("slider", { value: 40 });
            s.style.width = 200;
            return s;
        }
        const card = UI.create("card", {});
        card.style.width = 296;
        card.style.paddingBottom = 18;
        card.add(UI.create("card-header", { title: "Release checklist", description: "Live components on the board" }));
        const body = new Elements.section({});
        Object.assign(body.style, { flexDirection: "column", paddingLeft: 24, paddingRight: 24, gap: 12 });
        body.add(UI.create("switch", { checked: false }, "Notes written"));
        body.add(UI.create("switch", { checked: true }, "Tests green"));
        const row = new Elements.section({});
        Object.assign(row.style, { flexDirection: "row", gap: 8, height: 34 });
        row.add(UI.create("button", { size: "sm" }, "Ship it"));
        row.add(UI.create("button", { size: "sm", variant: "outline" }, "Later"));
        body.add(row);
        card.add(body);
        return card;
    }

    /* }}} */
    /* {{{ The board */

    class Board extends UI.Component {
        get focusable() { return true; }
        get acceptsText() { return !!this.editing; }
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute";
            this.style.left = 0;
            this.style.top = 0;
            this.style.width = "100%";
            this.style.height = "100%";
            this.shapes = [];
            this.byId = new Map();
            this.nextId = 1;
            this.grid = new Map();
            this.cam = { x: 0, y: 0, z: 1 };
            this.target = null;          /* the zoom animation */
            this.tool = "select";
            this.selection = new Set();
            this.snap = true;
            this.undoStack = [];
            this.redoStack = [];
            this.guides = [];
            this.editing = null;
            this.mode = null;
            this.paintTime = 0;
            this.drawn = 0;
            this._mouse = { x: 0, y: 0 };
            this._orderDirty = true;

            this.scrollableX = true;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                this.wheel(e.relX || 0, e.relY || 0, e);
            });
            this.on("mousemove", (e) => {
                this._mouse = { x: e.x, y: e.y };
            });

            /* The world of the widgets : its transform is the camera */
            const Elements = require("Elements");
            this.world = new Elements.element({});
            this.world.style.position = "absolute";
            this.world.style.left = 0;
            this.world.style.top = 0;
            this.world.style.width = 1;
            this.world.style.height = 1;
            this.world.originX = 0;
            this.world.originY = 0;
            this.world.pointerEvents = false;
            this.add(this.world);

            this.overlay = new UI.InfOverlay({});
            this.overlay.board = this;
            this.add(this.overlay);
        }

        /* {{{ Camera */

        toWorld(sx, sy) {
            const d = this.origin();
            return [(sx - d.x - this.cam.x) / this.cam.z, (sy - d.y - this.cam.y) / this.cam.z];
        }

        origin() {
            const d = this.getDimensions();
            return { x: d.aleft || 0, y: d.atop || 0, w: d.width || 1, h: d.height || 1 };
        }

        setCamera(x, y, z) {
            this.cam = { x, y, z };
            const o = this.origin();
            this.world.scale = z;
            this.world.translateX = o.x + x;
            this.world.translateY = o.y + y;
            this.requestPaint();
            this.overlay.requestPaint();
            this.emit("camera", { zoom: z });
        }

        /* Zoom by |k| around the window point (sx, sy) : animated */
        zoomAt(k, sx, sy, animate = true) {
            const base = this.target ? this.target.z : this.cam.z;
            const z = Math.max(ZMIN, Math.min(ZMAX, base * k));
            const o = this.origin();
            const [wx, wy] = this.toWorld(sx, sy);
            if (!animate) {
                this.target = null;
                return this.setCamera(sx - o.x - wx * z, sy - o.y - wy * z, z);
            }
            this.target = { z, sx, sy, wx, wy };
            this.animate();
        }

        animate() {
            if (this._raf) return;
            const step = () => {
                this._raf = null;
                const t = this.target;
                if (!t) return;
                const o = this.origin();
                let z = this.cam.z * Math.pow(t.z / this.cam.z, 0.35);
                if (Math.abs(Math.log(z / t.z)) < 0.002) z = t.z;
                if (t.cx !== undefined) {
                    /* A move of the camera (fit, minimap) */
                    const k = z == t.z ? 1 : 0.3;
                    const x = this.cam.x + (t.cx - this.cam.x) * k, y = this.cam.y + (t.cy - this.cam.y) * k;
                    this.setCamera(x, y, z == t.z ? t.z : this.cam.z + (t.z - this.cam.z) * 0.3);
                    if (Math.abs(this.cam.x - t.cx) < 0.5 && Math.abs(this.cam.y - t.cy) < 0.5 && Math.abs(this.cam.z - t.z) < 1e-4) {
                        this.setCamera(t.cx, t.cy, t.z);
                        this.target = null;
                        return;
                    }
                } else {
                    this.setCamera(t.sx - o.x - t.wx * z, t.sy - o.y - t.wy * z, z);
                    if (z == t.z) {
                        this.target = null;
                        return;
                    }
                }
                this._raf = requestAnimationFrame(step);
            };
            this._raf = requestAnimationFrame(step);
        }

        /* The camera that shows the world box |b| */
        frame(b, animate = true, pad = 0.9) {
            const o = this.origin();
            const bw = Math.max(1, b[2] - b[0]), bh = Math.max(1, b[3] - b[1]);
            const z = Math.max(ZMIN, Math.min(ZMAX, Math.min(o.w / bw, (o.h - 60) / bh) * pad));
            const cx = o.w / 2 - (b[0] + bw / 2) * z, cy = (o.h + 40) / 2 - (b[1] + bh / 2) * z;
            if (!animate) {
                this.target = null;
                return this.setCamera(cx, cy, z);
            }
            this.target = { z, cx, cy };
            this.animate();
        }

        fit(animate = true) {
            const b = unionBox(this.shapes);
            if (b) this.frame(b, animate);
        }

        wheel(dx, dy, e) {
            if (keys.ctrl || (e && e.ctrlKey)) {
                const p = e && e.x !== undefined ? e : this._mouse;
                this.zoomAt(Math.exp(-dy * 0.0025), p.x, p.y);
            } else {
                if (keys.shift && !dx) { dx = dy; dy = 0; }
                this.target = null;
                this.setCamera(this.cam.x - dx, this.cam.y - dy, this.cam.z);
            }
        }

        /* }}} */
        /* {{{ Model */

        cellsOf(s) {
            const b = aabb(s);
            return [Math.floor(b[0] / CELL), Math.floor(b[1] / CELL), Math.floor(b[2] / CELL), Math.floor(b[3] / CELL)];
        }

        index(s) {
            if (s.type == "arrow") return;
            const [x0, y0, x1, y1] = this.cellsOf(s);
            s._cells = [];
            if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) {
                /* Huge : in a list of its own */
                s._cells.push("big");
            } else {
                for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) s._cells.push(x + "," + y);
            }
            for (const k of s._cells) {
                let c = this.grid.get(k);
                if (!c) this.grid.set(k, c = new Set());
                c.add(s);
            }
        }

        unindex(s) {
            if (!s._cells) return;
            for (const k of s._cells) {
                const c = this.grid.get(k);
                if (c) { c.delete(s); if (!c.size) this.grid.delete(k); }
            }
            s._cells = null;
        }

        moved(s) {
            this._version = (this._version || 0) + 1;
            this.unindex(s);
            this.index(s);
            if (s.el) this.placeWidget(s);
        }

        /* The shapes whose box meets the world box [x0, y0, x1, y1], in their order */
        query(x0, y0, x1, y1) {
            const out = new Set();
            const cx0 = Math.floor(x0 / CELL), cy0 = Math.floor(y0 / CELL), cx1 = Math.floor(x1 / CELL), cy1 = Math.floor(y1 / CELL);
            if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > this.grid.size) {
                for (const c of this.grid.values()) for (const s of c) out.add(s);
            } else {
                for (let x = cx0; x <= cx1; x++) for (let y = cy0; y <= cy1; y++) {
                    const c = this.grid.get(x + "," + y);
                    if (c) for (const s of c) out.add(s);
                }
                const big = this.grid.get("big");
                if (big) for (const s of big) out.add(s);
            }
            const list = [];
            for (const s of out) {
                const b = aabb(s);
                if (b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1) list.push(s);
            }
            this.order();
            list.sort((a, b) => a._z - b._z);
            return list;
        }

        order() {
            if (this._orderDirty) {
                this.shapes.forEach((s, i) => { s._z = i; });
                this._orderDirty = false;
            }
        }

        viewBox(margin = 0) {
            const o = this.origin();
            const [x0, y0] = this.toWorld(o.x - margin, o.y - margin);
            const [x1, y1] = this.toWorld(o.x + o.w + margin, o.y + o.h + margin);
            return [x0, y0, x1, y1];
        }

        create(props) {
            const s = Object.assign({ id: this.nextId++, x: 0, y: 0, w: 100, h: 100, rot: 0 }, props);
            return s;
        }

        /* Adds the shapes (at |at| : their indexes, for the undo) */
        insert(list, at) {
            list.forEach((s, i) => {
                if (at && at[i] !== undefined) this.shapes.splice(at[i], 0, s);
                else this.shapes.push(s);
                this.byId.set(s.id, s);
                this.index(s);
                if (s.type == "widget") this.mountWidget(s);
            });
            this._orderDirty = true;
            this.changed();
        }

        removeShapes(list) {
            const set = new Set(list);
            this.order();
            const at = list.map((s) => s._z);
            this.shapes = this.shapes.filter((s) => !set.has(s));
            for (const s of list) {
                this.byId.delete(s.id);
                this.unindex(s);
                this.selection.delete(s);
                if (s.el) {
                    s.el.removeFromParent();
                    s.el = null;
                }
            }
            this._orderDirty = true;
            this.changed();
            return at;
        }

        changed() {
            this._version = (this._version || 0) + 1;
            this.requestPaint();
            this.overlay.requestPaint();
            this.emit("shapes", { count: this.shapes.length });
        }

        /* }}} */
        /* {{{ Widgets */

        mountWidget(s) {
            const f = new UI.InfWidget({});
            f.shape = s;
            f.board = this;
            f.add(makeWidget(s.kind));
            s.el = f;
            this.world.add(f);
            this.placeWidget(s);
        }

        placeWidget(s) {
            const f = s.el;
            f.style.left = s.x;
            f.style.top = s.y;
            f.style.width = s.w;
            f.style.height = s.h;
            f.rotate = (s.rot || 0) * 180 / Math.PI;
        }

        addWidget(kind, wx, wy) {
            const d = WIDGETS[kind];
            if (wx === undefined) {
                const v = this.viewBox();
                wx = (v[0] + v[2]) / 2;
                wy = (v[1] + v[3]) / 2;
            }
            const s = this.create({ type: "widget", kind, x: wx - d.w / 2, y: wy - d.h / 2, w: d.w, h: d.h });
            this.insert([s]);
            this.record({ type: "add", list: [s] });
            this.select([s]);
            return s;
        }

        widgetDown(s, e) {
            UI.focus(this);
            if (this.tool != "select") this.setTool("select");
            this.pointerDown(e, s);
        }
        widgetMove(dx, dy, e) { this.onPointerMove(dx, dy, e); }
        widgetUp(e) { this.onPointerUp(0, 0, e); }

        /* }}} */
        /* {{{ History : operations that know how to go back */

        record(op) {
            this.undoStack.push(op);
            if (this.undoStack.length > 200) this.undoStack.shift();
            this.redoStack = [];
            this.emit("history", {});
        }

        apply(op, back) {
            if (op.type == "add") {
                if (back) op.at = this.removeShapes(op.list);
                else this.insert(op.list, op.at);
            } else if (op.type == "remove") {
                if (back) this.insert(op.list, op.at);
                else op.at = this.removeShapes(op.list);
            } else if (op.type == "change") {
                for (const c of op.changes) {
                    Object.assign(c.s, back ? c.before : c.after);
                    c.s._wrap = null;
                    if (this.byId.has(c.s.id)) this.moved(c.s);
                }
                this.changed();
            } else if (op.type == "order") {
                this.shapes = (back ? op.before : op.after).slice();
                this._orderDirty = true;
                this.restackWidgets();
                this.changed();
            }
        }

        undo() {
            const op = this.undoStack.pop();
            if (!op) return;
            this.finishEdit();
            this.apply(op, true);
            this.redoStack.push(op);
            this.selection = new Set([...this.selection].filter((s) => this.byId.has(s.id)));
            this.emit("history", {});
        }

        redo() {
            const op = this.redoStack.pop();
            if (!op) return;
            this.apply(op, false);
            this.undoStack.push(op);
            this.emit("history", {});
        }

        static snapshot(s) {
            const o = { x: s.x, y: s.y, w: s.w, h: s.h, rot: s.rot };
            if (s.text !== undefined) o.text = s.text;
            if (s.fill !== undefined) o.fill = s.fill;
            if (s.fontSize !== undefined) o.fontSize = s.fontSize;
            return o;
        }

        /* Records the changes of |list| made by |fn| */
        change(list, fn) {
            const before = list.map((s) => Board.snapshot(s));
            fn();
            const changes = list.map((s, i) => ({ s, before: before[i], after: Board.snapshot(s) }));
            this.record({ type: "change", changes });
            for (const s of list) { s._wrap = null; this.moved(s); }
            this.changed();
        }

        /* }}} */
        /* {{{ Selection, alignment, order */

        select(list, add = false) {
            if (!add) this.selection.clear();
            for (const s of list) this.selection.add(s);
            this.overlay.requestPaint();
            this.emit("selection", { count: this.selection.size });
        }

        selected() {
            this.order();
            return [...this.selection].filter((s) => this.byId.has(s.id)).sort((a, b) => a._z - b._z);
        }

        align(how) {
            const list = this.selected().filter((s) => s.type != "arrow");
            if (list.length < 2) return;
            const b = unionBox(list);
            this.change(list, () => {
                for (const s of list) {
                    const a = aabb(s);
                    if (how == "left") s.x += b[0] - a[0];
                    if (how == "right") s.x += b[2] - a[2];
                    if (how == "center") s.x += (b[0] + b[2]) / 2 - (a[0] + a[2]) / 2;
                    if (how == "top") s.y += b[1] - a[1];
                    if (how == "bottom") s.y += b[3] - a[3];
                    if (how == "middle") s.y += (b[1] + b[3]) / 2 - (a[1] + a[3]) / 2;
                }
            });
        }

        /* front, back, forward, backward */
        arrange(how) {
            const sel = this.selection;
            if (!sel.size) return;
            const before = this.shapes.slice();
            let after;
            if (how == "front") after = this.shapes.filter((s) => !sel.has(s)).concat(this.selected());
            else if (how == "back") after = this.selected().concat(this.shapes.filter((s) => !sel.has(s)));
            else {
                after = this.shapes.slice();
                const up = how == "forward";
                const idx = after.map((s, i) => sel.has(s) ? i : -1).filter((i) => i >= 0);
                if (up) idx.reverse();
                for (const i of idx) {
                    const j = up ? i + 1 : i - 1;
                    if (j < 0 || j >= after.length || sel.has(after[j])) continue;
                    [after[i], after[j]] = [after[j], after[i]];
                }
            }
            const op = { type: "order", before, after };
            this.apply(op, false);
            this.record(op);
        }

        /* The widgets follow the order of the shapes */
        restackWidgets() {
            for (const s of this.shapes) {
                if (s.el) {
                    s.el.removeFromParent();
                    this.world.add(s.el);
                }
            }
        }

        deleteSelection() {
            const list = this.selected();
            if (!list.length) return;
            /* The arrows attached to them go too */
            const ids = new Set(list.map((s) => s.id));
            for (const s of this.shapes) {
                if (s.type == "arrow" && (ids.has(s.from && s.from.id) || ids.has(s.to && s.to.id)) && !this.selection.has(s)) list.push(s);
            }
            const op = { type: "remove", list };
            this.apply(op, false);
            this.record(op);
        }

        duplicate() {
            const list = this.selected().filter((s) => s.type != "arrow");
            if (!list.length) return;
            const copies = list.map((s) => {
                const c = Object.assign({}, s, { id: this.nextId++, x: s.x + 24, y: s.y + 24, el: null, _cells: null, _wrap: null });
                if (s.points) c.points = s.points.map((p) => p.slice());
                return c;
            });
            this.insert(copies);
            this.record({ type: "add", list: copies });
            this.select(copies);
        }

        setFill(color) {
            const list = this.selected().filter((s) => s.type != "widget");
            if (!list.length) return;
            this.change(list, () => list.forEach((s) => { s.fill = color; }));
        }

        /* }}} */
        /* {{{ Hit tests */

        hit(wx, wy) {
            const tol = 6 / this.cam.z;
            /* The arrows first, they are above */
            for (let i = this.shapes.length - 1; i >= 0 && i >= this.shapes.length - 2000; i--) {
                const s = this.shapes[i];
                if (s.type == "arrow" && s._line) {
                    const [ax, ay, bx, by] = s._line;
                    if (segDist(wx, wy, ax, ay, bx, by) < tol) return s;
                }
            }
            const list = this.query(wx - tol, wy - tol, wx + tol, wy + tol);
            for (let i = list.length - 1; i >= 0; i--) {
                const s = list[i];
                const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
                const [lx, ly] = rot(wx - cx, wy - cy, -(s.rot || 0));
                if (Math.abs(lx) > s.w / 2 + tol || Math.abs(ly) > s.h / 2 + tol) continue;
                if (s.type == "ellipse") {
                    if ((lx * lx) / ((s.w / 2 + tol) ** 2) + (ly * ly) / ((s.h / 2 + tol) ** 2) > 1) continue;
                } else if (s.type == "pen") {
                    let near = false;
                    const p = s.points;
                    for (let j = 1; j < p.length && !near; j++) {
                        near = segDist(lx + s.w / 2, ly + s.h / 2, p[j - 1][0] * s.w, p[j - 1][1] * s.h, p[j][0] * s.w, p[j][1] * s.h) < tol + s.width;
                    }
                    if (!near) continue;
                }
                return s;
            }
            return null;
        }

        /* The frame of the selection : { cx, cy, w, h, rot, single } in world units */
        selectionFrame() {
            /* The arrows have no frame : they follow their shapes */
            const list = this.selected().filter((s) => s.type != "arrow");
            if (!list.length) return null;
            if (list.length == 1) {
                const s = list[0];
                return { cx: s.x + s.w / 2, cy: s.y + s.h / 2, w: s.w, h: s.h, rot: s.rot || 0, single: s };
            }
            const b = unionBox(list);
            if (!b) return null;
            return { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, w: b[2] - b[0], h: b[3] - b[1], rot: 0 };
        }

        /* The handles on screen : [{ kind : "resize" (sx, sy) or "rotate", x, y }] */
        handles() {
            const f = this.selectionFrame();
            if (!f || (f.single && f.single.type == "arrow")) return [];
            const o = this.origin(), z = this.cam.z;
            const out = [];
            const at = (lx, ly) => {
                const [rx, ry] = rot(lx * z, ly * z, f.rot);
                return [o.x + this.cam.x + f.cx * z + rx, o.y + this.cam.y + f.cy * z + ry];
            };
            for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
                if (!sx && !sy) continue;
                const [x, y] = at(sx * f.w / 2, sy * f.h / 2);
                out.push({ kind: "resize", sx, sy, x, y });
            }
            const [x, y] = at(0, -f.h / 2 - ROT_GAP / z);
            out.push({ kind: "rotate", x, y });
            return out;
        }

        /* }}} */
        /* {{{ Tools and the mouse */

        setTool(tool) {
            this.finishEdit();
            this.tool = tool;
            this.style.cursor = tool == "select" ? "default" : "crosshair";
            this.emit("tool", { tool });
        }

        onPointerDown(e) {
            this.pointerDown(e, null);
        }

        pointerDown(e, widgetShape) {
            const sx = e.x, sy = e.y;
            const [wx, wy] = this.toWorld(sx, sy);
            this._down = { sx, sy, wx, wy };
            this.target = null;
            this.guides = [];
            const shift = keys.shift || !!e.shiftKey;
            const t = now();
            const dbl = t - (this._lastDown || 0) < 400 && Math.hypot(sx - this._lastX, sy - this._lastY) < 5;
            this._lastDown = t; this._lastX = sx; this._lastY = sy;

            if (e.which == 2 || keys.space || this.tool == "hand") {
                this.mode = { kind: "pan", cam: Object.assign({}, this.cam) };
                return;
            }
            if (this.editing) this.finishEdit();

            if (this.tool == "select" || widgetShape) {
                /* Handles */
                if (!widgetShape) {
                    for (const h of this.handles()) {
                        if (Math.abs(sx - h.x) <= HANDLE && Math.abs(sy - h.y) <= HANDLE) {
                            return this.beginTransform(h, wx, wy);
                        }
                    }
                }
                const s = widgetShape || this.hit(wx, wy);
                if (s && dbl && (s.type == "text" || s.type == "sticky")) {
                    return this.edit(s);
                }
                if (s) {
                    if (shift) {
                        this.selection.has(s) ? this.selection.delete(s) : this.selection.add(s);
                        this.select([], true);
                    } else if (!this.selection.has(s)) {
                        this.select([s]);
                    }
                    if (this.selection.has(s)) this.beginMove(wx, wy);
                    return;
                }
                if (!shift) this.select([]);
                this.mode = { kind: "box", wx, wy, x2: wx, y2: wy, base: shift ? new Set(this.selection) : new Set() };
                return;
            }

            const tool = this.tool;
            if (tool == "pen") {
                this.mode = { kind: "pen", pts: [[wx, wy]], last: [wx, wy] };
                return;
            }
            if (tool == "arrow") {
                const from = this.hit(wx, wy);
                this.mode = { kind: "arrow", from: from && from.type != "arrow" ? from : null, wx, wy, x2: wx, y2: wy };
                return;
            }
            this.mode = { kind: "create", tool, wx, wy, x2: wx, y2: wy };
        }

        beginMove(wx, wy) {
            const list = this.selected();
            this.mode = {
                kind: "move", list, start: list.map((s) => Board.snapshot(s)), moved: false,
                box: unionBox(list.filter((s) => s.type != "arrow")),
                candidates: null
            };
        }

        beginTransform(h, wx, wy) {
            const list = this.selected();
            const f = this.selectionFrame();
            this.mode = { kind: h.kind, h, f, list, start: list.map((s) => Board.snapshot(s)), wx, wy };
        }

        onPointerMove(dx, dy, e) {
            const m = this.mode;
            if (!m || !this._down) return;
            const sx = this._down.sx + dx, sy = this._down.sy + dy;
            const [wx, wy] = this.toWorld(sx, sy);
            const z = this.cam.z;
            const shift = keys.shift || (e && !!e.shiftKey);

            if (m.kind == "pan") {
                return this.setCamera(m.cam.x + dx, m.cam.y + dy, m.cam.z);
            }
            if (m.kind == "box" || m.kind == "create" || m.kind == "arrow") {
                m.x2 = wx; m.y2 = wy;
                if (m.kind == "box") {
                    const x0 = Math.min(m.wx, wx), y0 = Math.min(m.wy, wy), x1 = Math.max(m.wx, wx), y1 = Math.max(m.wy, wy);
                    this.selection = new Set(m.base);
                    for (const s of this.query(x0, y0, x1, y1)) this.selection.add(s);
                    for (const s of this.shapes) {
                        if (s.type == "arrow" && s._box && s._box[0] >= x0 && s._box[2] <= x1 && s._box[1] >= y0 && s._box[3] <= y1) this.selection.add(s);
                    }
                }
                if (m.kind == "arrow") m.hover = this.hit(wx, wy);
                return this.overlay.requestPaint();
            }
            if (m.kind == "pen") {
                /* Streamline : the pen follows the pointer with some delay */
                const k = 0.45;
                const p = [m.last[0] + (wx - m.last[0]) * (1 - k), m.last[1] + (wy - m.last[1]) * (1 - k)];
                if (Math.hypot(p[0] - m.last[0], p[1] - m.last[1]) * z > 1.5) {
                    m.pts.push(p);
                    m.last = p;
                }
                return this.overlay.requestPaint();
            }
            if (m.kind == "move") {
                let ddx = wx - this._down.wx, ddy = wy - this._down.wy;
                if (!m.moved && Math.hypot(dx, dy) < 3) return;
                m.moved = true;
                this.guides = [];
                if (this.snap && m.box && !shift) {
                    [ddx, ddy] = this.snapMove(m, ddx, ddy);
                }
                m.list.forEach((s, i) => {
                    if (s.type == "arrow") return;
                    s.x = m.start[i].x + ddx;
                    s.y = m.start[i].y + ddy;
                    this.moved(s);
                });
                this.requestPaint();
                return this.overlay.requestPaint();
            }
            if (m.kind == "resize") return this.resizeTo(m, wx, wy, shift);
            if (m.kind == "rotate") {
                const f = m.f;
                const a0 = Math.atan2(m.wy - f.cy, m.wx - f.cx);
                let d = Math.atan2(wy - f.cy, wx - f.cx) - a0;
                if (shift) {
                    const step = Math.PI / 12;
                    d = Math.round((f.rot + d) / step) * step - f.rot;
                }
                m.list.forEach((s, i) => {
                    const st = m.start[i];
                    if (s.type == "arrow") return;
                    const [rx, ry] = rot(st.x + st.w / 2 - f.cx, st.y + st.h / 2 - f.cy, d);
                    s.x = f.cx + rx - st.w / 2;
                    s.y = f.cy + ry - st.h / 2;
                    s.rot = (st.rot || 0) + d;
                    this.moved(s);
                });
                m.angle = Math.round(((f.rot + d) * 180 / Math.PI) % 360);
                this.requestPaint();
                return this.overlay.requestPaint();
            }
        }

        /* The guides : the edges and centers of the selection on the ones of the visible shapes */
        snapMove(m, ddx, ddy) {
            const tol = SNAP / this.cam.z;
            if (!m.candidates) {
                const v = this.viewBox();
                const sel = new Set(m.list);
                m.candidates = this.query(v[0], v[1], v[2], v[3]).filter((s) => !sel.has(s)).slice(-3000).map(aabb);
            }
            const b = m.box;
            const xs = [b[0] + ddx, (b[0] + b[2]) / 2 + ddx, b[2] + ddx];
            const ys = [b[1] + ddy, (b[1] + b[3]) / 2 + ddy, b[3] + ddy];
            let bx = null, by = null;
            for (const c of m.candidates) {
                const cxs = [c[0], (c[0] + c[2]) / 2, c[2]], cys = [c[1], (c[1] + c[3]) / 2, c[3]];
                for (const x of xs) for (const cx of cxs) {
                    const d = cx - x;
                    if (Math.abs(d) <= tol && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, x: cx, c };
                }
                for (const y of ys) for (const cy of cys) {
                    const d = cy - y;
                    if (Math.abs(d) <= tol && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, y: cy, c };
                }
            }
            if (bx) ddx += bx.d;
            if (by) ddy += by.d;
            const nb = [b[0] + ddx, b[1] + ddy, b[2] + ddx, b[3] + ddy];
            if (bx) this.guides.push({ x: bx.x, y0: Math.min(nb[1], bx.c[1]), y1: Math.max(nb[3], bx.c[3]) });
            if (by) this.guides.push({ y: by.y, x0: Math.min(nb[0], by.c[0]), x1: Math.max(nb[2], by.c[2]) });
            return [ddx, ddy];
        }

        resizeTo(m, wx, wy, keepRatio) {
            const f = m.f, h = m.h;
            /* The move of the pointer in the frame of the selection */
            const [lx, ly] = rot(wx - m.wx, wy - m.wy, -f.rot);
            let w = Math.max(4 / this.cam.z, f.w + h.sx * lx);
            let ht = Math.max(4 / this.cam.z, f.h + h.sy * ly);
            if (!h.sx) w = f.w;
            if (!h.sy) ht = f.h;
            if (keepRatio && h.sx && h.sy) {
                const k = Math.max(w / f.w, ht / f.h);
                w = f.w * k; ht = f.h * k;
            }
            /* The opposite side stays in place */
            const [ox, oy] = rot(h.sx * (w - f.w) / 2, h.sy * (ht - f.h) / 2, f.rot);
            const ncx = f.cx + ox, ncy = f.cy + oy;
            const kx = w / f.w, ky = ht / f.h;
            m.list.forEach((s, i) => {
                const st = m.start[i];
                if (s.type == "arrow") return;
                if (f.single) {
                    s.w = w; s.h = ht;
                    s.x = ncx - w / 2; s.y = ncy - ht / 2;
                    if (s.type == "text" && st.fontSize) s.fontSize = st.fontSize * ky;
                } else {
                    const scx = st.x + st.w / 2, scy = st.y + st.h / 2;
                    s.w = st.w * kx; s.h = st.h * ky;
                    s.x = ncx + (scx - f.cx) * kx - s.w / 2;
                    s.y = ncy + (scy - f.cy) * ky - s.h / 2;
                    if (s.type == "text" && st.fontSize) s.fontSize = st.fontSize * ky;
                }
                s._wrap = null;
                this.moved(s);
            });
            this.requestPaint();
            this.overlay.requestPaint();
        }

        onPointerUp(dx, dy, e) {
            const m = this.mode;
            this.mode = null;
            this.guides = [];
            if (!m) return;
            if (m.kind == "move" || m.kind == "resize" || m.kind == "rotate") {
                if (m.kind != "move" || m.moved) {
                    const changes = m.list.map((s, i) => ({ s, before: m.start[i], after: Board.snapshot(s) }));
                    this.record({ type: "change", changes });
                }
                this.changed();
                return;
            }
            if (m.kind == "pen") {
                if (m.pts.length < 2) return this.overlay.requestPaint();
                const pts = smoothStroke(smoothStroke(m.pts));
                let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
                for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
                const w = Math.max(x1 - x0, 1e-3), h = Math.max(y1 - y0, 1e-3);
                const s = this.create({
                    type: "pen", x: x0, y: y0, w, h, width: 3 / this.cam.z, fill: this.penColor || "#f472b6",
                    points: pts.map(([x, y]) => [(x - x0) / w, (y - y0) / h])
                });
                this.insert([s]);
                this.record({ type: "add", list: [s] });
                return;
            }
            if (m.kind == "arrow") {
                const to = this.hit(m.x2, m.y2);
                const s = this.create({
                    type: "arrow", fill: "#e4e4e7",
                    from: m.from ? { id: m.from.id } : { x: m.wx, y: m.wy },
                    to: to && to.type != "arrow" && to !== m.from ? { id: to.id } : { x: m.x2, y: m.y2 }
                });
                if (Math.hypot(m.x2 - m.wx, m.y2 - m.wy) * this.cam.z < 6 && !(s.to.id && s.from.id)) {
                    return this.overlay.requestPaint();
                }
                this.insert([s]);
                this.record({ type: "add", list: [s] });
                this.select([s]);
                this.setTool("select");
                return;
            }
            if (m.kind == "create") {
                const z = this.cam.z;
                const drag = Math.hypot(m.x2 - m.wx, m.y2 - m.wy) * z > 6;
                const DEF = { rect: [200, 130], ellipse: [160, 160], sticky: [220, 220], text: [240, 36] };
                const [dw, dh] = DEF[m.tool].map((v) => v / Math.max(z, 0.25));
                let x = Math.min(m.wx, m.x2), y = Math.min(m.wy, m.y2);
                let w = Math.abs(m.x2 - m.wx), h = Math.abs(m.y2 - m.wy);
                if (!drag) { x = m.wx - dw / 2; y = m.wy - dh / 2; w = dw; h = dh; }
                const props = { type: m.tool, x, y, w, h };
                if (m.tool == "rect") props.fill = COLORS[1];
                if (m.tool == "ellipse") props.fill = COLORS[2];
                if (m.tool == "sticky") { props.fill = STICKY[(this.nextId) % STICKY.length]; props.text = ""; }
                if (m.tool == "text") { props.fill = "#f4f4f5"; props.text = ""; props.fontSize = 24 / Math.max(z, 0.25); props.h = props.fontSize * 1.4; }
                const s = this.create(props);
                this.insert([s]);
                this.record({ type: "add", list: [s] });
                this.select([s]);
                this.setTool("select");
                if (s.type == "text" || s.type == "sticky") this.edit(s);
                return;
            }
            this.overlay.requestPaint();
        }

        /* }}} */
        /* {{{ Text editing (text and sticky notes) */

        edit(s) {
            this.editing = { s, before: Board.snapshot(s) };
            this.select([s]);
            UI.focus(this);
            this._blink = Date.now();
            this.requestPaint();
        }

        finishEdit() {
            const ed = this.editing;
            if (!ed) return;
            this.editing = null;
            const s = ed.s;
            if (s.type == "text" && !s.text.trim()) {
                /* An empty text is removed */
                this.removeShapes([s]);
                this.undoStack = this.undoStack.filter((op) => !(op.type == "add" && op.list.length == 1 && op.list[0] === s));
                return;
            }
            if (ed.before.text !== s.text) {
                this.record({ type: "change", changes: [{ s, before: ed.before, after: Board.snapshot(s) }] });
            }
            this.changed();
        }

        onText(text) {
            const ed = this.editing;
            if (!ed) return;
            ed.s.text += text;
            this.textChanged(ed.s);
        }

        textChanged(s) {
            s._wrap = null;
            if (s.type == "text") {
                /* A text grows with what is typed */
                const lines = String(s.text).split("\n");
                const fs = s.fontSize;
                const w = Math.max(...lines.map((l) => UI.measureText(l || " ", { fontSize: 24 }))) * fs / 24;
                s.w = Math.max(fs, w + fs * 0.2);
                s.h = lines.length * fs * 1.3 + fs * 0.1;
            }
            this.moved(s);
            this._blink = Date.now();
            this.requestPaint();
            this.overlay.requestPaint();
        }

        /* }}} */
        /* {{{ Keyboard */

        onKeyDown(e) {
            const k = e.keyCode, ctrl = !!(e.ctrlKey || keys.ctrl);
            if (this.editing) {
                const s = this.editing.s;
                if (k == 27 || (k == 13 && ctrl)) return this.finishEdit();
                if (k == 13) { s.text += "\n"; return this.textChanged(s); }
                if (k == 8) { s.text = ctrl ? s.text.replace(/\S*\s*$/, "") : s.text.slice(0, -1); return this.textChanged(s); }
                return;
            }
            if (k == 32) { keys.space = true; return; }
            if (ctrl) {
                switch (k) {
                    case 90: return e.shiftKey ? this.redo() : this.undo();
                    case 89: return this.redo();
                    case 65: return this.select(this.shapes.filter((s) => s.type != "widget" || true));
                    case 68: return this.duplicate();
                    case 48: return this.zoomAt(1 / this.cam.z, this.origin().x + this.origin().w / 2, this.origin().y + this.origin().h / 2);
                    case 187: case 61: case 107: return this.zoomAt(1.5, this.origin().x + this.origin().w / 2, this.origin().y + this.origin().h / 2);
                    case 189: case 173: case 109: return this.zoomAt(1 / 1.5, this.origin().x + this.origin().w / 2, this.origin().y + this.origin().h / 2);
                }
                return;
            }
            if (k == 46 || k == 8) return this.deleteSelection();
            if (k == 27) {
                if (this.tool != "select") return this.setTool("select");
                return this.select([]);
            }
            if (k >= 37 && k <= 40 && this.selection.size) {
                const step = (e.shiftKey || keys.shift ? 10 : 1) / Math.max(this.cam.z, 0.0001) * (this.cam.z < 1 ? 1 : 1);
                const list = this.selected().filter((s) => s.type != "arrow");
                return this.change(list, () => list.forEach((s) => {
                    s.x += k == 37 ? -step : k == 39 ? step : 0;
                    s.y += k == 38 ? -step : k == 40 ? step : 0;
                }));
            }
            if (k == 49 && (e.shiftKey || keys.shift)) return this.fit();
            const tools = { 86: "select", 72: "hand", 82: "rect", 79: "ellipse", 84: "text", 83: "sticky", 80: "pen", 65: "arrow" };
            if (tools[k]) this.setTool(tools[k]);
        }

        /* }}} */
        /* {{{ Paint */

        paint(ctx, w, h) {
            const t0 = now();
            const z = this.cam.z, cx = this.cam.x, cy = this.cam.y;
            ctx.fillStyle = "#0e0f13";
            ctx.fillRect(0, 0, w, h);
            this.paintGrid(ctx, w, h);

            const v = this.viewBox(4);
            if (this.useOverview(v)) {
                /* Far away : the image of the whole world, drawn again when it changes */
                const c = this.overview();
                const wb = c.box;
                ctx.drawImage(c.canvas, wb[0] * z + cx, wb[1] * z + cy, c.w / c.z * z, c.h / c.z * z);
                this.drawn = c.count;
                this.overviewUsed = true;
                /* What is being moved, above its old place in the image */
                if (this.mode && c.version != this._version) {
                    this.drawList(ctx, this.selected(), z, cx, cy);
                }
            } else {
                const list = this.query(v[0], v[1], v[2], v[3]);
                this.drawn = list.length;
                this.overviewUsed = false;
                this.drawList(ctx, list, z, cx, cy);
            }
            this.paintArrows(ctx, z, cx, cy, v);
            this.paintTime = now() - t0;
        }

        drawList(ctx, list, z, cx, cy) {
            /* Tiny shapes : rectangles batched by color */
            const tiny = new Map();
            for (const s of list) {
                if (s.type == "widget" || s.type == "arrow") continue;
                const sw = s.w * z, sh = s.h * z;
                if (sw < 3 && sh < 3) {
                    let a = tiny.get(s.fill);
                    if (!a) tiny.set(s.fill, a = []);
                    a.push(s.x * z + cx, s.y * z + cy, Math.max(sw, 1), Math.max(sh, 1));
                    continue;
                }
                this.drawShape(ctx, s, z, cx, cy);
            }
            for (const [color, a] of tiny) {
                ctx.fillStyle = color || "#64748b";
                for (let i = 0; i < a.length; i += 4) ctx.fillRect(a[i], a[i + 1], a[i + 2], a[i + 3]);
            }
        }

        /* The box of all the shapes (computed again when they change) */
        worldBox() {
            if (this._wbVersion !== this._version) {
                this._wb = unionBox(this.shapes.filter((s) => s.type != "arrow")) || [0, 0, 1, 1];
                this._wbVersion = this._version;
            }
            return this._wb;
        }

        /* Many shapes in view, small enough for an image of 2048 pixels at most */
        useOverview(v) {
            const n = this.shapes.length;
            if (n < 4000) return false;
            const wb = this.worldBox();
            const iw = Math.max(0, Math.min(v[2], wb[2]) - Math.max(v[0], wb[0]));
            const ih = Math.max(0, Math.min(v[3], wb[3]) - Math.max(v[1], wb[1]));
            const area = Math.max(1, (wb[2] - wb[0]) * (wb[3] - wb[1]));
            if (n * (iw * ih) / area < 5000) return false;
            const zc = Math.min(2048 / (wb[2] - wb[0]), 2048 / (wb[3] - wb[1]));
            return zc >= this.cam.z / 1.6;
        }

        overview() {
            let c = this._overview;
            const wb = this.worldBox();
            const fresh = c && c.version == this._version;
            const sharp = c && this.cam.z <= c.z * 1.6 && this.cam.z >= c.z / 4;
            if (fresh && sharp) return c;
            /* While something is dragged, the image is made again 4 times per second at most */
            if (c && sharp && this.mode && Date.now() - c.time < 250) {
                clearTimeout(this._ovTimer);
                this._ovTimer = setTimeout(() => this.requestPaint(), 260);
                return c;
            }
            const t0 = now();
            const zc = Math.min(this.cam.z * 1.25, 2048 / (wb[2] - wb[0]), 2048 / (wb[3] - wb[1]));
            const w = Math.max(1, Math.ceil((wb[2] - wb[0]) * zc) + 2), h = Math.max(1, Math.ceil((wb[3] - wb[1]) * zc) + 2);
            if (!c || c.w != w || c.h != h) {
                c = { canvas: new Canvas(w, h), w, h };
            }
            const ctx = c.canvas.getContext("2d");
            ctx.clearRect(0, 0, w, h);
            this.order();
            const list = this.shapes;
            this._clipH = h;
            this.drawList(ctx, list, zc, -wb[0] * zc + 1, -wb[1] * zc + 1);
            this._clipH = 0;
            Object.assign(c, { z: zc, box: [wb[0] - 1 / zc, wb[1] - 1 / zc], version: this._version, time: Date.now(), count: list.length });
            this._overview = c;
            this.overviewTime = now() - t0;
            return c;
        }

        paintGrid(ctx, w, h) {
            const z = this.cam.z;
            let step = 20;
            while (step * z < 14) step *= 5;
            while (step * z > 70) step /= 5;
            const major = step * 5;
            const lines = (st, color) => {
                const s = st * z;
                if (s < 6) return;
                ctx.beginPath();
                const ox = ((this.cam.x % s) + s) % s, oy = ((this.cam.y % s) + s) % s;
                for (let x = ox; x < w; x += s) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); }
                for (let y = oy; y < h; y += s) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); }
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.stroke();
            };
            lines(step, "rgba(255,255,255,0.035)");
            lines(major, "rgba(255,255,255,0.07)");
        }

        drawShape(ctx, s, z, cx, cy) {
            const sw = s.w * z, sh = s.h * z;
            const x = s.x * z + cx, y = s.y * z + cy;
            const rotated = !!s.rot;
            if (rotated) {
                ctx.save();
                ctx.translate(x + sw / 2, y + sh / 2);
                ctx.rotate(s.rot);
                ctx.translate(-(x + sw / 2), -(y + sh / 2));
            }
            const small = sw < 14 || sh < 14;
            switch (s.type) {
                case "rect":
                    ctx.fillStyle = s.fill;
                    ctx.fillRect(x, y, sw, sh, small ? 0 : Math.min(8 * z, sw / 4, sh / 4));
                    break;
                case "ellipse":
                    ctx.fillStyle = s.fill;
                    if (small) ctx.fillRect(x, y, sw, sh, Math.min(sw, sh) / 2);
                    else { ctx.beginPath(); ellipsePath(ctx, x, y, sw, sh); ctx.fill(); }
                    break;
                case "sticky":
                    if (!small) {
                        ctx.fillStyle = "rgba(0,0,0,0.35)";
                        ctx.fillRect(x + 3 * z, y + 5 * z, sw, sh, 3 * z);
                    }
                    ctx.fillStyle = s.fill;
                    ctx.fillRect(x, y, sw, sh, small ? 0 : 3 * z);
                    this.drawText(ctx, s, x + 18 * z, y + 18 * z, sw - 36 * z, 18, "#1c1917", z);
                    break;
                case "text":
                    this.drawText(ctx, s, x, y, 1e9, s.fontSize, s.fill, z);
                    break;
                case "pen": {
                    const p = s.points;
                    ctx.beginPath();
                    ctx.moveTo(x + p[0][0] * sw, y + p[0][1] * sh);
                    for (let i = 1; i < p.length - 1; i++) {
                        const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
                        ctx.quadraticCurveTo(x + p[i][0] * sw, y + p[i][1] * sh, x + mx * sw, y + my * sh);
                    }
                    const l = p[p.length - 1];
                    ctx.lineTo(x + l[0] * sw, y + l[1] * sh);
                    ctx.strokeStyle = s.fill;
                    ctx.lineWidth = Math.max(1, s.width * z);
                    ctx.lineCap = "round";
                    ctx.lineJoin = "round";
                    ctx.stroke();
                    break;
                }
            }
            /* The caret of the text being edited */
            if (this.editing && this.editing.s === s && this.focused) {
                const c = s._caret;
                if (c && Math.floor((Date.now() - this._blink) / 530) % 2 == 0) {
                    ctx.fillStyle = s.type == "sticky" ? "#1c1917" : "#f97316";
                    ctx.fillRect(c[0], c[1], Math.max(1.5, 2 * Math.min(z, 1)), c[2]);
                }
                clearTimeout(this._blinkTimer);
                this._blinkTimer = setTimeout(() => this.requestPaint(), 530 - (Date.now() - this._blink) % 530 + 5);
            }
            if (rotated) ctx.restore();
        }

        /* The text of |s| at the world font size |fs| : wrapped in |width| (screen px) */
        drawText(ctx, s, x, y, width, fs, color, z) {
            const px = fs * z;
            const lh = fs * 1.3 * z;
            const key = s.text + "|" + Math.round(width / z) + "|" + fs;
            if (!s._wrap || s._wrap.key != key) {
                const lines = width > 1e8 ? String(s.text).split("\n")
                    : UI.wrapText(s.text || "", Math.max(10, width / z * 24 / fs), { fontSize: 24 });
                s._wrap = { key, lines };
            }
            const lines = s._wrap.lines;
            const editing = this.editing && this.editing.s === s;
            if (px < 4) {
                /* Too small to read : grey bars */
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.35;
                lines.forEach((l, i) => {
                    if (l) ctx.fillRect(x, y + i * lh + lh * 0.3, Math.min(l.length * px * 0.5, width), Math.max(1, lh * 0.4));
                });
                ctx.globalAlpha = 1;
                return;
            }
            UI.setFont(ctx, { fontSize: px, fontFamily: s.type == "text" ? "Roboto Medium" : UI.theme.fontFamily });
            ctx.textBaseline = "middle";
            ctx.fillStyle = color;
            const vy = this._clipH || this.origin().h;
            lines.forEach((l, i) => {
                const ly = y + i * lh + lh / 2;
                if (ly > -lh && ly < vy + lh) ctx.fillText(l, x, ly);
            });
            if (!s.text && editing) {
                ctx.globalAlpha = 0.4;
                ctx.fillText(s.type == "sticky" ? "Type a note" : "Type", x, y + lh / 2);
                ctx.globalAlpha = 1;
            }
            if (editing) {
                const last = lines[lines.length - 1] || "";
                const lw = last ? ctx.measureText(last).width : 0;
                s._caret = [x + lw + 1, y + (lines.length - 1) * lh + lh * 0.12, lh * 0.76];
            }
        }

        /* The arrows : their ends on the border of their shapes */
        paintArrows(ctx, z, cx, cy, v) {
            for (const s of this.shapes) {
                if (s.type != "arrow") continue;
                const a = s.from.id ? this.byId.get(s.from.id) : null;
                const b = s.to.id ? this.byId.get(s.to.id) : null;
                let ax = a ? a.x + a.w / 2 : s.from.x, ay = a ? a.y + a.h / 2 : s.from.y;
                let bx = b ? b.x + b.w / 2 : s.to.x, by = b ? b.y + b.h / 2 : s.to.y;
                if (a) [ax, ay] = borderPoint(a, bx, by);
                if (b) [bx, by] = borderPoint(b, ax, ay);
                s._line = [ax, ay, bx, by];
                s._box = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
                if (s._box[2] < v[0] || s._box[0] > v[2] || s._box[3] < v[1] || s._box[1] > v[3]) continue;
                this.drawArrow(ctx, ax * z + cx, ay * z + cy, bx * z + cx, by * z + cy, s.fill, Math.max(1.5, 2 * Math.min(z, 3)));
            }
        }

        drawArrow(ctx, x0, y0, x1, y1, color, width) {
            const ang = Math.atan2(y1 - y0, x1 - x0);
            const head = Math.min(14, Math.hypot(x1 - x0, y1 - y0) / 3) * Math.max(1, width / 2);
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = width;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1 - Math.cos(ang) * head * 0.8, y1 - Math.sin(ang) * head * 0.8);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 - Math.cos(ang - 0.45) * head, y1 - Math.sin(ang - 0.45) * head);
            ctx.lineTo(x1 - Math.cos(ang + 0.45) * head, y1 - Math.sin(ang + 0.45) * head);
            ctx.fill();
        }

        /* Above the widgets : the selection, the handles, the guides, what is being drawn */
        paintOverlay(ctx, w, h) {
            const z = this.cam.z, cx = this.cam.x, cy = this.cam.y;
            const o = this.origin();
            const W = (x, y) => [x * z + cx, y * z + cy];
            const accent = "#f97316";
            const m = this.mode;

            /* The outline of each selected shape */
            ctx.lineWidth = 1;
            ctx.strokeStyle = accent;
            const sel = this.selected();
            const many = sel.length > 300;
            for (const s of many ? [] : sel) {
                if (s.type == "arrow") {
                    if (!s._line) continue;
                    const [ax, ay] = W(s._line[0], s._line[1]), [bx, by] = W(s._line[2], s._line[3]);
                    ctx.fillStyle = accent;
                    ctx.fillRect(ax - 4, ay - 4, 8, 8, 4);
                    ctx.fillRect(bx - 4, by - 4, 8, 8, 4);
                    continue;
                }
                this.strokeFrame(ctx, s.x + s.w / 2, s.y + s.h / 2, s.w, s.h, s.rot || 0, W);
            }

            /* The frame of the selection and its handles */
            const f = this.selectionFrame();
            if (f && !(f.single && f.single.type == "arrow") && !(m && m.kind == "move" && m.moved)) {
                if (!f.single) {
                    ctx.strokeStyle = accent;
                    ctx.globalAlpha = 0.6;
                    this.strokeFrame(ctx, f.cx, f.cy, f.w, f.h, 0, W);
                    ctx.globalAlpha = 1;
                }
                const hs = this.handles();
                const r = hs[hs.length - 1];
                const [tx, ty] = (() => { const [rx, ry] = rot(0, -f.h / 2 * z, f.rot); return [f.cx * z + cx + rx, f.cy * z + cy + ry]; })();
                ctx.strokeStyle = accent;
                ctx.beginPath();
                ctx.moveTo(tx, ty);
                ctx.lineTo(r.x - o.x, r.y - o.y);
                ctx.stroke();
                for (const hd of hs) {
                    const x = hd.x - o.x, y = hd.y - o.y;
                    ctx.fillStyle = "#ffffff";
                    if (hd.kind == "rotate") {
                        ctx.beginPath();
                        ctx.arc(x, y, 5.5, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.stroke();
                    } else {
                        ctx.fillRect(x - 4, y - 4, 8, 8, 1.5);
                        ctx.strokeRect(x - 4 + 0.5, y - 4 + 0.5, 7, 7, 1.5);
                    }
                }
                /* The size, under the frame */
                if (!m || m.kind == "resize" || m.kind == "rotate") {
                    const label = m && m.kind == "rotate" ? m.angle + "°" : Math.round(f.w) + " × " + Math.round(f.h);
                    UI.setFont(ctx, { fontSize: 11, fontFamily: UI.theme.fontFamily });
                    const lw = ctx.measureText(label).width + 12;
                    const [bx, by] = (() => { const [rx, ry] = rot(0, f.h / 2 * z, f.rot); return [f.cx * z + cx + rx, f.cy * z + cy + ry]; })();
                    ctx.fillStyle = accent;
                    ctx.fillRect(bx - lw / 2, by + 10, lw, 18, 4);
                    ctx.fillStyle = "#ffffff";
                    ctx.textBaseline = "middle";
                    ctx.fillText(label, bx - lw / 2 + 6, by + 19.5);
                }
            }

            /* The guides */
            ctx.strokeStyle = "#ec4899";
            ctx.lineWidth = 1;
            for (const g of this.guides) {
                ctx.beginPath();
                if (g.x !== undefined) {
                    const x = Math.round(g.x * z + cx) + 0.5;
                    ctx.moveTo(x, g.y0 * z + cy - 8); ctx.lineTo(x, g.y1 * z + cy + 8);
                } else {
                    const y = Math.round(g.y * z + cy) + 0.5;
                    ctx.moveTo(g.x0 * z + cx - 8, y); ctx.lineTo(g.x1 * z + cx + 8, y);
                }
                ctx.stroke();
            }

            if (!m) return;
            if (m.kind == "box") {
                const [x0, y0] = W(Math.min(m.wx, m.x2), Math.min(m.wy, m.y2));
                const [x1, y1] = W(Math.max(m.wx, m.x2), Math.max(m.wy, m.y2));
                ctx.fillStyle = "rgba(249,115,22,0.08)";
                ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
                ctx.strokeStyle = accent;
                ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
            } else if (m.kind == "create") {
                const [x0, y0] = W(Math.min(m.wx, m.x2), Math.min(m.wy, m.y2));
                const [x1, y1] = W(Math.max(m.wx, m.x2), Math.max(m.wy, m.y2));
                ctx.strokeStyle = accent;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                if (m.tool == "ellipse") ellipsePath(ctx, x0, y0, x1 - x0, y1 - y0);
                else ctx.rect(x0, y0, x1 - x0, y1 - y0);
                ctx.stroke();
            } else if (m.kind == "pen") {
                ctx.beginPath();
                const p = m.pts;
                ctx.moveTo(p[0][0] * z + cx, p[0][1] * z + cy);
                for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0] * z + cx, p[i][1] * z + cy);
                ctx.strokeStyle = this.penColor || "#f472b6";
                ctx.lineWidth = 3;
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                ctx.stroke();
            } else if (m.kind == "arrow") {
                let [ax, ay] = [m.wx, m.wy], [bx, by] = [m.x2, m.y2];
                if (m.from) [ax, ay] = borderPoint(m.from, bx, by);
                const hv = m.hover && m.hover !== m.from && m.hover.type != "arrow" ? m.hover : null;
                if (hv) {
                    [bx, by] = borderPoint(hv, ax, ay);
                    ctx.strokeStyle = accent;
                    this.strokeFrame(ctx, hv.x + hv.w / 2, hv.y + hv.h / 2, hv.w, hv.h, hv.rot || 0, W);
                }
                const [sx0, sy0] = W(ax, ay), [sx1, sy1] = W(bx, by);
                this.drawArrow(ctx, sx0, sy0, sx1, sy1, accent, 2);
            }
        }

        strokeFrame(ctx, cxw, cyw, ww, hw, a, W) {
            const z = this.cam.z;
            const [cx, cy] = W(cxw, cyw);
            ctx.save();
            ctx.translate(cx, cy);
            if (a) ctx.rotate(a);
            ctx.strokeRect(-ww * z / 2 - 0.5, -hw * z / 2 - 0.5, ww * z + 1, hw * z + 1);
            ctx.restore();
        }

        /* }}} */
        /* {{{ Stress : |n| shapes on a grid */

        stress(n = 20000) {
            const cols = Math.ceil(Math.sqrt(n * 2));
            const b = unionBox(this.shapes) || [0, 0, 0, 0];
            const x0 = b[2] + 600, y0 = b[1];
            const list = [];
            let seed = 7;
            const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
            for (let i = 0; i < n; i++) {
                const c = i % cols, r = Math.floor(i / cols);
                const kind = rnd();
                const type = kind < 0.45 ? "rect" : kind < 0.8 ? "ellipse" : "sticky";
                const w = type == "sticky" ? 180 : 80 + rnd() * 140, h = type == "sticky" ? 180 : 60 + rnd() * 120;
                const s = this.create({
                    type, x: x0 + c * 260 + rnd() * 30, y: y0 + r * 240 + rnd() * 30, w, h,
                    fill: type == "sticky" ? STICKY[i % STICKY.length] : COLORS[1 + (i % 5)],
                    rot: rnd() < 0.1 ? (rnd() - 0.5) * 0.6 : 0
                });
                if (type == "sticky") s.text = "Note " + (i + 1) + "\nidea, task or question";
                list.push(s);
            }
            this.insert(list);
            this.record({ type: "add", list });
            return list;
        }

        /* }}} */
    }
    UI.define("inf-board", Board);

    class Overlay extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute";
            this.style.left = 0;
            this.style.top = 0;
            this.style.width = "100%";
            this.style.height = "100%";
            this.pointerEvents = false;
            this.board = null;
        }
        paint(ctx, w, h) {
            this.board && this.board.paintOverlay(ctx, w, h);
        }
    }
    UI.define("inf-overlay", Overlay);

    /* }}} */
    /* {{{ Tool rail, icon buttons, colors, minimap */

    /* The glyphs, drawn in a 20 x 20 box */
    const GLYPHS = {
        select(c) { c.beginPath(); c.moveTo(5, 3); c.lineTo(15, 11); c.lineTo(10.5, 12); c.lineTo(13, 17); c.lineTo(11, 18); c.lineTo(8.5, 13); c.lineTo(5, 16); c.closePath(); c.fill(); },
        hand(c) { c.beginPath(); c.moveTo(6, 11); c.lineTo(6, 5); c.moveTo(9, 10); c.lineTo(9, 3.5); c.moveTo(12, 10); c.lineTo(12, 4.5); c.moveTo(15, 11); c.lineTo(15, 7); c.moveTo(6, 11); c.bezierCurveTo(4, 9, 2.5, 11, 5, 14); c.lineTo(8, 17.5); c.lineTo(14, 17.5); c.lineTo(15, 11); c.stroke(); },
        rect(c) { c.strokeRect(3.5, 5.5, 13, 10, 2); },
        ellipse(c) { c.beginPath(); ellipsePath(c, 3, 4, 14, 12); c.stroke(); },
        text(c) { c.beginPath(); c.moveTo(4, 5); c.lineTo(16, 5); c.moveTo(10, 5); c.lineTo(10, 16); c.moveTo(7.5, 16); c.lineTo(12.5, 16); c.stroke(); },
        sticky(c) { c.beginPath(); c.moveTo(4, 4); c.lineTo(16, 4); c.lineTo(16, 12); c.lineTo(12, 16); c.lineTo(4, 16); c.closePath(); c.moveTo(16, 12); c.lineTo(12, 12); c.lineTo(12, 16); c.stroke(); },
        pen(c) { c.beginPath(); c.moveTo(3, 15); c.bezierCurveTo(6, 6, 9, 18, 12, 9); c.bezierCurveTo(13.5, 5, 15.5, 6, 17, 4); c.stroke(); },
        arrow(c) { c.beginPath(); c.moveTo(4, 16); c.lineTo(15, 5); c.moveTo(8.5, 5); c.lineTo(15, 5); c.lineTo(15, 11.5); c.stroke(); },
        undo(c) { c.beginPath(); c.moveTo(7, 5); c.lineTo(3.5, 8.5); c.lineTo(7, 12); c.moveTo(4, 8.5); c.lineTo(12, 8.5); c.bezierCurveTo(18, 8.5, 18, 16, 12, 16); c.lineTo(8, 16); c.stroke(); },
        redo(c) { c.beginPath(); c.moveTo(13, 5); c.lineTo(16.5, 8.5); c.lineTo(13, 12); c.moveTo(16, 8.5); c.lineTo(8, 8.5); c.bezierCurveTo(2, 8.5, 2, 16, 8, 16); c.lineTo(12, 16); c.stroke(); },
        left(c) { c.fillRect(3, 3, 1.5, 14); c.fillRect(6, 5, 10, 3.5, 1); c.fillRect(6, 11.5, 6, 3.5, 1); },
        center(c) { c.fillRect(9.25, 3, 1.5, 14); c.fillRect(4, 5, 12, 3.5, 1); c.fillRect(6.5, 11.5, 7, 3.5, 1); },
        right(c) { c.fillRect(15.5, 3, 1.5, 14); c.fillRect(4, 5, 10, 3.5, 1); c.fillRect(8, 11.5, 6, 3.5, 1); },
        top(c) { c.fillRect(3, 3, 14, 1.5); c.fillRect(5, 6, 3.5, 10, 1); c.fillRect(11.5, 6, 3.5, 6, 1); },
        middle(c) { c.fillRect(3, 9.25, 14, 1.5); c.fillRect(5, 4, 3.5, 12, 1); c.fillRect(11.5, 6.5, 3.5, 7, 1); },
        bottom(c) { c.fillRect(3, 15.5, 14, 1.5); c.fillRect(5, 4, 3.5, 10, 1); c.fillRect(11.5, 8, 3.5, 6, 1); },
        front(c) { c.strokeRect(3.5, 3.5, 9, 9, 1.5); c.fillRect(7, 7, 10, 10, 1.5); },
        back(c) { c.fillRect(3, 3, 10, 10, 1.5); c.globalAlpha *= 0.999; c.strokeRect(7.5, 7.5, 9, 9, 1.5); },
        forward(c) { c.beginPath(); c.moveTo(10, 4); c.lineTo(10, 16); c.moveTo(5, 9); c.lineTo(10, 4); c.lineTo(15, 9); c.stroke(); },
        backward(c) { c.beginPath(); c.moveTo(10, 4); c.lineTo(10, 16); c.moveTo(5, 11); c.lineTo(10, 16); c.lineTo(15, 11); c.stroke(); },
        fit(c) { c.beginPath(); c.moveTo(3, 7); c.lineTo(3, 3); c.lineTo(7, 3); c.moveTo(13, 3); c.lineTo(17, 3); c.lineTo(17, 7); c.moveTo(17, 13); c.lineTo(17, 17); c.lineTo(13, 17); c.moveTo(7, 17); c.lineTo(3, 17); c.lineTo(3, 13); c.stroke(); },
        trash(c) { c.beginPath(); c.moveTo(4, 6); c.lineTo(16, 6); c.moveTo(8, 6); c.lineTo(8, 4); c.lineTo(12, 4); c.lineTo(12, 6); c.moveTo(5.5, 6); c.lineTo(6.5, 17); c.lineTo(13.5, 17); c.lineTo(14.5, 6); c.stroke(); }
    };

    function drawGlyph(ctx, name, x, y, color) {
        ctx.save();
        ctx.translate(x, y);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        GLYPHS[name](ctx);
        ctx.restore();
    }

    /* A square button with a glyph : <ui-inf-icon glyph="undo" active="true"> */
    class IconButton extends UI.Component {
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
                ctx.fillStyle = "#f97316";
                ctx.fillRect(2, 2, w - 4, h - 4, 8);
            } else if (a > 0) {
                ctx.fillStyle = "rgba(255,255,255," + (0.08 * a).toFixed(3) + ")";
                ctx.fillRect(2, 2, w - 4, h - 4, 8);
            }
            if (this.glyph && GLYPHS[this.glyph]) {
                drawGlyph(ctx, this.glyph, (w - 20) / 2, (h - 20) / 2, this.active ? "#0a0a0a" : this.disabled ? "#52525b" : "#e4e4e7");
            }
        }
    }
    UI.define("inf-icon", IconButton);

    /* The fill colors of the selection */
    class Swatches extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.width = COLORS.length * 24 + 4;
            this.style.height = 34;
            this.style.flexShrink = 0;
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = Math.floor((e.layerX - 2) / 24);
                if (i != this._hover) { this._hover = i; this.requestPaint(); }
            });
        }
        onPress(e) {
            const i = Math.floor((e.layerX - 2) / 24);
            if (i >= 0 && i < COLORS.length) this.emit("pick", { color: COLORS[i] });
        }
        paint(ctx, w, h) {
            COLORS.forEach((c, i) => {
                const x = 2 + i * 24 + 12, y = h / 2;
                ctx.fillStyle = c;
                ctx.beginPath();
                ctx.arc(x, y, this.hovered && i == this._hover ? 9 : 7.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = "rgba(255,255,255,0.25)";
                ctx.lineWidth = 1;
                ctx.stroke();
            });
        }
    }
    UI.define("inf-swatches", Swatches);

    /* The minimap : the shapes in a canvas (drawn again when they change), the view on top */
    class Minimap extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.position = "absolute";
            this.style.width = 220;
            this.style.height = 150;
            this.board = null;
            this.content = null;
            this.view = null;
            this._dirty = true;
        }

        attach(board) {
            this.board = board;
            this.content = new Canvas(220, 150);
            this.content.pointerEvents = false;
            this.add(this.content);
            this.view = new UI.InfMinimapView({});
            this.view.map = this;
            this.add(this.view);
            board.on("shapes", () => this.invalidate());
            board.on("camera", () => {
                if (this.outOfBounds()) this.invalidate();
                this.view.requestPaint();
            });
            this.invalidate();
        }

        invalidate() {
            if (this._timer) return;
            this._timer = setTimeout(() => { this._timer = null; this.redraw(); }, 120);
        }

        outOfBounds() {
            if (!this.bounds) return true;
            const v = this.board.viewBox(), b = this.bounds;
            return v[0] < b[0] || v[1] < b[1] || v[2] > b[2] || v[3] > b[3];
        }

        /* The world box shown, and its scale */
        layout() {
            const b = unionBox(this.board.shapes) || [0, 0, 1000, 700];
            const v = this.board.viewBox();
            const x0 = Math.min(b[0], v[0]), y0 = Math.min(b[1], v[1]), x1 = Math.max(b[2], v[2]), y1 = Math.max(b[3], v[3]);
            const pad = Math.max(x1 - x0, y1 - y0) * 0.08;
            const box = [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
            const k = Math.min(212 / (box[2] - box[0]), 142 / (box[3] - box[1]));
            const ox = 4 + (212 - (box[2] - box[0]) * k) / 2, oy = 4 + (142 - (box[3] - box[1]) * k) / 2;
            this.bounds = box;
            this.map = { k, ox, oy, box };
        }

        redraw() {
            const t0 = now();
            this.layout();
            const ctx = this.content.getContext("2d");
            const { k, ox, oy, box } = this.map;
            ctx.clearRect(0, 0, 220, 150);
            const byColor = new Map();
            for (const s of this.board.shapes) {
                if (s.type == "arrow") continue;
                let a = byColor.get(s.fill);
                if (!a) byColor.set(s.fill, a = []);
                a.push(s);
            }
            for (const [color, list] of byColor) {
                ctx.fillStyle = color || "#a1a1aa";
                for (const s of list) {
                    ctx.fillRect(ox + (s.x - box[0]) * k, oy + (s.y - box[1]) * k, Math.max(1, s.w * k), Math.max(1, s.h * k));
                }
            }
            this.redrawTime = now() - t0;
            this.view.requestPaint();
        }

        toWorld(x, y) {
            const { k, ox, oy, box } = this.map;
            return [box[0] + (x - ox) / k, box[1] + (y - oy) / k];
        }

        onPointerDown(e) {
            this._start = { x: e.layerX, y: e.layerY };
            this.center(e.layerX, e.layerY, true);
        }
        onPointerMove(dx, dy) {
            this.center(this._start.x + dx, this._start.y + dy, false);
        }
        center(x, y, animate) {
            if (!this.map) return;
            const [wx, wy] = this.toWorld(x, y);
            const b = this.board, o = b.origin(), z = b.cam.z;
            const cx = o.w / 2 - wx * z, cy = o.h / 2 - wy * z;
            if (animate) { b.target = { z, cx, cy }; b.animate(); }
            else { b.target = null; b.setCamera(cx, cy, z); }
        }

        paint(ctx, w, h) {
            ctx.fillStyle = "rgba(24,24,27,0.92)";
            ctx.fillRect(0, 0, w, h, 10);
            ctx.strokeStyle = "#3f3f46";
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 10);
        }
    }
    UI.define("inf-minimap", Minimap);

    class MinimapView extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.left = 0;
            this.style.top = 0;
            this.style.width = 220;
            this.style.height = 150;
            this.pointerEvents = false;
        }
        paint(ctx, w, h) {
            const m = this.map;
            if (!m || !m.map) return;
            const { k, ox, oy, box } = m.map;
            const v = m.board.viewBox();
            const x0 = ox + (v[0] - box[0]) * k, y0 = oy + (v[1] - box[1]) * k;
            const vw = (v[2] - v[0]) * k, vh = (v[3] - v[1]) * k;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();
            ctx.fillStyle = "rgba(249,115,22,0.12)";
            ctx.fillRect(x0, y0, vw, vh);
            ctx.strokeStyle = "#f97316";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x0, y0, Math.max(2, vw), Math.max(2, vh), 2);
            ctx.restore();
        }
    }
    UI.define("inf-minimap-view", MinimapView);

    /* A chip of the widget palette : click adds the widget in the middle of the view, drag drops it */
    class WidgetChip extends UI.Component {
        static get props() {
            return { kind: { type: String }, label: { type: String, layout: true } };
        }
        static get textProp() { return "label"; }
        constructor(attributes) {
            super(attributes);
            this.style.height = 30;
            this.style.flexShrink = 0;
            this.board = null;
            this.ghost = null;
        }
        measure() {
            this.style.width = Math.ceil(UI.measureText("+ " + (this.label || ""), { fontSize: 13 })) + 24;
        }
        cursorStyle() { return "grab"; }
        onPointerDown(e) {
            this._start = { x: e.x, y: e.y };
        }
        onPointerMove(dx, dy) {
            if (!this.ghost && Math.hypot(dx, dy) > 6) {
                const Elements = require("Elements");
                this.ghost = new Elements.element({});
                const d = WIDGETS[this.kind];
                const z = this.board.cam.z;
                Object.assign(this.ghost.style, { position: "absolute", width: d.w * z, height: d.h * z,
                    backgroundColor: "rgba(249,115,22,0.15)", borderColor: "#f97316", borderWidth: 1.5, radius: 10 * z });
                this.ghost.pointerEvents = false;
                UI.layer().add(this.ghost);
            }
            if (this.ghost) {
                const d = WIDGETS[this.kind], z = this.board.cam.z;
                this.ghost.style.left = this._start.x + dx - d.w * z / 2;
                this.ghost.style.top = this._start.y + dy - d.h * z / 2;
            }
        }
        onPointerUp(dx, dy) {
            if (this.ghost) {
                this.ghost.removeFromParent();
                this.ghost = null;
                const [wx, wy] = this.board.toWorld(this._start.x + dx, this._start.y + dy);
                this.board.addWidget(this.kind, wx, wy);
                this._dropped = true;
            }
        }
        onPress() {
            if (this._dropped) { this._dropped = false; return; }
            this.board.addWidget(this.kind);
        }
        paint(ctx, w, h) {
            const a = this.tween("h", this.hovered ? 1 : 0, 120);
            ctx.fillStyle = UI.mix("#27272a", "#3f3f46", a);
            ctx.fillRect(0, 2, w, h - 4, 7);
            UI.setFont(ctx, { fontSize: 13, fontFamily: UI.theme.fontFamily });
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#f97316";
            ctx.fillText("+", 10, h / 2 + 0.5);
            ctx.fillStyle = "#e4e4e7";
            ctx.fillText(this.label || "", 24, h / 2 + 0.5);
        }
    }
    UI.define("inf-chip", WidgetChip);

    /* The zoom, as a percentage : a click goes back to 100% */
    class ZoomLabel extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.width = 64;
            this.style.height = 30;
            this.style.flexShrink = 0;
            this.value = 1;
        }
        set(z) {
            if (Math.abs(z - this.value) > 1e-6) { this.value = z; this.requestPaint(); }
        }
        paint(ctx, w, h) {
            const a = this.tween("h", this.hovered ? 1 : 0, 120);
            if (a) { ctx.fillStyle = "rgba(255,255,255," + (0.08 * a).toFixed(3) + ")"; ctx.fillRect(0, 2, w, h - 4, 7); }
            const p = this.value * 100;
            const label = (p < 10 ? p.toFixed(1) : Math.round(p)) + "%";
            UI.setFont(ctx, { fontSize: 13, fontFamily: UI.theme.fontFamilyMono });
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#e4e4e7";
            const tw = ctx.measureText(label).width;
            ctx.fillText(label, (w - tw) / 2, h / 2 + 0.5);
        }
    }
    UI.define("inf-zoom", ZoomLabel);

    /* }}} */

    window.Infinite = { Board, GLYPHS, COLORS, aabb, unionBox };
}
