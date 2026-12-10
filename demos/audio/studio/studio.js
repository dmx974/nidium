/*
 * Studio: a modular audio studio. Nodes (sources, effects, routing) are wired with cables on a canvas that zooms
 * and pans; each node is a real node of the audio graph of nidium, each cable two wires of it, so a cable that goes
 * back to an earlier node is a feedback loop (the graph delays it by one block).
 *
 *   world      the canvas: a big element moved and zoomed by its transformation (scale, translateX/Y), composed
 *              by nidium (nothing is laid out again, the vectors stay sharp at any zoom)
 *   nodes      <pk-panel> with the knobs, a meter and a scope of the node; jacks on their sides
 *   cables     one element above the nodes that draws every cable (a rope that sags and swings)
 */
"use strict";

const Studio = globalThis.Studio = {
    dsp: null, nodes: [], wires: [], byId: new Map(), nextId: 1, bpm: 120, running: true,
    view: { x: 0, y: 0, zoom: 1 }, selected: null, events: new Map()
};

(function() {
    const Elements = require("Elements");
    const PUI = PluginUI;
    const Kinds = StudioDSP.kinds;
    const WORLD_W = 6000, WORLD_H = 4000;
    const JACK_Y = 40, JACK_STEP = 30;
    const KNOB = 36;
    const CABLE_COLORS = ["#e0b13c", "#d4553f", "#4fa3e0", "#58c27d", "#c46fd8", "#e8853a", "#5ad1c8", "#e26a8f"];

    Studio.on = function(type, fn) {
        if (!this.events.has(type)) this.events.set(type, []);
        this.events.get(type).push(fn);
    };
    Studio.emit = function(type, e = {}) {
        e.type = type;
        for (const fn of this.events.get(type) || []) fn(e);
    };

    /* {{{ Elements of the studio */

    /* A jack on the side of a node: a press starts a cable (or takes the one plugged in) */
    class Jack extends PUI.Control {
        get interactive() {
            return true;
        }
        cursorStyle() {
            return "pointer";
        }
        measure() {
            this.style.width = 20;
            this.style.height = 20;
        }
        onPointerDown(e) {
            Studio.beginCable(this, e);
        }
        onPointerMove(dx, dy) {
            Studio.moveCable(dx, dy);
        }
        onPointerUp() {
            Studio.endCable();
        }
        onPress() {}
        paint(ctx, w, h) {
            const lit = this.wired ? Math.min(1, 0.4 + (this.level || 0) * 3) : (this.hovered ? 0.5 : 0);
            PUI.draw.jack(ctx, w / 2, h / 2, 7, this.color || "#e0b13c", lit, this.th);
        }
    }
    Elements["studio-jack"] = Jack;
    require("ElementsStyles").ElementStyle.Inherit(Jack);

    /* Every cable, and the one being plugged */
    class Cables extends PUI.Control {
        get interactive() {
            return false;
        }
        measure() {
            this.style.width = WORLD_W;
            this.style.height = WORLD_H;
        }
        paint(ctx) {
            for (const w of Studio.wires) {
                const r = w.rope;
                PUI.draw.cable(ctx, r.x, r.y, w.color, 5, { glow: w.level > 0.02 ? 3 + w.level * 10 : 0 });
                const n = r.n - 1;
                PUI.draw.plug(ctx, r.x[0], r.y[0], Math.PI, w.color, 5);
                PUI.draw.plug(ctx, r.x[n], r.y[n], 0, w.color, 5);
            }
            const d = Studio.drag;
            if (d && d.rope) {
                const r = d.rope;
                PUI.draw.cable(ctx, r.x, r.y, d.color, 5, { glow: 6 });
                PUI.draw.plug(ctx, r.x[r.n - 1], r.y[r.n - 1], d.fromOut ? 0 : Math.PI, d.color, 5);
            }
        }
    }
    Elements["studio-cables"] = Cables;
    require("ElementsStyles").ElementStyle.Inherit(Cables);

    /* The background of the canvas: a grid that follows the view */
    class Viewport extends PUI.Control {
        get interactive() {
            return false;
        }
        paint(ctx, w, h) {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "#14161b");
            g.addColorStop(1, "#0c0d10");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            const v = Studio.view;
            let step = 40 * v.zoom;
            while (step < 14) step *= 2;
            const ox = ((v.x % step) + step) % step, oy = ((v.y % step) + step) % step;
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,0.035)";
            ctx.beginPath();
            for (let x = ox; x < w; x += step) {
                ctx.moveTo(Math.round(x) + 0.5, 0);
                ctx.lineTo(Math.round(x) + 0.5, h);
            }
            for (let y = oy; y < h; y += step) {
                ctx.moveTo(0, Math.round(y) + 0.5);
                ctx.lineTo(w, Math.round(y) + 0.5);
            }
            ctx.stroke();
            PUI.font(ctx, PUI.getTheme("black"), 10, true);
            ctx.fillStyle = "rgba(255,255,255,0.25)";
            ctx.textAlign = "right";
            ctx.textBaseline = "bottom";
            ctx.fillText(Math.round(v.zoom * 100) + " %", w - 10, h - 8);
        }
    }
    Elements["studio-viewport"] = Viewport;
    require("ElementsStyles").ElementStyle.Inherit(Viewport);

    /* An entry of the palette: a press adds the node */
    class PaletteItem extends PUI.Control {
        static get props() {
            return { kind: { type: String, default: "" } };
        }
        measure() {
            this.style.width = 132;
            this.style.height = 24;
        }
        onPress() {
            Studio.addAtCenter(this.kind);
        }
        paint(ctx, w, h) {
            const def = Kinds[this.kind];
            const t = this.th;
            const hot = this.hovered ? 1 : 0;
            ctx.fillStyle = hot ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.025)";
            ctx.fillRect(0, 1, w, h - 2, 4);
            const theme = PUI.getTheme(def.theme);
            ctx.fillStyle = def.tint || theme.panel;
            ctx.fillRect(7, 7, 10, 10, 2);
            ctx.fillStyle = theme.value;
            ctx.fillRect(9, 13, 6, 2);
            PUI.font(ctx, t, 11, false);
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = hot ? t.ink : t.label;
            ctx.fillText(def.title, 25, h / 2 + 0.5);
        }
    }
    Elements["studio-palette-item"] = PaletteItem;
    require("ElementsStyles").ElementStyle.Inherit(PaletteItem);

    const create = (tag, props = {}) => {
        const el = Elements.Create(tag, {});
        for (const k in props) el[k] = props[k];
        if (el._uiInit) el._uiInit();
        return el;
    };
    const section = (style = {}) => {
        const el = Elements.Create("section", {});
        Object.assign(el.style, style);
        return el;
    };

    /* }}} */
    /* {{{ Nodes */

    /* Adds a node of |kind| at |x|, |y| (world); |state| is what a patch saved of it */
    Studio.add = function(kind, x, y, state = {}) {
        const def = Kinds[kind];
        if (!def) {
            throw new Error("Studio: no kind " + kind);
        }
        if (def.master && this.nodes.some((n) => n.kind == "master")) {
            return this.nodes.find((n) => n.kind == "master");
        }
        let id = def.master ? "m" : state.id;
        if (!id || this.byId.has(id)) id = "n" + this.nextId++;
        const num = parseInt(String(id).slice(1));
        if (num >= this.nextId) this.nextId = num + 1;
        const node = { id, kind, def, x, y, w: 200, h: 120, params: {}, bypass: !!state.bypass, knobs: {}, audio: null };
        for (const p of def.params) {
            node.params[p.name] = state.params && state.params[p.name] !== undefined ? state.params[p.name] : p.def;
        }
        node.audio = StudioDSP.make(this.dsp, kind);
        for (const p of def.params) {
            node.audio.set(p.name, node.params[p.name]);
        }
        if (def.clock) {
            node.audio.set("bpm", this.bpm);
            node.audio.set("run", this.running ? 1 : 0);
        }
        this.setBypass(node, node.bypass);
        this.build(node);
        this.nodes.push(node);
        this.byId.set(id, node);
        this.changed();
        this.emit("add", { node });
        return node;
    };

    Studio.addAtCenter = function(kind) {
        const vp = this.viewportEl.getDimensions();
        const v = this.view;
        const cx = ((vp.width || 800) / 2 - v.x) / v.zoom - 110 + (this.nodes.length % 5) * 18;
        const cy = ((vp.height || 600) / 2 - v.y) / v.zoom - 80 + (this.nodes.length % 5) * 18;
        const n = this.add(kind, Math.round(cx), Math.round(cy));
        this.select(n);
        return n;
    };

    Studio.build = function(node) {
        const def = node.def;
        const panel = create("pk-panel", { theme: def.theme, look: def.master ? "rack" : "module", title: def.title, tint: def.tint,
                                           screws: !!def.master });
        panel.style.position = "relative";
        panel.style.left = node.x;
        panel.style.top = node.y;
        panel.style.flexDirection = "column";
        panel.studioNode = node;
        node.panel = panel;

        /* The header: bypass and close */
        const head = section({ position: "relative", top: def.master ? 12 : 6, right: def.master ? 22 : 8, flexDirection: "row", gap: 6, alignItems: "center" });
        if (!def.master) {
            const power = create("pk-button", { shape: "led", label: "", checked: !node.bypass, size: 16 });
            power.on("toggle", (e) => this.setBypass(node, !e.on));
            node.power = power;
            head.add(power);
            const close = create("pk-button", { shape: "key", label: "x", size: 16 });
            close.on("toggle", () => this.remove(node));
            head.add(close);
        }
        panel.add(head);

        const body = section({ flexDirection: "row", gap: 10, alignItems: "flex-start" });
        panel.add(body);
        if (def.master) {
            this.buildMaster(node, body);
        } else {
            const knobs = section({ flexDirection: "row", flexWrap: "wrap", columnGap: 2, rowGap: 2, maxWidth: def.params.length > 6 ? 6 * 58 : 4 * 58 });
            for (const p of def.params) {
                const knob = create("pk-knob", {
                    label: p.label, min: p.min, max: p.max, value: node.params[p.name], defaultValue: p.def,
                    step: p.step || 0, taper: p.taper || "lin", unit: p.unit || "", bipolar: !!p.bipolar, size: KNOB
                });
                if (p.options) {
                    knob.format = (v) => p.options[Math.round(v - p.min)] || String(v);
                }
                knob.on("input", (e) => this.setParam(node, p.name, e.value));
                knob.on("commit", () => this.changed());
                node.knobs[p.name] = knob;
                knobs.add(knob);
            }
            body.add(knobs);
            const side = section({ flexDirection: "column", gap: 6, alignItems: "center" });
            node.meter = create("pk-meter", { channels: 2, segments: 18, length: 74, thickness: 4, release: 30 });
            side.add(node.meter);
            if (def.reduction) {
                node.gr = create("pk-meter", { channels: 1, segments: 12, length: 40, thickness: 4, floor: -24, ceil: 0,
                                               accent: "#ff9d3f", peak: false, label: "GR" });
                side.add(node.gr);
            }
            body.add(side);
            const foot = section({ flexDirection: "row", marginTop: 6, gap: 8, alignItems: "center" });
            node.scope = create("pk-scope", { w: def.params.length > 6 ? 300 : 196, h: 34, gain: 2 });
            foot.add(node.scope);
            node.status = create("pk-display", { mode: "lcd", chars: 1, size: 10, value: "" });
            node.status.style.display = "none";
            foot.add(node.status);
            panel.add(foot);
            if (node.audio.error) {
                node.status.chars = Math.min(40, node.audio.error.length);
                node.status.value = node.audio.error;
                node.status.style.display = "flex";
            }
        }

        /* The jacks: inputs on the left, the output on the right */
        node.inJacks = [];
        for (let i = 0; i < node.audio.ins.length; i++) {
            const j = create("studio-jack", {});
            j.style.position = "relative";
            j.style.left = -11;
            j.style.top = JACK_Y - 10 + i * JACK_STEP;
            j.studio = { node, input: true, port: i };
            node.inJacks.push(j);
            panel.add(j);
        }
        if (!def.master) {
            const j = create("studio-jack", {});
            j.style.position = "relative";
            j.style.right = -11;
            j.style.top = JACK_Y - 10;
            j.studio = { node, input: false, port: 0 };
            node.outJack = j;
            panel.add(j);
        }

        panel.on("mousedown", (e) => {
            if (e.target !== panel) return;
            this.select(node);
            const x0 = node.x, y0 = node.y;
            UI.drag(e, (dx, dy) => {
                this.moveNode(node, Math.round(x0 + dx / this.view.zoom), Math.round(y0 + dy / this.view.zoom));
            }, () => this.changed());
        });
        this.nodesLayer.add(panel);
    };

    /* The master: limiter, volume, loudness, spectrum */
    Studio.buildMaster = function(node, body) {
        const left = section({ flexDirection: "column", gap: 8 });
        node.spectrum = create("pk-spectrum", { w: 330, h: 120, floor: -96, ceil: -6 });
        left.add(node.spectrum);
        const lufs = section({ flexDirection: "row", gap: 8, alignItems: "flex-end" });
        node.lufs = {};
        for (const [key, label] of [["lufsM", "M"], ["lufsS", "S"], ["lufsI", "I"]]) {
            const col = section({ flexDirection: "column", alignItems: "center", gap: 3 });
            const d = create("pk-display", { value: "---", digits: 4, size: 18 });
            const l = create("pk-display", { mode: "lcd", chars: 6, size: 8, value: "LUFS " + label });
            col.add(d);
            col.add(l);
            node.lufs[key] = d;
            lufs.add(col);
        }
        node.corr = create("pk-meter", { channels: 1, horizontal: true, length: 70, thickness: 5, segments: 14, floor: -1, ceil: 1, peak: false, label: "Phase" });
        lufs.add(node.corr);
        left.add(lufs);
        body.add(left);
        const right = section({ flexDirection: "column", gap: 6, alignItems: "center" });
        node.meter = create("pk-meter", { channels: 2, segments: 30, length: 150, thickness: 6, label: "Out" });
        right.add(node.meter);
        body.add(right);
        const knobs = section({ flexDirection: "column", gap: 4 });
        for (const p of node.def.params) {
            const knob = create("pk-knob", { label: p.label, min: p.min, max: p.max, value: node.params[p.name], defaultValue: p.def,
                                             unit: p.unit || "", size: 40 });
            knob.on("input", (e) => this.setParam(node, p.name, e.value));
            knob.on("commit", () => this.changed());
            node.knobs[p.name] = knob;
            knobs.add(knob);
        }
        node.gr = create("pk-meter", { channels: 1, segments: 10, length: 50, thickness: 4, floor: -12, ceil: 0, accent: "#ff9d3f", peak: false, label: "Lim" });
        knobs.add(node.gr);
        body.add(knobs);
        const info = section({ flexDirection: "column", gap: 4, alignItems: "flex-end" });
        node.cpuDisplay = create("pk-display", { mode: "lcd", chars: 13, size: 10, value: "CPU" });
        node.lat = create("pk-display", { mode: "lcd", chars: 13, size: 10, value: "LAT" });
        info.add(node.cpuDisplay);
        info.add(node.lat);
        body.add(info);
    };

    Studio.setParam = function(node, name, value) {
        node.params[name] = value;
        node.audio.set(name, value);
        if (node.knobs[name] && node.knobs[name].value !== value) {
            node.knobs[name].value = value;
        }
        this.dirty = true;
    };

    Studio.setBypass = function(node, bypass) {
        node.bypass = bypass;
        node.audio.set("bypass", bypass ? 1 : 0);
        if (node.power && node.power.checked == bypass) node.power.checked = !bypass;
        if (node.panel) node.panel.opacity = bypass ? 0.6 : 1;
        this.changed();
    };

    Studio.moveNode = function(node, x, y) {
        node.x = x;
        node.y = y;
        node.panel.style.left = x;
        node.panel.style.top = y;
        this.wake();
    };

    Studio.select = function(node) {
        this.selected = node;
        if (node && node.panel) {
            node.panel.bringToFront && node.panel.bringToFront();
        }
    };

    Studio.remove = function(node) {
        if (node.def.master) return;
        for (const w of this.wires.slice()) {
            if (w.from === node || w.to === node) this.unwire(w);
        }
        node.audio.set("bypass", 1);
        for (const n of node.audio.nodes) {
            if (n.stop) {
                try { n.stop(); } catch (e) { /* not playing */ }
            }
        }
        /* Its nodes are left without wires: the graph doesn't run them anymore */
        node.panel.removeFromParent();
        this.nodes.splice(this.nodes.indexOf(node), 1);
        this.byId.delete(node.id);
        if (this.selected === node) this.selected = null;
        this.changed();
        this.emit("remove", { node });
    };

    /* }}} */
    /* {{{ Wires */

    Studio.jackPos = function(node, input, port) {
        if (input) return [node.x - 1, node.y + JACK_Y + port * JACK_STEP];
        return [node.x + node.w + 1, node.y + JACK_Y];
    };

    Studio.wire = function(from, to, port = 0) {
        if (!from || !to || !to.audio.ins[port] || from.def.master) return null;
        if (this.wires.some((w) => w.from === from && w.to === to && w.port === port)) return null;
        const a = from.audio.out, b = to.audio.ins[port];
        this.dsp.connect(a.output[0], b.input[0]);
        this.dsp.connect(a.output[1], b.input[1]);
        const w = { from, to, port, rope: new PUI.Rope(18, 1.12), level: 0,
                    color: CABLE_COLORS[(this.wires.length * 3 + port) % CABLE_COLORS.length] };
        w.feedback = this.reaches(to, from);
        this.wires.push(w);
        this.updateJacks();
        this.changed();
        this.wake();
        this.emit("wire", { wire: w });
        return w;
    };

    Studio.unwire = function(w) {
        const a = w.from.audio.out, b = w.to.audio.ins[w.port];
        this.dsp.disconnect(a.output[0], b.input[0]);
        this.dsp.disconnect(a.output[1], b.input[1]);
        this.wires.splice(this.wires.indexOf(w), 1);
        this.updateJacks();
        this.changed();
        this.wake();
    };

    /* Whether |b| can be reached from |a| along the wires (a new wire b -> a then closes a loop) */
    Studio.reaches = function(a, b) {
        const seen = new Set([a]);
        const stack = [a];
        while (stack.length) {
            const n = stack.pop();
            if (n === b) return true;
            for (const w of this.wires) {
                if (w.from === n && !seen.has(w.to)) {
                    seen.add(w.to);
                    stack.push(w.to);
                }
            }
        }
        return false;
    };

    Studio.updateJacks = function() {
        for (const n of this.nodes) {
            for (const j of n.inJacks) {
                const wired = this.wires.some((w) => w.to === n && w.port === j.studio.port);
                if (j.wired !== wired) { j.wired = wired; j.requestPaint(); }
            }
            if (n.outJack) {
                const wired = this.wires.some((w) => w.from === n);
                if (n.outJack.wired !== wired) { n.outJack.wired = wired; n.outJack.requestPaint(); }
            }
        }
    };

    /* A cable plugged by the mouse: from an output to an input, or from an input (taking its last cable) */
    Studio.beginCable = function(jack, e) {
        const s = jack.studio;
        const node = s.node;
        let from = s.input ? null : node, fromOut = !s.input;
        let to = null, port = 0;
        if (s.input) {
            const taken = this.wires.filter((w) => w.to === node && w.port === s.port).pop();
            if (taken) {
                from = taken.from;
                fromOut = true;
                this.unwire(taken);
            } else {
                to = node;
                port = s.port;
            }
        }
        const start = fromOut ? this.jackPos(from, false, 0) : this.jackPos(to, true, port);
        const pointer = this.toWorld(e.x, e.y);
        const rope = new PUI.Rope(18, 1.08);
        rope.place(start[0], start[1], pointer[0], pointer[1]);
        this.drag = { from, to, port, fromOut, rope, x0: pointer[0], y0: pointer[1], x: pointer[0], y: pointer[1],
                      color: CABLE_COLORS[(this.wires.length * 3) % CABLE_COLORS.length] };
        this.wake();
    };

    Studio.moveCable = function(dx, dy) {
        const d = this.drag;
        if (!d) return;
        d.x = d.x0 + dx / this.view.zoom;
        d.y = d.y0 + dy / this.view.zoom;
        this.wake();
    };

    Studio.endCable = function() {
        const d = this.drag;
        this.drag = null;
        if (!d) return;
        const hit = this.jackAt(d.x, d.y, d.fromOut);
        if (hit) {
            if (d.fromOut) this.wire(d.from, hit.node, hit.port);
            else this.wire(hit.node, d.to, d.port);
        }
        this.wake();
    };

    /* The jack (input if |input|) nearest to |x, y| (world), within 22 px */
    Studio.jackAt = function(x, y, input) {
        let best = null, bestD = 22 * 22;
        for (const n of this.nodes) {
            const ports = input ? n.audio.ins.length : (n.def.master ? 0 : 1);
            for (let p = 0; p < ports; p++) {
                const [jx, jy] = this.jackPos(n, input, p);
                const d = (jx - x) * (jx - x) + (jy - y) * (jy - y);
                if (d < bestD) { bestD = d; best = { node: n, port: p }; }
            }
        }
        return best;
    };

    /* }}} */
    /* {{{ View: pan and zoom */

    Studio.toWorld = function(wx, wy) {
        const r = UI.windowRect(this.viewportEl);
        const v = this.view;
        return [(wx - r.left - v.x) / v.zoom, (wy - r.top - v.y) / v.zoom];
    };

    Studio.setView = function(x, y, zoom) {
        const v = this.view;
        v.zoom = Math.max(0.25, Math.min(2.5, zoom));
        v.x = Math.round(x);
        v.y = Math.round(y);
        this.world.scale = v.zoom;
        this.world.translateX = v.x;
        this.world.translateY = v.y;
        this.viewportEl.requestPaint();
    };

    /* Zooms by |factor| around |px, py| (pixels of the viewport) */
    Studio.zoomAt = function(px, py, factor) {
        const v = this.view;
        const z = Math.max(0.25, Math.min(2.5, v.zoom * factor));
        const k = z / v.zoom;
        this.setView(px - (px - v.x) * k, py - (py - v.y) * k, z);
    };

    /* Fits the view on the nodes */
    Studio.fit = function() {
        if (!this.nodes.length) return;
        this.measureNodes();
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const n of this.nodes) {
            x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
            x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
        }
        const vp = this.viewportEl.getDimensions();
        const W = vp.width || 1000, H = vp.height || 700;
        const z = Math.max(0.3, Math.min(1.1, Math.min((W - 80) / (x1 - x0), (H - 80) / (y1 - y0))));
        this.setView(W / 2 - (x0 + x1) / 2 * z, H / 2 - (y0 + y1) / 2 * z, z);
    };

    /* }}} */
    /* {{{ Animation: ropes, at each frame while something moves */

    /* The sizes of the panels (known once laid out): returns true if one changed */
    Studio.measureNodes = function() {
        let changed = false;
        for (const n of this.nodes) {
            const d = n.panel.getDimensions();
            if (d.width > 0 && (n.w !== d.width || n.h !== d.height)) {
                n.w = d.width;
                n.h = d.height;
                changed = true;
            }
        }
        return changed;
    };

    Studio.wake = function() {
        if (this._raf) return;
        this._raf = requestAnimationFrame(() => this.tick());
    };

    Studio.tick = function() {
        this._raf = 0;
        const t = performance.now();
        const dt = this._lastTick ? Math.min(0.05, (t - this._lastTick) / 1000) : 1 / 60;
        this._lastTick = t;
        this.measureNodes();
        let moving = false;
        for (const w of this.wires) {
            const a = this.jackPos(w.from, false, 0), b = this.jackPos(w.to, true, w.port);
            w.rope.setEnds(a[0], a[1], b[0], b[1]);
            if (w.rope.moving) {
                w.rope.step(dt);
                moving = moving || w.rope.moving;
            }
        }
        const d = this.drag;
        if (d) {
            const start = d.fromOut ? this.jackPos(d.from, false, 0) : this.jackPos(d.to, true, d.port);
            d.rope.setEnds(start[0], start[1], d.x, d.y);
            d.rope.step(dt);
            moving = true;
        }
        this.cables.requestPaint();
        if (moving) {
            this.wake();
        } else {
            this._lastTick = 0;
        }
    };

    /* }}} */
    /* {{{ Meters: the analysers read 30 times a second */

    const scopeBuf = new Float32Array(128);
    const specBuf = new Float32Array(1024);

    Studio.poll = function() {
        let cablesChanged = false;
        if (this.measureNodes()) this.wake();
        for (const n of this.nodes) {
            const an = n.audio.out;
            const m = an.meters;
            n.peak = Math.max(m.peakL, m.peakR);
            n.cpuUs = (m.cpu || 0) + (n.audio.dsp && n.audio.dsp.meters ? n.audio.dsp.meters.cpu || 0 : 0);
            if (n.meter) n.meter.setDb(m.peakL, m.peakR);
            if (n.scope && an.getScope(scopeBuf, -1, true)) n.scope.input(scopeBuf);
            if (n.gr) {
                const src = n.def.master ? n.audio.limiter : n.audio.dsp;
                const red = src && src.meters ? src.meters.reduction || 0 : 0;
                n.gr.setDb(-Math.abs(red));
            }
            if (n.def.master) {
                this.master = n;
                this.masterMeters = m;
                for (const key in n.lufs) {
                    const v = m[key];
                    n.lufs[key].value = v > -70 ? v.toFixed(1) : "---";
                }
                n.corr.setDb(m.correlation);
                if ((this._specTick = (this._specTick || 0) + 1) % 2 == 0 && an.getSpectrum(specBuf, -1, 0.6)) {
                    n.spectrum.input(specBuf, this.dsp.sampleRate);
                }
                const blockMs = this.dsp.bufferSize / this.dsp.sampleRate * 1000;
                n.cpuDisplay.value = "CPU " + (this.dsp.cpuLoad * 100).toFixed(1) + "% " + (this.dsp.cpuLoad * blockMs).toFixed(2) + "ms";
                n.lat.value = "LAT " + (this.dsp.latency * 1000).toFixed(1) + " ms";
            }
            /* The level of each node: the cables from it glow with it */
            const lv = n.peak > -60 ? Math.pow(10, n.peak / 20) : 0;
            const q = Math.round(Math.min(1, lv) * 8) / 8;
            if (n.level !== q) {
                n.level = q;
                cablesChanged = true;
                if (n.outJack) { n.outJack.level = q; n.outJack.requestPaint(); }
            }
        }
        if (cablesChanged) {
            for (const w of this.wires) w.level = w.from.level || 0;
            this.cables.requestPaint();
        }
    };

    /* }}} */
    /* {{{ Patches */

    Studio.serialize = function() {
        return {
            version: 1, bpm: this.bpm,
            nodes: this.nodes.map((n) => ({ id: n.id, kind: n.kind, x: n.x, y: n.y, params: Object.assign({}, n.params), bypass: n.bypass })),
            wires: this.wires.map((w) => [w.from.id, w.to.id, w.port])
        };
    };

    Studio.clear = function() {
        for (const n of this.nodes.slice()) {
            if (!n.def.master) this.remove(n);
        }
        for (const w of this.wires.slice()) this.unwire(w);
    };

    Studio.load = function(patch) {
        this.loading = true;
        this.clear();
        this.nextId = 1;
        this.setBpm(patch.bpm || 120);
        const ids = new Map();
        for (const s of patch.nodes) {
            let n;
            if (s.kind == "master") {
                n = this.nodes.find((x) => x.kind == "master") || this.add("master", s.x, s.y, s);
                this.moveNode(n, s.x, s.y);
                for (const k in s.params || {}) this.setParam(n, k, s.params[k]);
            } else {
                n = this.add(s.kind, s.x, s.y, s);
            }
            ids.set(s.id, n);
        }
        for (const [a, b, port] of patch.wires) {
            this.wire(ids.get(a), ids.get(b), port || 0);
        }
        this.loading = false;
        this.sync();
        setTimeout(() => this.fit(), 60);
        this.emit("load", {});
    };

    Studio.changed = function() {
        if (this.loading) return;
        this.dirty = true;
        if (this.presetBar) this.presetBar.dirty = true;
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => this.save(), 800);
    };

    Studio.file = "private://studio-patch.json";

    Studio.save = function() {
        if (this.noSave) return false;
        try {
            const f = new File(this.file);
            f.openSync("w+");
            f.writeSync(JSON.stringify(this.serialize()));
            f.close();
            return true;
        } catch (e) {
            console.log("[studio] cannot save the patch: " + e);
            return false;
        }
    };

    Studio.restore = function() {
        try {
            const text = File.readSync(this.file, { encoding: "utf8" });
            const patch = JSON.parse(text);
            if (patch && patch.nodes && patch.nodes.length) {
                this.load(patch);
                return true;
            }
        } catch (e) {
            /* No patch saved yet */
        }
        return false;
    };

    /* }}} */
    /* {{{ Clock and keyboard */

    Studio.setBpm = function(bpm) {
        this.bpm = bpm;
        for (const n of this.nodes) if (n.def.clock) n.audio.set("bpm", bpm);
        if (this.bpmKnob && this.bpmKnob.value !== bpm) this.bpmKnob.value = bpm;
    };

    Studio.setRunning = function(on) {
        this.running = on;
        for (const n of this.nodes) if (n.def.clock) n.audio.set("run", on ? 1 : 0);
        if (on) this.sync();
        if (this.playButton && this.playButton.checked !== on) this.playButton.checked = on;
    };

    /* Every sequencer starts its pattern again at the same block */
    Studio.sync = function() {
        for (const n of this.nodes) if (n.def.clock) n.audio.set("sync", 1);
    };

    Studio.note = function(note, velocity) {
        for (const n of this.nodes) {
            if (n.def.keys && !n.bypass) n.audio.set("note", [note, velocity]);
        }
    };

    /* }}} */
    /* {{{ Start */

    Studio.start = function() {
        const $ = (id) => document.getElementById(id);
        this.dsp = Audio.getContext(256, 2, 48000);

        /* The canvas */
        const vp = $("viewport");
        this.viewportEl = vp;
        vp.style.overflow = false;
        const world = section({ position: "relative", left: 0, top: 0, width: WORLD_W, height: WORLD_H });
        world.originX = 0;
        world.originY = 0;
        this.world = world;
        this.nodesLayer = section({ position: "relative", left: 0, top: 0, width: WORLD_W, height: WORLD_H });
        world.add(this.nodesLayer);
        this.cables = create("studio-cables", {});
        this.cables.style.position = "relative";
        this.cables.style.left = 0;
        this.cables.style.top = 0;
        this.cables.pointerEvents = false;
        world.add(this.cables);
        vp.add(world);

        /* Pan with the background, zoom with the wheel */
        const isBackground = (t) => t === vp || t === world || t === this.nodesLayer || t === this.cables;
        vp.on("mousedown", (e) => {
            if (!isBackground(e.target)) return;
            this.select(null);
            const v0 = Object.assign({}, this.view);
            UI.drag(e, (dx, dy) => this.setView(v0.x + dx, v0.y + dy, v0.zoom));
        });
        vp.scrollableY = true;
        vp.on("scroll", (e) => {
            vp.scrollTop = 0;
            const r = UI.windowRect(vp);
            const px = (e.x !== undefined ? e.x : window.mouseX || 0) - r.left;
            const py = (e.y !== undefined ? e.y : window.mouseY || 0) - r.top;
            const d = e.relY || 0;
            if (d) this.zoomAt(px, py, Math.pow(1.0015, -d));
        });

        /* The palette */
        const palette = $("palette");
        for (const [title, kinds] of StudioDSP.groups) {
            const h = create("pk-display", { mode: "lcd", chars: 12, size: 9, value: title.toUpperCase(), align: "left" });
            h.style.marginTop = 6;
            palette.add(h);
            for (const kind of kinds) {
                palette.add(create("studio-palette-item", { kind }));
            }
        }

        /* The bar */
        this.presetBar = $("presets");
        this.presetBar.presets = StudioPresets.map((p) => p.name);
        this.presetBar.on("preset", (e) => this.load(StudioPresets[e.index].patch));
        this.presetBar.on("save", () => { this.save(); this.presetBar.dirty = false; });
        this.presetBar.on("ab", (e) => {
            /* Two patches to compare: the one left is kept */
            const other = e.slot == "A" ? "B" : "A";
            this.slots = this.slots || {};
            this.slots[other] = this.serialize();
            if (this.slots[e.slot]) this.load(this.slots[e.slot]);
        });
        this.bpmKnob = $("bpm");
        this.bpmKnob.on("input", (e) => this.setBpm(Math.round(e.value)));
        this.playButton = $("play");
        this.playButton.on("toggle", (e) => this.setRunning(e.on));
        $("fit").on("toggle", () => this.fit());
        $("clear").on("toggle", () => this.clear());

        const keys = $("keys");
        keys.on("noteon", (e) => this.note(e.note, e.velocity));
        keys.on("noteoff", (e) => this.note(e.note, 0));

        window.on("keydown", (e) => {
            /* Delete removes the node selected, unless a control has the keyboard (Delete resets a knob) */
            if (e.keyCode == 46 && !UI.focused() && this.selected && !this.selected.def.master) this.remove(this.selected);
        });

        /* The master is always there */
        this.add("master", 2880, 1640);

        const arg = (name) => {
            const a = process.argv.find((x) => x.startsWith("--" + name + "="));
            return a ? a.slice(name.length + 3) : null;
        };
        const preset = arg("preset");
        this.noSave = process.argv.indexOf("--selftest") >= 0;
        if (preset !== null) {
            const i = StudioPresets.findIndex((p) => p.name.toLowerCase().replace(/\s+/g, "-") == preset.toLowerCase() || String(StudioPresets.indexOf(p)) == preset);
            this.presetBar.index = Math.max(0, i);
            this.load(StudioPresets[Math.max(0, i)].patch);
        } else if (this.noSave || !this.restore()) {
            this.load(StudioPresets[0].patch);
        }
        this.presetBar.dirty = false;

        setInterval(() => this.poll(), 33);
        window.on("resize", () => this.viewportEl.requestPaint());
        this.emit("ready", {});
    };

    /* }}} */
})();

window.on("ready", () => Studio.start());
