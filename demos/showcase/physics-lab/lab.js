/*
 * Physics lab: a tab bar, one scene per tab, drawn by one view. A scene is an object:
 *   { id, name, init(w, h), step(dt), draw(ctx, w, h), down(x, y), move(x, y), up(), controls(add), count(), info(),
 *     auto(t) }
 * The lab calls step() at a fixed rate (120 Hz) and draws each frame. The auto demo runs a scripted scene (no
 * input needed, for screenshots); the first press of the mouse stops it.
 */
"use strict";

const Lab = {
    scenes: [],
    cur: null,
    view: null,
    auto: true,
    t: 0,
    // Measures: ms per step (average over the last 120 frames), fps
    stat: { accR: 0, stepMs: 0, fps: 0, acc: 0, n: 0, frames: 0, since: 0 },
    register(scene) { Lab.scenes.push(scene); },
    /*
     * Events for the sound: Lab.on("impact", (e) => ...). Every event has { scene, x, y } (pixels in the view) and:
     *   "impact"  { speed, kind }   something hit something: speed in px/s, kind "floor", "wall", "peg", "blob", "brick", "ball"...
     *   "tear"    { count }          links of the cloth that broke in a step
     *   "splash"  { speed, amount }  fluid hitting a wall or the pool
     *   "break"   { speed }          a brick separated from the wall
     *   "spawn"   { kind }           a new body
     * Events are rate limited by the scenes (a few per second and body): a handler can play a sound for each one.
     */
    // Continuous values for the sound, refreshed every frame: Lab.audioState = { scene, motion 0..1, flow 0..1, ... }
    audioState: { scene: "", motion: 0 },
    handlers: {},
    on(type, fn) { (Lab.handlers[type] = Lab.handlers[type] || []).push(fn); return fn; },
    off(type, fn) { const l = Lab.handlers[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
    emit(type, detail) {
        const l = Lab.handlers[type];
        if (!l) return;
        detail.scene = Lab.cur ? Lab.cur.id : "";
        detail.type = type;
        detail.world = { w: Lab.view ? Lab.view.w : 0, h: Lab.view ? Lab.view.h : 0 };
        detail.pan = detail.world.w ? Math.max(-1, Math.min(1, detail.x / detail.world.w * 2 - 1)) : 0;
        if (!detail.material) detail.material = MATERIALS[detail.kind] || (type == "break" ? "stone" : type == "tear" ? "cloth" : type == "splash" ? "water" : "rubber");
        if (detail.speed !== undefined && detail.intensity === undefined) detail.intensity = Math.max(0, Math.min(1, detail.speed / 1500));
        for (const fn of l.slice()) fn(detail);
    }
};
const STEP = 1 / 120;
const MATERIALS = { floor: "rubber", wall: "rubber", peg: "glass", blob: "rubber", ball: "metal", brick: "stone", ground: "stone" };

class LabView extends UI.Component {
    get interactive() { return true; }
    constructor(a) {
        super(a);
        this.style.flexGrow = 1;
        this.w = 0; this.h = 0;
    }
    local(e) {
        const b = UI.bounds(this);
        return { x: e.x - b.left, y: e.y - b.top };
    }
    onPointerDown(e) {
        Lab.auto = false;
        if (Lab.autoSwitch) Lab.autoSwitch.checked = false;
        const p = this.local(e);
        Lab.cur && Lab.cur.down && Lab.cur.down(p.x, p.y);
    }
    onPointerMove(dx, dy, e) {
        const p = this.local(e);
        Lab.cur && Lab.cur.move && Lab.cur.move(p.x, p.y);
    }
    onPointerUp(dx, dy, e) { Lab.cur && Lab.cur.up && Lab.cur.up(); }
    paint(ctx, w, h) {
        if (!Lab.cur) return;
        if (w != this.w || h != this.h) {
            this.w = w; this.h = h;
            Lab.cur.init(w, h);
        }
        Lab.cur.draw && Lab.cur.draw(ctx, w, h);
    }
}
UI.define("lab-view", LabView);

/* The statistics: bodies, ms per step, frames per second. A component of its own, above the view: a scene can put a
   WebGL canvas in the view, which would hide what the view draws */
class LabStats extends UI.Component {
    get interactive() { return false; }
    constructor(a) {
        super(a);
        Object.assign(this.style, { position: "absolute", left: 14, top: 70, width: 210, height: 112, pointerEvents: false });
        this.pointerEvents = false;
    }
    // The lines of the panel; the panel is as wide as the longest (a 12 px monospace font is 7.2 px per character)
    textLines() {
        const s = Lab.stat, c = Lab.cur;
        if (!c) return [];
        const lines = [c.name, c.count() + " bodies", s.stepMs.toFixed(2) + " ms per step", Math.round(s.fps) + " fps"];
        const extra = c.info && c.info();
        if (extra) lines.push(extra);
        return lines;
    }
    fitToText() {
        const lines = this.textLines(), n = Math.max(0, ...lines.map((l) => l.length));
        const w = Math.max(150, Math.ceil((n * 7.3 + 28) / 10) * 10), h = 14 + lines.length * 18;
        // Under the bar, which wraps in a narrow window
        const bar = document.getElementById("bar"), bb = bar ? bar.getDimensions() : null, top = bb && bb.height == bb.height ? Math.round(bb.top + bb.height + 14) : 70;
        if (w != this.style.width || h != this.style.height || top != this.style.top) { this.style.width = w; this.style.height = h; this.style.top = top; }
    }
    paint(ctx, w, h) {
        const s = Lab.stat, c = Lab.cur;
        if (!c) return;
        const lines = this.textLines();
        ctx.fillStyle = "rgba(10, 10, 16, 0.72)";
        ctx.fillRect(0, 0, w, 14 + lines.length * 18, 10);
        UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamilyMono });
        ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
        lines.forEach((l, i) => {
            ctx.fillStyle = i == 0 ? "#ffffff" : "#9aa4b2";
            ctx.fillText(l, 12, 22 + i * 18);
        });
    }
}
UI.define("lab-stats", LabStats);

function selectScene(scene) {
    if (Lab.cur && Lab.cur.leave) Lab.cur.leave();
    Lab.cur = scene;
    if (scene.enter) scene.enter(Lab.view);
    Lab.t = 0;
    Lab.view.w = 0; Lab.view.h = 0;
    const row = document.getElementById("controls");
    for (const c of row.getChildren().slice()) row.remove(c);
    const sw = UI.create("switch", { checked: Lab.auto }, "Auto demo");
    sw.on("input", (e) => { Lab.auto = e.checked; Lab.t = 0; if (scene.init && Lab.view.w) scene.init(Lab.view.w, Lab.view.h); });
    Lab.autoSwitch = sw;
    row.add(sw);
    scene.controls && scene.controls((el) => row.add(el));
    Lab.emit("scene", { x: 0, y: 0, id: scene.id });
    for (const b of Lab.tabButtons) b.variant = b.scene === scene ? "default" : "ghost";
    Lab.view.requestPaint();
}

function startLab() {
    Lab.view = document.getElementById("view");
    Lab.statsView = document.getElementById("stats");
    const tabs = document.getElementById("tabs");
    Lab.tabButtons = Lab.scenes.map((s) => {
        const b = UI.create("button", { variant: "ghost", size: "sm" }, s.name);
        b.scene = s;
        b.on("press", () => selectScene(s));
        tabs.add(b);
        return b;
    });
    // --size=WxH resizes the window (tests)
    const size = process.argv.find((a) => a.startsWith("--size="));
    if (size) { const [sw, sh] = size.slice(7).split("x").map(Number); if (sw > 0 && sh > 0) setTimeout(() => window.setSize(sw, sh), 1200); }
    const want = process.argv.find((a) => a.startsWith("--scene="));
    selectScene((want && Lab.scenes.find((s) => s.id == want.split("=")[1])) || Lab.scenes[0]);
    if (process.argv.indexOf("--manual") != -1) Lab.auto = false, Lab.autoSwitch.checked = false;

    // --log-events prints the events of the scenes (what a sound designer hooks on)
    if (process.argv.indexOf("--log-events") != -1) {
        const seen = {};
        for (const type of ["impact", "tear", "splash", "break", "spawn", "gear", "charge", "collapse", "replay"]) Lab.on(type, (e) => { seen[type] = (seen[type] || 0) + 1; if (seen[type] <= 5) console.log("[event] " + type + " " + JSON.stringify(e)); });
        setInterval(() => console.log("[events] " + JSON.stringify(seen)), 4000);
    }
    let last = null, acc = 0;
    const loop = (ts) => {
        requestAnimationFrame(loop);
        const sc = Lab.cur;
        if (last === null) { last = ts; return; }
        const dt = Math.min(0.05, (ts - last) / 1000);
        last = ts;
        const st = Lab.stat;
        if (Lab.view.w) {
            acc += dt;
            let steps = 0;
            const t0 = Date.now();
            while (acc >= STEP && steps < 6) {
                Lab.t += STEP;
                if (Lab.auto && sc.auto) sc.auto(Lab.t);
                sc.step(STEP);
                acc -= STEP; steps++;
            }
            if (steps == 0) {
                // no step this frame: the cost is not measured
            } else {
                st.acc += (Date.now() - t0) / steps; st.n++;
            }
            if (acc > STEP) acc = 0;
        }
        st.frames++;
        if (!st.since) st.since = ts;
        if (ts - st.since >= 1000) {
            st.fps = st.frames * 1000 / (ts - st.since);
            st.stepMs = (st.n ? st.acc / st.n : 0) + st.accR / Math.max(1, st.frames);
            st.frames = 0; st.acc = 0; st.accR = 0; st.n = 0; st.since = ts;
        }
        if (sc.render && Lab.view.w) { const r0 = Date.now(); sc.render(dt); st.accR += Date.now() - r0; }
        Lab.audioState = Object.assign({ scene: sc.id, motion: 0 }, sc.audio ? sc.audio() : {});
        Lab.view.requestPaint();
        if (Lab.statsView) { Lab.statsView.fitToText(); Lab.statsView.requestPaint(); }
    };
    requestAnimationFrame(loop);
}
