/*
 * Gravity UI: components of the UI kit are rigid bodies.
 * Each body is a plate (an element with a background) holding a real component. The physics moves and turns
 * the plate with the native transform of the elements (translateX/translateY/rotate): nothing is laid out
 * again, the children turn with it, and the mouse hits the rotated shape, so the components keep working
 * by themselves while they fly. Grab a body by its plate (or by a part that doesn't take the press).
 */
"use strict";

const Elements = require("Elements");
const world = new PWorld();
const views = [];      // { body, el, comp, kind, w, h }
let running = false;
const PAD = 9;
const SURF = process.argv.indexOf("--records") == -1;

/* ------------------------------------------------------------------------------------------- Making the bodies */
function plate(w, h) {
    const el = Elements.Create("section", {});
    const t = UI.theme;
    Object.assign(el.style, {
        position: "absolute", left: 0, top: 0, width: w, height: h,
        flexDirection: "column", justifyContent: "center", alignItems: "center",
        backgroundColor: t.card, borderColor: t.border, borderWidth: 1, radius: 12,
        shadowColor: "rgba(0, 0, 0, 0.4)", shadowBlur: 14, shadowOffsetY: 5
    });
    return el;
}

function spawn(kind, x, y) {
    let comp, w, h, el;
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    if (kind == "card") {
        // A real card with its header and a progress bar: the children turn with the card
        el = UI.create("card", {});
        const [title, description] = pick([["Revenue", "+12% this week"], ["Uptime", "99.98% for 90 days"], ["Storage", "412 GB of 1 TB"], ["Builds", "38 green, 2 red"]]);
        const header = UI.create("card-header", { title, description });
        el.add(header);
        comp = UI.create("progress", { value: 20 + Math.random() * 70, trackWidth: 200 });
        comp.style.marginLeft = 20;
        el.add(comp);
        w = 240; h = 112;
        Object.assign(el.style, { position: "absolute", left: 0, top: 0, width: w, height: h });
    } else {
        switch (kind) {
            case "button": {
                const [label, variant] = pick([["Launch", "default"], ["Jump", "secondary"], ["Spin", "outline"], ["Delete", "destructive"], ["Save", "default"], ["Boop", "secondary"]]);
                comp = UI.create("button", { variant, size: Math.random() < 0.3 ? "lg" : "md" }, label);
                break;
            }
            case "switch": comp = UI.create("switch", { checked: Math.random() < 0.5 }, pick(["Wi-Fi", "Gravity", "Sound", "Dark"])); break;
            case "checkbox": comp = UI.create("checkbox", { checked: Math.random() < 0.5 }, pick(["Done", "Remember me", "Agree"])); break;
            case "slider": comp = UI.create("slider", { value: Math.round(Math.random() * 100), trackWidth: 150 }); break;
            case "badge": comp = UI.create("badge", { variant: pick(["default", "secondary", "outline", "destructive"]) }, pick(["New", "Beta", "v2.0", "Hot", "-40%"])); break;
        }
        comp.measure && comp.measure();
        w = (comp.style.width || 100) + PAD * 2;
        h = (comp.style.height || 30) + PAD * 2;
        el = plate(w, h);
        el.add(comp);
    }
    // Each component draws once in its own surface, which the frame draws turned, as an image. Drawn again from
    // their records at every new angle (text and paths turned), 60 bodies cost 2 to 8 ms per frame instead of
    // 0.25 (80 to 120 fps instead of 165). --records compares
    if (SURF) for (const c of kind == "card" ? el.getChildren() : [comp]) c.ownSurface = true;
    const body = world.add(new PBody(x, y, w, h, (Math.random() - 0.5) * 0.8));
    body.av = (Math.random() - 0.5) * 3;
    const view = { body, el, comp, kind, w, h };
    el._gravityView = view;
    body.view = view;
    if (kind == "button") comp.on("press", () => {
        // A pressed button jumps (and spins)
        body.vy -= 900; body.av += (Math.random() - 0.5) * 12; wake();
    });
    document.canvas.add(el);
    views.push(view);
    place(view);
    return view;
}

function place(v) {
    const b = v.body, el = v.el;
    el.translateX = b.x - v.w / 2;
    el.translateY = b.y - v.h / 2;
    el.rotate = b.angle * 180 / Math.PI;
}

/* ------------------------------------------------------------------------------------------- Walls, loop */
let W = window.innerWidth, H = window.innerHeight;
let walls = [];
const Gravity = { stats: { frames: 0, physMs: 0, t0: Date.now(), fps: 0, ms: 0 } };

function makeWalls() {
    for (const w of walls) world.remove(w);
    const T = 400;
    walls = [
        new PBody(W / 2, H + T / 2, W + 2 * T, T, 0, true),
        new PBody(W / 2, -T / 2 - 600, W + 2 * T, T, 0, true),
        new PBody(-T / 2, H / 2, T, H * 3, 0, true),
        new PBody(W + T / 2, H / 2, T, H * 3, 0, true),
        // The panel is an obstacle too, up to the ceiling: nothing stays on top of it, half out of the window
        new PBody(24 + 170, (24 + 190 - 1200) / 2, 340, 1200 + 24 + 190, 0, true)
    ];
    for (const w of walls) { w.friction = 0.6; world.add(w); }
}

function wakeBody(b) {
    if (!b.sleeping) return;
    [b.invMass, b.invI] = b.sleeping;
    b.sleeping = null;
}

function wake() {
    world.restTime = 0;
    Gravity.lastWake = Date.now();
    for (const v of views) wakeBody(v.body);
    if (running) return;
    running = true;
    let last = Date.now();
    const tick = () => {
        const now = Date.now();
        const dt = Math.min(1 / 30, (now - last) / 1000);
        last = now;
        const t0 = Date.now();
        if (dt > 0) for (let i = 0; i < 2; i++) world.step(dt / 2);
        // Boxes stacked on boxes keep trembling a little: 3 s after the last input, the slow ones fall asleep (they
        // become static until the next input), so the loop can stop
        if (now - Gravity.lastWake > 3000 && world.maxSpeed < 150) {
            for (const v of views) {
                const b = v.body;
                if (b.invMass && Math.abs(b.vx) + Math.abs(b.vy) + Math.abs(b.av) * 60 < 40) {
                    b.sleeping = [b.invMass, b.invI];
                    b.invMass = b.invI = 0; b.vx = b.vy = b.av = 0;
                }
            }
        }
        // A body that escaped anyway falls again from the top
        for (const v of views) {
            const b = v.body;
            if (b.y > H + 300 || b.y < -1500 || b.x < -300 || b.x > W + 300) {
                b.x = 380 + v.w / 2 + Math.random() * Math.max(10, W - 400 - v.w); b.y = -200; b.vx = b.vy = 0; b.update();
            }
        }
        for (const v of views) place(v);
        const st = Gravity.stats;
        st.physMs += Date.now() - t0;
        st.frames++;
        if (now - st.t0 >= 1000) {
            st.fps = Math.round(st.frames * 1000 / (now - st.t0));
            st.ms = (st.physMs / st.frames).toFixed(2);
            console.log("[gravity] fps " + st.fps + "  js " + st.ms + " ms/frame  bodies " + views.length + "  max speed " + Math.round(world.maxSpeed));
            Gravity.fpsText.content = st.fps + " fps   " + views.length + " bodies   " + st.ms + " ms physics";
            st.frames = 0; st.physMs = 0; st.t0 = now;
        }
        // Everything at rest for 1 s: stop (nothing runs until the next input)
        if (world.restTime > 1) {
            running = false;
            Gravity.fpsText.content = "at rest   " + views.length + " bodies";
            console.log("[gravity] at rest");
            return;
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

/* ------------------------------------------------------------------------------------------- Mouse */
// The body of an element, unless a component on the way takes the press itself (a switch, a button...)
function bodyOf(target) {
    for (let node = target; node && node !== document.canvas; node = node.getParent && node.getParent()) {
        if (node._gravityView) return node._gravityView;
        if (node instanceof UI.Component && node.interactive && !node.disabled) return null;
    }
    return null;
}

function setupMouse() {
    document.canvas.on("mousedown", (e) => {
        const v = bodyOf(e.target);
        if (!v) return;
        const b = v.body;
        world.bodies.splice(world.bodies.indexOf(b), 1);
        world.bodies.push(b);
        v.el.bringToFront();
        const dx = e.x - b.x, dy = e.y - b.y;
        world.grab = { body: b, lx: dx * b.c + dy * b.s, ly: -dx * b.s + dy * b.c, tx: e.x, ty: e.y };
        const sx = e.x, sy = e.y;
        wake();
        UI.drag(e, (ddx, ddy) => {
            world.grab.tx = sx + ddx; world.grab.ty = sy + ddy;
            wake();
        }, () => { world.grab = null; wake(); });
    });
}

/* ------------------------------------------------------------------------------------------- Start */
window.addEventListener("ready", () => {
    UI.install();
    const kinds = ["button", "button", "button", "switch", "switch", "slider", "checkbox", "badge", "badge"];
    makeWalls();
    const n = parseInt((process.argv.find((a) => a.startsWith("--bodies=")) || "--bodies=60").split("=")[1]);
    for (let i = 0; i < n; i++) {
        const k = i < 6 ? "card" : kinds[i % kinds.length];
        spawn(k, 540 + Math.random() * (W - 680), -500 + Math.random() * 900);
    }

    Gravity.gravitySwitch = document.getElementById("gravity");
    Gravity.fpsText = document.getElementById("fps");
    Gravity.gravitySwitch.on("input", (e) => {
        world.gravity = e.checked ? 2000 : 0;
        world.damping = e.checked ? 0 : 0.12;
        // Weightless: a gentle push in all directions
        if (!e.checked) for (const v of views) { v.body.vy -= 120 + Math.random() * 260; v.body.vx += (Math.random() - 0.5) * 260; v.body.av += (Math.random() - 0.5) * 2; }
        wake();
    });
    document.getElementById("add").on("press", () => {
        const k = ["button", "switch", "slider", "badge", "checkbox"];
        for (let i = 0; i < 10; i++) spawn(k[i % k.length], 540 + Math.random() * (W - 680), -300 + Math.random() * 200);
        wake();
    });
    document.getElementById("blast").on("press", () => {
        const cx = W / 2 + 200, cy = H - 40;
        for (const v of views) {
            const b = v.body, dx = b.x - cx, dy = b.y - cy, d = Math.max(60, Math.hypot(dx, dy));
            const k = 1400000 / (d * d) + 300;
            b.vx += dx / d * k; b.vy += dy / d * k - 400; b.av += (Math.random() - 0.5) * 10;
        }
        wake();
    });
    setupMouse();
    document.canvas.on("resize", () => {
        if (window.innerWidth == W && window.innerHeight == H) return;
        W = window.innerWidth; H = window.innerHeight;
        makeWalls();
        wake();
    });
    wake();
    if (process.argv.indexOf("--selftest") != -1) selfTest();
});

/* Throws a card, clicks a flying switch and slider, turns gravity off and on (times from the start) */
function selfTest() {
    const M = (t, x, y) => window.simulateMouse(t, x, y);
    const log = (s) => console.log("[gravity] " + s);
    const at = (ms, fn) => setTimeout(fn, ms);
    // A point of a body, given in its frame (fractions of its size), in the window
    const point = (v, fx, fy) => {
        const b = v.body, lx = b.w * fx - b.w / 2, ly = b.h * fy - b.h / 2;
        return [b.x + lx * b.c - ly * b.s, b.y + lx * b.s + ly * b.c];
    };
    const free = (v, fx, fy) => { const [x, y] = point(v, fx, fy); return world.bodyAt(x, y) === v.body; };
    at(3000, () => {
        // Grabbed by the plate of a card (its header doesn't take the press)
        const v = views.find((v) => v.kind == "card" && v.body.y > 300 && free(v, 0.5, 0.3));
        if (!v) return log("no card to throw");
        const [x, y] = point(v, 0.5, 0.3);
        log("throw a card from " + Math.round(x) + "," + Math.round(y));
        M("move", x, y); M("down", x, y);
        for (let i = 1; i <= 8; i++) at(i * 25, () => M("move", x + i * 40, y - i * 55));
        at(230, () => { M("up", x + 320, y - 440); log("released at v=" + Math.round(v.body.vx) + "," + Math.round(v.body.vy)); });
    });
    at(5200, () => {
        // A switch, clicked where its track is, whatever its angle: the native hit test does the rest
        const v = views.find((v) => v.kind == "switch" && Math.abs(Math.sin(v.body.angle)) > 0.2 && free(v, (PAD + 12) / v.w, 0.5));
        if (!v) return log("every turned switch is covered");
        const before = v.comp.checked, [x, y] = point(v, (PAD + 12) / v.w, 0.5);
        M("move", x, y); M("down", x, y); M("up", x, y);
        at(150, () => log("switch at " + Math.round(v.body.angle * 180 / Math.PI) + " deg: " + before + " -> " + v.comp.checked));
    });
    at(5800, () => {
        const v = views.find((v) => v.kind == "slider" && free(v, 0.85, 0.5));
        if (!v) return log("every slider is covered");
        const before = v.comp.value, [x, y] = point(v, 0.85, 0.5);
        M("move", x, y); M("down", x, y); M("up", x, y);
        at(150, () => log("slider at " + Math.round(v.body.angle * 180 / Math.PI) + " deg: " + before + " -> " + v.comp.value));
    });
    at(6400, () => {
        const r = UI.bounds(Gravity.gravitySwitch);
        M("move", r.left + 20, r.top + r.height / 2); M("click", r.left + 20, r.top + r.height / 2);
        at(150, () => log("gravity switch: " + Gravity.gravitySwitch.checked + ", world gravity " + world.gravity));
    });
    for (let k = 0; k < 4; k++) at(9000 + k * 300, () => {
        // A switch while weightless
        const v = views.filter((v) => v.kind == "switch" && free(v, (PAD + 12) / v.w, 0.5))[k];
        if (!v) return;
        const before = v.comp.checked, [x, y] = point(v, (PAD + 12) / v.w, 0.5);
        M("move", x, y); M("down", x, y); M("up", x, y);
        at(150, () => log("floating switch at " + Math.round(v.body.angle * 180 / Math.PI) + " deg: " + before + " -> " + v.comp.checked));
    });
    at(10500, () => {
        const r = UI.bounds(Gravity.gravitySwitch);
        M("move", r.left + 20, r.top + r.height / 2); M("click", r.left + 20, r.top + r.height / 2);
        at(150, () => log("gravity on again: " + world.gravity));
    });
    at(16000, () => log("frames " + JSON.stringify(document.getFrameStats())));
}
