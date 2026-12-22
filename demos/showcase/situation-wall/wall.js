/*
 * Situation wall : the 3D scenes of the four control rooms (ORBITAL, SKYWATCH, MERIDIAN, SENTINEL) as four tiles of one
 * window. One WebGL 2 canvas, one context, one render loop : each tile is a CRGL.Scene that shares the programs and the
 * meshes of the first one and is composed in its rectangle of the canvas. The simulations are headless (sims.js) and
 * stepped at 10 to 20 Hz. A ticker at the bottom collects the alerts of the four rooms. A click (or 1 to 4) maximises a
 * tile with an animation, Esc or the BACK button returns. Hidden tiles are not drawn.
 *
 * For the sound : window.sfx("alert", { room, text, level }), window.sfx("maximise", { room }), window.sfx("restore",
 * { room }), and window.WALL.on("alert" | "maximise" | "restore", fn).
 */
(function() {
"use strict";
const { C, pad, panel, text, frame, drawBg, makeStreams } = window.HUD;
const sfx = (n, d) => { if (window.sfx) window.sfx(n, d); };
const M = 16, GAP = 10, TOP = 62, TICK = 44;
let W = window.innerWidth, H = window.innerHeight, BODY = null;
const inner = (r) => ({ x: r.x + 4, y: r.y + 30, w: r.w - 8, h: r.h - 34 });
const ease = (u) => u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
const lerp = (a, b, u) => a + (b - a) * u;

/* ---- the events */
const handlers = {};
const WALL = window.WALL = { alerts: [], maximised: -1, on(n, fn) { (handlers[n] = handlers[n] || []).push(fn); }, emit(n, d) { sfx(n, d); for (const f of handlers[n] || []) f(d); } };

/* ---- the four rooms */
const ROOMS = [
    { id: "ORBITAL", title: "ORBITAL  MISSION CONTROL", sim: "mission", color: "#4fe3ff", scene: window.MISSION3, opts: { bloom: 0.85, threshold: 0.62, samples: 4 }, shadow: 0 },
    { id: "SKYWATCH", title: "SKYWATCH  AIRSPACE", sim: "air", color: "#46f08c", scene: window.AIR3, opts: { bloom: 0.8, threshold: 0.6, samples: 4 }, shadow: 2048 },
    { id: "MERIDIAN", title: "MERIDIAN  GRID", sim: "grid", color: "#ffb13b", scene: window.GRID3, opts: { bloom: 0.8, threshold: 0.6, samples: 4 }, shadow: 2048 },
    { id: "SENTINEL", title: "SENTINEL  CYBER", sim: "cyber", color: "#ff4040", scene: window.CYBER3, opts: { bloom: 0.7, threshold: 0.7, samples: 4 }, shadow: 0 },
];
const LEVEL_COL = [C.cyan, C.amber, C.red];
/* the tiles follow the window */
let seenW = 0, seenH = 0;
function computeLayout() {
    seenW = window.innerWidth; seenH = window.innerHeight;
    W = Math.max(480, window.innerWidth); H = Math.max(360, window.innerHeight);
    BODY = { x: M, y: TOP, w: W - 2 * M, h: H - M - TICK - 10 - TOP };
    const tw = Math.floor((BODY.w - GAP) / 2), th = Math.floor((BODY.h - GAP) / 2);
    ROOMS.forEach((r, i) => { r.slot = { x: BODY.x + (i % 2) * (tw + GAP), y: BODY.y + (i >> 1) * (th + GAP), w: tw, h: th }; });
}
ROOMS.forEach((r) => { r.flash = -10; r.count = 0; });
computeLayout();

const P = {};
let gl = null, gcanvas = null, streams = null, GW = 0, GH = 0;
const anim = { i: -1, t0: 0, dir: 0 };      // dir 1 : growing, -1 : shrinking
let maxI = -1;                               // the tile that is maximised (or growing)

function alert(room, textS, level) {
    const r = ROOMS[room];
    const a = { room: r.id, text: textS, level, t: Date.now() / 1000, color: r.color };
    WALL.alerts.unshift(a); if (WALL.alerts.length > 16) WALL.alerts.pop();
    r.flash = a.t; r.count++;
    WALL.emit("alert", { room: r.id, text: textS, level });
}

function build() {
    const root = document.canvas;
    P.root = root;
    window.CYBER3.makeLand();
    /* the two full window canvases are made as big as a screen and never resized (a resized one ends over the others) */
    GW = Math.max(W, (window.screen && screen.width) || 0, 1920); GH = Math.max(H, (window.screen && screen.height) || 0, 1080);
    P.bg = panel(root, 0, 0, GW, GH); P.bgv = { ctx: P.bg.ctx, w: W, h: H };
    streams = makeStreams(W, H, 60);
    ROOMS.forEach((r, i) => { r.frame = panel(root, r.slot.x, r.slot.y, r.slot.w, r.slot.h, r.title, ""); });
    P.maxb = panel(root, BODY.x, BODY.y, BODY.w, BODY.h); P.maxb.ctx.fillStyle = "#03080c"; P.maxb.ctx.fillRect(0, 0, BODY.w, BODY.h); P.maxb.canvas.opacity = 0;
    P.maxf = panel(root, BODY.x, BODY.y, BODY.w, BODY.h, "", ""); P.maxf.canvas.opacity = 0;
    P.hdr = panel(root, M, 10, W - 2 * M, 44);
    P.tick = panel(root, M, H - M - TICK, W - 2 * M, TICK);
    /* the one WebGL 2 canvas, over the frames : transparent where no tile is drawn */
    gcanvas = new Canvas(GW, GH); gcanvas.position = "relative"; gcanvas.left = 0; gcanvas.top = 0; root.add(gcanvas);
    gl = gcanvas.getContext("webgl2", { antialias: false, pixelRatio: window.devicePixelRatio || 1 });
    let first = null;
    ROOMS.forEach((r, i) => {
        const g = inner(r.slot);
        r.v = new CRGL.Scene(null, g.x, g.y, g.w, g.h, Object.assign({ canvas: gcanvas, gl, canvasH: GH, share: first, shadow: 0 }, r.opts));
        if (!first) first = r.v;
        r.view = r.scene.make();
        r.ov = panel(root, g.x, g.y, g.w, g.h); r.ov.canvas.pointerEvents = false;
        r.simulation = window.WallSims[r.sim]((t, lvl) => alert(i, t, lvl));
        r.acc = 0;
    });
    mouse(root);
    window.on("resize", relayout);
    window.addEventListener("keydown", (e) => {
        if (e.keyCode === 27) restore();
        else if (e.keyCode >= 49 && e.keyCode <= 52) maximise(e.keyCode - 49);
    });
}

/* ---- maximise / restore */
function maximise(i) {
    if (i < 0 || i >= ROOMS.length) return;
    if (anim.dir !== 0 || maxI >= 0) return;
    const r = ROOMS[i]; maxI = i; WALL.maximised = i;
    anim.i = i; anim.t0 = Date.now() / 1000; anim.dir = 1;
    const g = inner(BODY); r.v.resize(g.w, g.h); if (r.shadow) r.v.enableShadow(r.shadow);
    for (const q of ROOMS) q.ov.canvas.opacity = 0;
    WALL.emit("maximise", { room: r.id });
}
function restore() {
    if (anim.dir !== 0 || maxI < 0) return;
    const r = ROOMS[maxI];
    anim.i = maxI; anim.t0 = Date.now() / 1000; anim.dir = -1;
    r.ov.canvas.opacity = 0; P.maxf.canvas.opacity = 0; P.maxb.canvas.opacity = 0;
    WALL.emit("restore", { room: r.id });
}
function mouse(root) {
    const pos = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    root.addEventListener("mousedown", (e) => {
        const [x, y] = pos(e);
        if (maxI >= 0) { if (x > W - M - 150 && y < 56) restore(); return; }
        ROOMS.forEach((r, i) => { const s = r.slot; if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) maximise(i); });
    });
}
/* the rectangle where a tile is composed, and whether it is drawn */
function rectOf(i, now) {
    const r = ROOMS[i], a = inner(r.slot), b = inner(BODY);
    if (anim.i === i && anim.dir !== 0) {
        const u = ease(Math.min(1, (now - anim.t0) / 0.5)), k = anim.dir > 0 ? u : 1 - u;
        return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) };
    }
    return maxI === i ? b : a;
}
function finishAnim(now) {
    if (anim.dir === 0 || now - anim.t0 < 0.5) return;
    const r = ROOMS[anim.i];
    if (anim.dir > 0) {
        const g = inner(BODY); P.maxb.canvas.opacity = 1; P.maxf.canvas.opacity = 1; resizePanel(r.ov, g);
        r.ov.canvas.opacity = 1;
    } else {
        const g = inner(r.slot); r.v.resize(g.w, g.h);
        resizePanel(r.ov, g);
        for (const q of ROOMS) q.ov.canvas.opacity = 1;
        maxI = -1; WALL.maximised = -1;
    }
    anim.dir = 0; anim.i = -1;
}
function relayout() {
    computeLayout();
    /* an animation in progress is finished at once */
    if (anim.dir < 0) { maxI = -1; WALL.maximised = -1; }
    anim.dir = 0; anim.i = -1;
    P.bgv.w = W; P.bgv.h = H; streams = makeStreams(W, H, 60);
    resizePanel(P.hdr, { x: M, y: 10, w: W - 2 * M, h: 44 }); resizePanel(P.tick, { x: M, y: H - M - TICK, w: W - 2 * M, h: TICK });
    resizePanel(P.maxb, BODY); P.maxb.ctx.fillStyle = "#03080c"; P.maxb.ctx.fillRect(0, 0, BODY.w, BODY.h); resizePanel(P.maxf, BODY);
    P.maxb.canvas.opacity = P.maxf.canvas.opacity = maxI >= 0 ? 1 : 0;
    ROOMS.forEach((r, i) => {
        resizePanel(r.frame, r.slot);
        const g = inner(maxI === i ? BODY : r.slot);
        r.v.resize(g.w, g.h); r.v.place(g.x, g.y, g.w, g.h);
        resizePanel(r.ov, g); r.ov.canvas.opacity = maxI < 0 || maxI === i ? 1 : 0;
    });
    drawFrames(Date.now() / 1000);
}
function resizePanel(p, g) {
    p.canvas.left = g.x; p.canvas.top = g.y; p.canvas.width = g.w; p.canvas.height = g.h; p.w = g.w; p.h = g.h; p.x = g.x; p.y = g.y;
    p.ctx.fontFamily = C.font;
}

/* ---- the 2D parts */
function drawHeader(now, fps) {
    const p = P.hdr, ctx = p.ctx, w = p.w;
    frame(p);
    text(ctx, "SITUATION WALL", 18, 22, 20, C.hi);
    if (w > 1000) text(ctx, "4 ROOMS  1 CONTEXT", 200, 23, 11, C.dim);
    const d = new Date(), cl = pad(d.getHours(), 2) + ":" + pad(d.getMinutes(), 2) + ":" + pad(d.getSeconds(), 2);
    text(ctx, cl, w > 1000 ? w / 2 : w - 20, 23, 18, C.cyan, w > 1000 ? "center" : "right");
    if (w > 1100) ROOMS.forEach((r, i) => {
        const x = w - 620 + i * 112, hot = now - r.flash < 2;
        ctx.fillStyle = hot ? r.color : "rgba(79,227,255,0.15)"; ctx.fillRect(x, 14, 3, 18);
        text(ctx, r.id, x + 9, 17, 10, hot ? C.hi : C.dim); text(ctx, r.simulation.status(), x + 9, 31, 10, r.color);
    });
    if (maxI < 0 && w > 1000) text(ctx, fps + " FPS", w - 18, 23, 11, C.dim, "right");
    if (maxI >= 0 && anim.dir === 0) {
        ctx.fillStyle = "rgba(79,227,255,0.18)"; ctx.fillRect(w - 168, 8, 150, 28); ctx.strokeStyle = C.cyan; ctx.lineWidth = 1; ctx.strokeRect(w - 167.5, 8.5, 149, 27);
        text(ctx, "BACK    ESC", w - 93, 22, 12, C.hi, "center");
    }
}
function drawFrames(now) {
    ROOMS.forEach((r, i) => {
        const hot = now - r.flash < 1.6;
        r.frame.title = r.title; r.frame.tag = r.simulation.status();
        frame(r.frame, hot ? r.color : undefined);
    });
    if (maxI >= 0) { const r = ROOMS[maxI]; P.maxf.title = r.title; P.maxf.tag = r.simulation.status(); frame(P.maxf, r.color); }
}
function drawTicker(now) {
    const p = P.tick, ctx = p.ctx, w = p.w, h = p.h;
    frame(p, C.line);
    const A = WALL.alerts;
    ctx.fillStyle = "rgba(255,64,64," + (A.length && now - A[0].t < 3 ? 0.12 + 0.1 * Math.sin(now * 12) : 0.06) + ")"; ctx.fillRect(2, 2, 400, h - 4);
    text(ctx, "ALERTS", 16, h / 2, 11, C.dim);
    if (!A.length) { text(ctx, "NO ALERT", 80, h / 2, 12, C.dim); return; }
    const a = A[0], col = LEVEL_COL[a.level];
    ctx.fillStyle = a.color; ctx.fillRect(74, 10, 3, h - 20);
    text(ctx, a.room, 84, 14, 9, a.color); text(ctx, a.text.slice(0, 44), 84, h - 14, 12, now - a.t < 3 ? C.hi : col);
    /* the history scrolls left behind the latest one */
    const gx = 412, gw = w - gx - 14, SP = 6.3;
    let total = 0; for (let i = 1; i < A.length; i++) total += (A[i].room.length + A[i].text.length + 4) * SP + 36;
    if (total < 1) return;
    const off = (now * 70) % total;
    ctx.save(); ctx.beginPath(); ctx.rect(gx, 4, gw, h - 8); ctx.clip();
    for (let rep = 0; rep < 2 && total < gw * 2 + 600; rep++) {
        let x = gx - off + rep * total;
        for (let i = 1; i < A.length; i++) {
            const it = A[i], s = it.text.slice(0, 60), lw = (it.room.length + s.length + 4) * SP + 36;
            if (x + lw > gx && x < gx + gw) { ctx.fillStyle = it.color; ctx.fillRect(x, 14, 3, 16); text(ctx, it.room, x + 9, 14, 9, it.color); text(ctx, s, x + 9, 28, 11, LEVEL_COL[it.level]); }
            x += lw;
        }
    }
    ctx.restore();
}

/* ---- the loop */
let start = 0, last = Date.now() / 1000, fpsN = 0, fpsT = last, fps = 0, bgT = 0, frT = 0, tkT = 0;
function frameFn() {
    const now = Date.now() / 1000, dt = Math.min(0.1, now - last); last = now;
    if (now - fpsT >= 1) { fps = fpsN; fpsN = 0; fpsT = now; console.log("[wall] fps " + fps); }
    fpsN++;
    if (window.innerWidth !== seenW || window.innerHeight !== seenH) relayout();
    finishAnim(now);
    for (const r of ROOMS) { r.acc += dt; if (r.acc >= r.simulation.period) { r.simulation.step(r.acc, now - start); r.acc = 0; } }
    /* the canvas : cleared transparent, then the visible tiles, the biggest one last */
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.colorMask(true, true, true, true); gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const order = [0, 1, 2, 3].filter((i) => maxI < 0 || anim.dir !== 0 || i === maxI);
    if (maxI >= 0) order.sort((a, b) => (a === maxI) - (b === maxI));
    for (const i of order) {
        const r = ROOMS[i], rc = rectOf(i, now), big = maxI === i;
        r.v.place(rc.x, rc.y, rc.w, rc.h);
        const o = r.ov, shown = anim.dir === 0;
        if (r.sim === "cyber") r.simulation.data.D = big ? 3.4 : 3.85;
        r.view.draw(r.v, o.ctx, o.w, o.h, r.simulation.data, now, r.sim === "mission" ? { compact: !big } : dt);
        if (!shown) o.ctx.clearRect(0, 0, o.w, o.h);
    }
    if (now - bgT > 0.05) { bgT = now; drawBg(P.bgv, streams); }
    if (now - frT > 0.25) { frT = now; drawFrames(now); }
    if (now - tkT > 0.033) { tkT = now; drawTicker(now); drawHeader(now, fps); }
    requestAnimationFrame(frameFn);
}

WALL.maximise = maximise; WALL.restore = restore;
window.addEventListener("ready", () => { build(); start = Date.now() / 1000; requestAnimationFrame(frameFn); });
})();
