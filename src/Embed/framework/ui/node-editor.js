/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-node-editor id="graph" style="{flexGrow: 1}"></ui-node-editor>

    graph.addNode({ id, x, y, title, color, inputs: ["a", "b"], outputs: ["out"] })
    graph.connect(fromId, outputIndex, toId, inputIndex)
    graph.nodes, graph.wires, graph.view ({ x, y, zoom }), graph.fit()

    An infinite canvas : drag the background (or the wheel) to pan,
    Ctrl + wheel zooms around the pointer (smoothly), Shift + drag selects
    with a box (Ctrl + click adds a node to the selection), the selected nodes
    move together. A wire is dragged from a port to another (it snaps to the
    nearest free port, and glows while dragged) ; dragging the end of a wire
    from its input takes it off. Delete removes the selected nodes, Ctrl+A
    selects all. A minimap shows everything and the view (click or drag it).

    Everything is painted by one canvas, what is out of the view isn't, and
    the details go when zoomed out (no text under 45 %, plain blocks under
    20 %) : thousands of nodes stay at the refresh rate.
    Events : connect { from, to }, disconnect, select { nodes }, nodemove
*/
(function() {
    const HEADER = 30;
    const ROW = 22;
    const NODE_W = 176;
    const PORT_R = 5;
    const SNAP = 26;
    const MINI_W = 200, MINI_H = 130;

    const now = () => (typeof performance != "undefined" && performance.now) ? performance.now() : Date.now();

    class NodeEditor extends UI.Component {
        static get props() {
            return {
                minimap: { type: Boolean, default: true },
                grid:    { type: Boolean, default: true }
            };
        }

        get focusable() { return true; }
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this.nodes = [];
            this.byId = new Map();
            this.wires = [];
            this.view = { x: 0, y: 0, zoom: 1 };
            this._zoomTarget = null;
            this._mode = null;
            this._hover = null;
            this._mouse = { x: 0, y: 0 };
            this._keys = { shift: false, ctrl: false };
            this.paintTime = 0;
            this.style.overflow = false;
            this.style.flexGrow = 1;

            this.scrollableY = true;
            this.scrollableX = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                this.wheel(e.relX || 0, e.relY || 0);
            });
            this.on("mousemove", (e) => {
                if (e.target !== this) {
                    return;
                }
                this._mouse = { x: e.layerX, y: e.layerY };
                if (!this._mode) {
                    const hit = this.hitPort(e.layerX, e.layerY);
                    const key = hit ? hit.node.id + ":" + hit.side + hit.index : null;
                    if (key !== this._hover) {
                        this._hover = key;
                        this.style.cursor = hit ? "crosshair" : "default";
                        this.requestPaint();
                    }
                }
            });
            window.on("keydown", (e) => this._key(e, true));
            window.on("keyup", (e) => this._key(e, false));
        }

        _key(e, down) {
            if (e.keyCode == 16) {
                this._keys.shift = down;
            } else if (e.keyCode == 17) {
                this._keys.ctrl = down;
            }
        }

        /* {{{ Model */

        addNode(n) {
            const node = Object.assign({ inputs: [], outputs: [], title: "Node", x: 0, y: 0 }, n);
            node.id = node.id === undefined ? "n" + this.nodes.length : node.id;
            node.w = node.w || NODE_W;
            node.h = HEADER + Math.max(node.inputs.length, node.outputs.length, 1) * ROW + 8;
            node.selected = false;
            this.nodes.push(node);
            this.byId.set(node.id, node);
            this.requestPaint();
            return node;
        }

        connect(fromId, out, toId, input) {
            const from = this.byId.get(fromId), to = this.byId.get(toId);
            if (!from || !to || from === to) {
                return null;
            }
            /* An input takes one wire */
            this.wires = this.wires.filter(w => !(w.to === to && w.input == input));
            const wire = { from, out, to, input };
            this.wires.push(wire);
            this.requestPaint();
            this.emit("connect", { from: fromId, output: out, to: toId, input });
            return wire;
        }

        removeSelected() {
            const gone = new Set(this.nodes.filter(n => n.selected));
            if (!gone.size) {
                return;
            }
            this.nodes = this.nodes.filter(n => !gone.has(n));
            for (const n of gone) {
                this.byId.delete(n.id);
            }
            this.wires = this.wires.filter(w => !gone.has(w.from) && !gone.has(w.to));
            this.requestPaint();
        }

        selected() {
            return this.nodes.filter(n => n.selected);
        }

        select(list, add = false) {
            if (!add) {
                for (const n of this.nodes) {
                    n.selected = false;
                }
            }
            for (const n of list) {
                n.selected = true;
            }
            this.emit("select", { nodes: this.selected().map(n => n.id) });
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Geometry : world -> screen = world * zoom + view */

        toScreen(x, y) {
            return { x: x * this.view.zoom + this.view.x, y: y * this.view.zoom + this.view.y };
        }

        toWorld(x, y) {
            return { x: (x - this.view.x) / this.view.zoom, y: (y - this.view.y) / this.view.zoom };
        }

        portPos(node, side, index) {
            return {
                x: side == "in" ? node.x : node.x + node.w,
                y: node.y + HEADER + ROW / 2 + index * ROW + 2
            };
        }

        hitNode(sx, sy) {
            const p = this.toWorld(sx, sy);
            for (let i = this.nodes.length - 1; i >= 0; i--) {
                const n = this.nodes[i];
                if (p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h) {
                    return n;
                }
            }
            return null;
        }

        hitPort(sx, sy, radius = 9, filter = null) {
            const p = this.toWorld(sx, sy);
            const r = radius / this.view.zoom;
            let best = null, bestD = r * r;
            for (let i = this.nodes.length - 1; i >= 0; i--) {
                const n = this.nodes[i];
                if (p.x < n.x - r || p.x > n.x + n.w + r || p.y < n.y - r || p.y > n.y + n.h + r) {
                    continue;
                }
                for (const side of ["in", "out"]) {
                    const ports = side == "in" ? n.inputs : n.outputs;
                    for (let k = 0; k < ports.length; k++) {
                        if (filter && !filter(n, side, k)) {
                            continue;
                        }
                        const q = this.portPos(n, side, k);
                        const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
                        if (d <= bestD) {
                            bestD = d;
                            best = { node: n, side, index: k };
                        }
                    }
                }
            }
            return best;
        }

        /* }}} */
        /* {{{ View : pan, zoom (smooth), fit */

        wheel(dx, dy) {
            if (this._keys.ctrl) {
                this.zoomAt(this._mouse.x, this._mouse.y, Math.exp(-dy * 0.0025));
            } else {
                this.view.x -= dx;
                this.view.y -= dy;
                this.requestPaint();
            }
        }

        /* Zooms by |factor| around the point (sx, sy) of the editor, smoothly */
        zoomAt(sx, sy, factor) {
            const z = this._zoomTarget || { zoom: this.view.zoom };
            z.zoom = Math.max(0.08, Math.min(3, z.zoom * factor));
            z.sx = sx;
            z.sy = sy;
            if (!this._zoomTarget) {
                this._zoomTarget = z;
                const step = () => {
                    const t = this._zoomTarget;
                    if (!t) {
                        return;
                    }
                    const cur = this.view.zoom;
                    let next = cur + (t.zoom - cur) * 0.28;
                    if (Math.abs(next - t.zoom) < 0.0015) {
                        next = t.zoom;
                    }
                    /* The world point under the pointer stays under it */
                    const w = this.toWorld(t.sx, t.sy);
                    this.view.zoom = next;
                    this.view.x = t.sx - w.x * next;
                    this.view.y = t.sy - w.y * next;
                    this.requestPaint();
                    if (next == t.zoom) {
                        this._zoomTarget = null;
                    } else {
                        requestAnimationFrame(step);
                    }
                };
                requestAnimationFrame(step);
            }
        }

        bounds() {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const n of this.nodes) {
                x0 = Math.min(x0, n.x);
                y0 = Math.min(y0, n.y);
                x1 = Math.max(x1, n.x + n.w);
                y1 = Math.max(y1, n.y + n.h);
            }
            return this.nodes.length ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: 1, y1: 1 };
        }

        fit(margin = 40) {
            const d = this.getDimensions();
            const b = this.bounds();
            const zoom = Math.max(0.08, Math.min(1.5, Math.min((d.width - margin * 2) / (b.x1 - b.x0),
                                                              (d.height - margin * 2) / (b.y1 - b.y0))));
            this.view.zoom = zoom;
            this.view.x = (d.width - (b.x1 - b.x0) * zoom) / 2 - b.x0 * zoom;
            this.view.y = (d.height - (b.y1 - b.y0) * zoom) / 2 - b.y0 * zoom;
            this.requestPaint();
        }

        /* }}} */
        /* {{{ Pointer */

        onPointerDown(e) {
            const sx = e.layerX, sy = e.layerY;
            this._mouse = { x: sx, y: sy };
            const d = this.getDimensions();

            /* The minimap */
            if (this.minimap && sx > d.width - MINI_W - 12 && sy > d.height - MINI_H - 12
                && sx < d.width - 12 && sy < d.height - 12) {
                this._mode = { type: "minimap" };
                this.minimapTo(sx, sy);
                return;
            }

            const port = this.hitPort(sx, sy);
            if (port) {
                if (port.side == "out") {
                    this._mode = { type: "wire", from: port.node, out: port.index, sx, sy, x: sx, y: sy };
                } else {
                    /* The end of a wire : taken off its input */
                    const w = this.wires.find(w => w.to === port.node && w.input == port.index);
                    if (w) {
                        this.wires.splice(this.wires.indexOf(w), 1);
                        this.emit("disconnect", { from: w.from.id, output: w.out, to: w.to.id, input: w.input });
                        this._mode = { type: "wire", from: w.from, out: w.out, x: sx, y: sy };
                    } else {
                        this._mode = { type: "wire", fromInput: port.node, input: port.index, x: sx, y: sy };
                    }
                }
                this.requestPaint();
                return;
            }

            const node = this.hitNode(sx, sy);
            if (node) {
                if (this._keys.ctrl || this._keys.shift) {
                    node.selected = !node.selected;
                    this.select([], true);
                } else if (!node.selected) {
                    this.select([node]);
                }
                /* On top */
                this.nodes.splice(this.nodes.indexOf(node), 1);
                this.nodes.push(node);
                const moving = this.selected();
                this._mode = { type: "move", nodes: moving, start: moving.map(n => ({ x: n.x, y: n.y })) };
                this.requestPaint();
                return;
            }

            if (this._keys.shift) {
                this._mode = { type: "box", sx, sy, x: sx, y: sy, add: this._keys.ctrl };
            } else {
                this._mode = { type: "pan", vx: this.view.x, vy: this.view.y, moved: false };
                this.style.cursor = "grabbing";
            }
        }

        onPointerMove(dx, dy, e) {
            const m = this._mode;
            if (!m) {
                return;
            }
            const b = this._origin || (this._origin = UI.bounds(this));
            const sx = e.x - b.left, sy = e.y - b.top;
            this._mouse = { x: sx, y: sy };
            switch (m.type) {
                case "pan":
                    this.view.x = m.vx + dx;
                    this.view.y = m.vy + dy;
                    m.moved = m.moved || Math.abs(dx) + Math.abs(dy) > 3;
                    break;
                case "move": {
                    const z = this.view.zoom;
                    m.nodes.forEach((n, i) => {
                        n.x = m.start[i].x + dx / z;
                        n.y = m.start[i].y + dy / z;
                    });
                    break;
                }
                case "wire": {
                    m.x = sx;
                    m.y = sy;
                    /* Snaps to the nearest port of the other kind */
                    m.snap = this.hitPort(sx, sy, SNAP, (n, side) =>
                        m.from ? side == "in" && n !== m.from : side == "out" && n !== m.fromInput);
                    break;
                }
                case "box":
                    m.x = sx;
                    m.y = sy;
                    break;
                case "minimap":
                    this.minimapTo(sx, sy);
                    break;
            }
            this.requestPaint();
        }

        onPointerUp(dx, dy, e) {
            const m = this._mode;
            this._mode = null;
            this._origin = null;
            this.style.cursor = "default";
            if (!m) {
                return;
            }
            if (m.type == "wire" && m.snap) {
                if (m.from) {
                    this.connect(m.from.id, m.out, m.snap.node.id, m.snap.index);
                } else {
                    this.connect(m.snap.node.id, m.snap.index, m.fromInput.id, m.input);
                }
            } else if (m.type == "box") {
                const a = this.toWorld(Math.min(m.sx, m.x), Math.min(m.sy, m.y));
                const c = this.toWorld(Math.max(m.sx, m.x), Math.max(m.sy, m.y));
                this.select(this.nodes.filter(n => n.x < c.x && n.x + n.w > a.x && n.y < c.y && n.y + n.h > a.y), m.add);
            } else if (m.type == "pan" && !m.moved) {
                this.select([]);
            } else if (m.type == "move") {
                this.emit("nodemove", { nodes: m.nodes.map(n => n.id) });
            }
            this.requestPaint();
        }

        onPress() {}

        onKeyDown(e) {
            if (e.keyCode == 46 || e.keyCode == 8) {
                this.removeSelected();
            } else if (e.ctrlKey && e.keyCode == 65) {
                this.select(this.nodes);
            } else if (e.keyCode == 70) {
                this.fit();
            } else {
                super.onKeyDown(e);
            }
        }

        minimapTo(sx, sy) {
            const d = this.getDimensions();
            const mm = this.minimapRect(d);
            const wx = mm.b.x0 + (sx - mm.x) / mm.scale, wy = mm.b.y0 + (sy - mm.y) / mm.scale;
            this.view.x = d.width / 2 - wx * this.view.zoom;
            this.view.y = d.height / 2 - wy * this.view.zoom;
            this.requestPaint();
        }

        minimapRect(d) {
            /* The nodes and the view */
            const b = Object.assign({}, this.bounds());
            const v0 = this.toWorld(0, 0), v1 = this.toWorld(d.width, d.height);
            b.x0 = Math.min(b.x0, v0.x);
            b.y0 = Math.min(b.y0, v0.y);
            b.x1 = Math.max(b.x1, v1.x);
            b.y1 = Math.max(b.y1, v1.y);
            const pad = 60;
            const bb = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
            const scale = Math.min((MINI_W - 12) / (bb.x1 - bb.x0), (MINI_H - 12) / (bb.y1 - bb.y0));
            const x = d.width - MINI_W - 12 + (MINI_W - (bb.x1 - bb.x0) * scale) / 2;
            const y = d.height - MINI_H - 12 + (MINI_H - (bb.y1 - bb.y0) * scale) / 2;
            return { x, y, scale, b: bb };
        }

        /* }}} */
        /* {{{ Painting */

        paint(ctx, w, h) {
            const start = now();
            const t = UI.theme;
            const z = this.view.zoom;
            ctx.fillStyle = t.background;
            ctx.fillRect(0, 0, w, h);

            /* The visible world */
            const v0 = this.toWorld(0, 0), v1 = this.toWorld(w, h);
            const visible = (x0, y0, x1, y1) => x1 >= v0.x && x0 <= v1.x && y1 >= v0.y && y0 <= v1.y;

            if (this.grid) {
                this.paintGrid(ctx, w, h, t);
            }

            ctx.save();
            ctx.translate(this.view.x, this.view.y);
            ctx.scale(z, z);

            /* The wires : one path for all of them */
            const detail = z >= 0.45;
            ctx.lineWidth = Math.max(1, 2 / z) * (detail ? 1 : 0.8);
            ctx.strokeStyle = UI.alpha(t.mutedForeground, 0.7);
            ctx.beginPath();
            let selectedWires = [];
            for (const wire of this.wires) {
                const a = this.portPos(wire.from, "out", wire.out), b = this.portPos(wire.to, "in", wire.input);
                if (!visible(Math.min(a.x, b.x) - 100, Math.min(a.y, b.y), Math.max(a.x, b.x) + 100, Math.max(a.y, b.y))) {
                    continue;
                }
                if (wire.from.selected || wire.to.selected) {
                    selectedWires.push([a, b]);
                    continue;
                }
                this.bezier(ctx, a, b);
            }
            ctx.stroke();
            if (selectedWires.length) {
                ctx.strokeStyle = t.primary;
                ctx.beginPath();
                for (const [a, b] of selectedWires) {
                    this.bezier(ctx, a, b);
                }
                ctx.stroke();
            }

            /* The wire being dragged : it glows */
            const m = this._mode;
            if (m && m.type == "wire") {
                const end = m.snap ? this.portPos(m.snap.node, m.snap.side, m.snap.index) : this.toWorld(m.x, m.y);
                const a = m.from ? this.portPos(m.from, "out", m.out) : end;
                const b = m.from ? end : this.portPos(m.fromInput, "in", m.input);
                const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 160);
                ctx.lineCap = "round";
                for (const [width, alpha] of [[14, 0.08 + 0.06 * pulse], [8, 0.18], [3, 1]]) {
                    ctx.lineWidth = width / z;
                    ctx.strokeStyle = UI.alpha(t.ring, alpha);
                    ctx.beginPath();
                    this.bezier(ctx, a, b);
                    ctx.stroke();
                }
                this._uiRepaintSoon();
            }

            /* The nodes */
            let drawn = 0;
            for (const n of this.nodes) {
                if (!visible(n.x - 10, n.y - 10, n.x + n.w + 10, n.y + n.h + 10)) {
                    continue;
                }
                drawn++;
                this.paintNode(ctx, n, z, t);
            }
            ctx.restore();
            this.drawnNodes = drawn;

            /* The box of the selection */
            if (m && m.type == "box") {
                const x = Math.min(m.sx, m.x), y = Math.min(m.sy, m.y);
                ctx.fillStyle = UI.alpha(t.primary, 0.12);
                ctx.fillRect(x, y, Math.abs(m.x - m.sx), Math.abs(m.y - m.sy));
                ctx.lineWidth = 1;
                ctx.strokeStyle = UI.alpha(t.primary, 0.8);
                ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(m.x - m.sx), Math.abs(m.y - m.sy));
            }

            if (this.minimap) {
                this.paintMinimap(ctx, w, h, t);
            }

            /* The zoom */
            UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyMono });
            ctx.fillStyle = t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(`${Math.round(z * 100)} %  ${this.nodes.length} nodes`, 12, h - 14);

            this.paintFocusRing(ctx, w, h, 0);
            this.paintTime = now() - start;
        }

        bezier(ctx, a, b) {
            const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
            ctx.moveTo(a.x, a.y);
            ctx.bezierCurveTo(a.x + dx, a.y, b.x - dx, b.y, b.x, b.y);
        }

        paintGrid(ctx, w, h, t) {
            const z = this.view.zoom;
            /* A step of 24 world pixels, doubled until it's 12 screen pixels at least */
            let step = 24 * z;
            while (step < 12) {
                step *= 2;
            }
            const ox = ((this.view.x % step) + step) % step, oy = ((this.view.y % step) + step) % step;
            ctx.fillStyle = UI.alpha(t.foreground, 0.08);
            for (let y = oy; y < h; y += step) {
                for (let x = ox; x < w; x += step) {
                    ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
                }
            }
        }

        paintNode(ctx, n, z, t) {
            const radius = 8;
            if (z < 0.2) {
                /* A block */
                ctx.fillStyle = n.selected ? t.primary : (n.color || t.secondary);
                ctx.fillRect(n.x, n.y, n.w, n.h);
                return;
            }
            ctx.fillStyle = t.card;
            ctx.fillRect(n.x, n.y, n.w, n.h, radius);
            ctx.fillStyle = n.color ? UI.alpha(n.color, 0.85) : t.secondary;
            ctx.fillRect(n.x, n.y, n.w, HEADER, radius);
            ctx.fillRect(n.x, n.y + HEADER - radius, n.w, radius);
            ctx.lineWidth = (n.selected ? 2 : 1) / z;
            ctx.strokeStyle = n.selected ? t.ring : t.border;
            ctx.strokeRect(n.x, n.y, n.w, n.h, radius);

            const detail = z >= 0.45;
            if (detail) {
                ctx.textBaseline = "middle";
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = "#ffffff";
                ctx.fillText(n.title, n.x + 10, n.y + HEADER / 2 + 0.5);
            }
            /* The ports */
            for (const side of ["in", "out"]) {
                const ports = side == "in" ? n.inputs : n.outputs;
                for (let k = 0; k < ports.length; k++) {
                    const p = this.portPos(n, side, k);
                    const hot = this._hover == n.id + ":" + side + k
                             || (this._mode && this._mode.snap && this._mode.snap.node === n
                                 && this._mode.snap.side == side && this._mode.snap.index == k);
                    ctx.fillStyle = hot ? t.ring : (side == "in" ? t.info : t.success);
                    const r = (hot ? PORT_R + 2 : PORT_R);
                    ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2, r);
                    if (detail) {
                        UI.setFont(ctx, { fontSize: 12 });
                        ctx.fillStyle = t.mutedForeground;
                        const label = ports[k];
                        const lx = side == "in" ? p.x + 12 : p.x - 12 - UI.measureText(label, { fontSize: 12 });
                        ctx.fillText(label, lx, p.y + 0.5);
                    }
                }
            }
        }

        paintMinimap(ctx, w, h, t) {
            const d = { width: w, height: h };
            const mm = this.minimapRect(d);
            const x0 = w - MINI_W - 12, y0 = h - MINI_H - 12;
            ctx.fillStyle = UI.alpha(t.popover, 0.92);
            ctx.fillRect(x0, y0, MINI_W, MINI_H, 8);
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, MINI_W - 1, MINI_H - 1, 8);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0, y0, MINI_W, MINI_H);
            ctx.clip();
            for (const n of this.nodes) {
                ctx.fillStyle = n.selected ? t.primary : (n.color || t.mutedForeground);
                ctx.fillRect(mm.x + (n.x - mm.b.x0) * mm.scale, mm.y + (n.y - mm.b.y0) * mm.scale,
                             Math.max(1, n.w * mm.scale), Math.max(1, n.h * mm.scale));
            }
            /* The view */
            const a = this.toWorld(0, 0), b = this.toWorld(w, h);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = t.ring;
            ctx.fillStyle = UI.alpha(t.ring, 0.08);
            const vx = mm.x + (a.x - mm.b.x0) * mm.scale, vy = mm.y + (a.y - mm.b.y0) * mm.scale;
            const vw = (b.x - a.x) * mm.scale, vh = (b.y - a.y) * mm.scale;
            ctx.fillRect(vx, vy, vw, vh, 3);
            ctx.strokeRect(vx, vy, vw, vh, 3);
            ctx.restore();
        }

        /* }}} */
    }

    UI.define("node-editor", NodeEditor);
})();
