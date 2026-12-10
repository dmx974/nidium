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
    stat: { stepMs: 0, fps: 0, acc: 0, n: 0, frames: 0, since: 0 },
    register(scene) { Lab.scenes.push(scene); }
};
const STEP = 1 / 120;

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
        Lab.cur.draw(ctx, w, h);
        overlay(ctx, w, h);
    }
}
UI.define("lab-view", LabView);

/* The statistics: bodies, ms per step, frames per second */
function overlay(ctx, w, h) {
    const s = Lab.stat, c = Lab.cur;
    const lines = [c.name, c.count() + " bodies", s.stepMs.toFixed(2) + " ms per step", Math.round(s.fps) + " fps"];
    const extra = c.info && c.info();
    if (extra) lines.push(extra);
    const bw = 190, bh = 14 + lines.length * 18;
    ctx.fillStyle = "rgba(10, 10, 16, 0.72)";
    ctx.fillRect(14, 14, bw, bh, 10);
    UI.setFont(ctx, { fontSize: 12, fontFamily: UI.theme.fontFamilyMono });
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    lines.forEach((l, i) => {
        ctx.fillStyle = i == 0 ? "#ffffff" : "#9aa4b2";
        ctx.fillText(l, 26, 36 + i * 18);
    });
}

function selectScene(scene) {
    Lab.cur = scene;
    Lab.t = 0;
    Lab.view.w = 0; Lab.view.h = 0;
    const row = document.getElementById("controls");
    for (const c of row.getChildren().slice()) row.remove(c);
    const sw = UI.create("switch", { checked: Lab.auto }, "Auto demo");
    sw.on("input", (e) => { Lab.auto = e.checked; Lab.t = 0; if (scene.init && Lab.view.w) scene.init(Lab.view.w, Lab.view.h); });
    Lab.autoSwitch = sw;
    row.add(sw);
    scene.controls && scene.controls((el) => row.add(el));
    for (const b of Lab.tabButtons) b.variant = b.scene === scene ? "default" : "ghost";
    Lab.view.requestPaint();
}

function startLab() {
    Lab.view = document.getElementById("view");
    const tabs = document.getElementById("tabs");
    Lab.tabButtons = Lab.scenes.map((s) => {
        const b = UI.create("button", { variant: "ghost", size: "sm" }, s.name);
        b.scene = s;
        b.on("press", () => selectScene(s));
        tabs.add(b);
        return b;
    });
    const want = process.argv.find((a) => a.startsWith("--scene="));
    selectScene((want && Lab.scenes.find((s) => s.id == want.split("=")[1])) || Lab.scenes[0]);
    if (process.argv.indexOf("--manual") != -1) Lab.auto = false, Lab.autoSwitch.checked = false;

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
            st.stepMs = st.n ? st.acc / st.n : 0;
            st.frames = 0; st.acc = 0; st.n = 0; st.since = ts;
        }
        Lab.view.requestPaint();
    };
    requestAnimationFrame(loop);
}
