/*
 * Morph: GPU effects on live, interactive UI.
 *   - Four real screens of the UI kit. Going from one to another snapshots the window (document.getScreenData()),
 *     puts the snapshot in a full window canvas with a fragment shader, swaps the screens under it and animates
 *     the shader: dissolve, ripple from the click, pixel sort / glitch, page curl. The new screen is live at once:
 *     the canvas lets the mouse through.
 *   - A carousel of live app cards turned with the native transforms (translateX, scaleX/Y, opacity): their
 *     switches and buttons work while they move.
 *   - A lens that magnifies the UI under the pointer (a shader on a snapshot) and lets the clicks through.
 */
"use strict";

const Elements = require("Elements");

const Morph = {
    debug: process.argv.indexOf("--selftest") != -1, t0: Date.now(), readDelay: 3,
    fx: "auto", order: ["dissolve", "ripple", "glitch", "curl"], autoIndex: 0,
    screen: "form", busy: false, hold: null, lensOn: false,
    log: (m) => console.log("[morph] " + m)
};
const SCREENS = ["form", "inbox", "settings", "apps"];
const DURATION = { dissolve: 900, ripple: 900, glitch: 800, curl: 1200 };

/* ------------------------------------------------------------------------------- Full window shader layers */
class Layer {
    constructor(src) {
        this.canvas = new Canvas(window.innerWidth, window.innerHeight);
        Object.assign(this.canvas, { position: "absolute", left: 0, top: 0, pointerEvents: false });
        document.canvas.add(this.canvas);
        this.ctx = this.canvas.getContext("2d");
        this.program = this.ctx.attachFragmentShader(src);
        this.loc = {};
        this.canvas.hide();
        this.set("u_res", window.innerWidth, window.innerHeight);
    }
    set(name, ...v) {
        if (!(name in this.loc)) this.loc[name] = this.program.getUniformLocation(name);
        const l = this.loc[name];
        if (Morph.debug && !this.logged) { this.logged = {}; }
        if (Morph.debug && !this.logged[name]) { this.logged[name] = 1; Morph.log("uniform " + name + " = " + l); }
        if (l === null || l === undefined || l < 0) return;
        // The programs of 2D canvases have uniform1f() and the vector forms (uniform2fv...) only
        if (v.length == 1) this.program.uniform1f(l, v[0]);
        else this.program["uniform" + v.length + "fv"](l, v);
    }
    put(img) { this.ctx.putImageData(img, 0, 0); }
    resize(w, h) {
        if (this.canvas.width == w && this.canvas.height == h) return;
        this.canvas.width = w; this.canvas.height = h;
        this.set("u_res", w, h);
    }
}

/* What the window shows. getScreenData() gives a picture two frames old (the back buffer after the swap),
   so the lens is turned off 3 frames before the read: otherwise it would be in its own picture. */
function afterFrames(n, fn) { if (n <= 0) return fn(); requestAnimationFrame(() => afterFrames(n - 1, fn)); }
function snapshot(done) {
    const read = () => {
        const t0 = Date.now();
        const img = document.getScreenData();
        Morph.captureMs = Date.now() - t0;
        done(img);
    };
    if (!Morph.lensOn) return read();
    Morph.lens.set("u_on", 0);
    afterFrames(Morph.readDelay, () => {
        read();
        Morph.lens.set("u_on", 1);
    });
}

function refreshLens() {
    if (!Morph.lensOn) return;
    snapshot((img) => { Morph.lens.put(img); Morph.debug && Morph.log("lens refreshed at " + (Date.now() - Morph.t0) + " ms"); });
}

/* --------------------------------------------------------------------------------------------- Transitions */
function navigate(to, x, y) {
    if (Morph.busy || to == Morph.screen) return;
    Morph.busy = true;
    const fx = Morph.fx == "auto" ? Morph.order[Morph.autoIndex++ % Morph.order.length] : Morph.fx;
    const layer = Morph.layers[fx];
    snapshot((img) => {
        const r = UI.bounds(Morph.stage);
        for (const l of Object.values(Morph.layers)) l.resize(window.innerWidth, window.innerHeight);
        layer.put(img);
        layer.set("u_rect", r.left, r.top, r.width, r.height);
        layer.set("u_point", x, y);
        layer.set("u_t", 0);
        // The new screen is under the snapshot, already live
        Morph.screens[Morph.screen].hide();
        Morph.screens[to].show();
        const from = Morph.screen;
        Morph.screen = to;
        updateNav();
        if (to == "apps") Carousel.intro();
        layer.canvas.show();
        const dur = DURATION[fx];
        let start = Date.now(), last = start, frames = 0, maxDt = 0, held = false;
        const tick = () => {
            const now = Date.now();
            frames++; maxDt = Math.max(maxDt, now - last); last = now;
            let t = Math.min(1, (now - start) / dur);
            // --selftest holds the transition halfway for a screenshot
            if (Morph.hold && !held && t >= Morph.hold.at) {
                held = true;
                Morph.log(fx + " held at " + Morph.hold.at);
                const resume = Date.now() + Morph.hold.ms;
                const wait = () => { if (Date.now() < resume) return requestAnimationFrame(wait); start += Morph.hold.ms; last = Date.now(); requestAnimationFrame(tick); };
                layer.set("u_t", Morph.hold.at);
                return requestAnimationFrame(wait);
            }
            layer.set("u_t", t);
            if (t < 1) return requestAnimationFrame(tick);
            layer.canvas.hide();
            Morph.busy = false;
            const ms = Date.now() - start - (held ? 0 : 0);
            const s = fx + " " + from + " -> " + to + ": " + frames + " frames in " + ms + " ms, " + (ms / frames).toFixed(1) + " ms/frame, max " + maxDt + " ms, snapshot " + Morph.captureMs + " ms";
            Morph.log(s);
            Morph.stats.content = fx + "  " + (ms / frames).toFixed(1) + " ms/frame  max " + maxDt;
            refreshLens();
        };
        requestAnimationFrame(tick);
    });
}

function updateNav() {
    for (const s of SCREENS) Morph.nav[s].variant = s == Morph.screen ? "secondary" : "ghost";
}
function setFx(fx) {
    Morph.fx = fx;
    for (const f of ["auto"].concat(Morph.order)) Morph.fxButtons[f].variant = f == fx ? "outline" : "ghost";
}

/* ----------------------------------------------------------------------------------------------- Carousel */
const APPS = [
    ["Pulse", "Analytics that breathe", "ion-stats-bars", "#ff6a3d"],
    ["Relay", "Mail at 165 Hz", "ion-email", "#3d8bff"],
    ["Tempo", "Music, no browser", "ion-music-note", "#ef4f8f"],
    ["Forge", "Code with shaders", "ion-code-working", "#19c3a6"],
    ["Skyline", "Weather, raymarched", "ion-ios-partlysunny", "#38bdf8"],
    ["Inkwell", "Notes that paint", "ion-edit", "#a78bfa"],
    ["Ledger", "Sheets in Skia", "ion-grid", "#ffd23f"],
    ["Parley", "Chat, no DOM", "ion-chatbubbles", "#84cc16"]
];
const CW = 300, CH = 380;
const Carousel = {
    rot: 0, cards: [], order: "", presses: 0,
    build(host) {
        this.host = host;
        APPS.forEach(([name, desc, icon, color], i) => {
            const card = Elements.Create("section", {});
            Object.assign(card.style, {
                position: "relative", left: 0, top: 0, width: CW, height: CH, radius: 24, flexDirection: "column",
                padding: 24, gap: 12, backgroundColor: "#16161f", borderColor: color, borderWidth: 1,
                shadowColor: "rgba(0, 0, 0, 0.5)", shadowBlur: 24, shadowOffsetY: 10
            });
            const badge = Elements.Create("section", {});
            Object.assign(badge.style, { width: 64, height: 64, radius: 18, backgroundColor: color, alignItems: "center", justifyContent: "center" });
            badge.add(UI.create("icon", { name: icon, size: 32, color: "#ffffff" }));
            card.add(badge);
            card.add(UI.create("text", { variant: "h3" }, name));
            card.add(UI.create("text", { variant: "muted" }, desc));
            const sw = UI.create("switch", { checked: i % 2 == 0 }, "Notifications");
            card.add(sw);
            const open = UI.create("button", { icon: "ion-arrow-right-c" }, "Open " + name);
            open.on("press", () => {
                this.presses++;
                Morph.log("pressed 'Open " + name + "' while the carousel turns at " + this.speed().toFixed(2) + " rad/s");
                UI.toast(name + " opened", { description: "Pressed on a moving card" });
            });
            card.add(open);
            // Cards behind are darkened, not transparent (a transparent card shows the one behind it)
            const shade = Elements.Create("section", {});
            Object.assign(shade.style, { position: "relative", left: 0, top: 0, width: "100%", height: "100%", radius: 24, backgroundColor: "#07070b" });
            shade.pointerEvents = false;
            card.add(shade);
            card.shade = shade;
            card._index = i;
            card.sw = sw; card.open = open;
            host.add(card);
            this.cards.push(card);
        });
        host.on("mousedown", (e) => this.grab(e));
        host.on("resize", () => this.place());
    },
    center() {
        const d = this.host.getDimensions();
        return [d.width / 2, d.height / 2];
    },
    place() {
        const [cx, cy] = this.center();
        if (!(cx > 0)) return;
        const n = this.cards.length, RX = Math.min(520, cx - CW / 2 - 20);
        const depthOrder = [];
        this.cards.forEach((card, i) => {
            const a = this.rot + i * 2 * Math.PI / n;
            const s = Math.sin(a), c = Math.cos(a), depth = (c + 1) / 2;
            card.style.left = cx - CW / 2;
            card.style.top = cy - CH / 2;
            const k = 0.55 + 0.45 * depth;
            card.translateX = s * RX;
            card.translateY = (1 - depth) * -70;
            card.scaleY = k;
            // Turned away from the viewer: narrower
            card.scaleX = k * (0.55 + 0.45 * Math.abs(c));
            card.depth = depth;
            card.shade.style.opacity = Math.min(0.85, (1 - depth) * 1.1);
            depthOrder.push([depth, card]);
        });
        depthOrder.sort((a, b) => a[0] - b[0]);
        const key = depthOrder.map((d) => d[1]._index).join(",");
        if (key != this.order) {
            this.order = key;
            for (const [, card] of depthOrder) card.bringToFront();
        }
    },
    // The angle that puts a card in front
    front(i) { return -i * 2 * Math.PI / this.cards.length; },
    speed() { return this.v || 0; },
    animateTo(target, ms) {
        this.anim && this.anim.stop();
        const from = this.rot;
        this.anim = UI.Overlays.animate(ms, UI.ease.out, (p) => {
            const prev = this.rot;
            this.rot = from + (target - from) * p;
            this.v = (this.rot - prev) * 60;
            this.place();
        }, () => { this.anim = null; this.v = 0; refreshLens(); });
    },
    intro() {
        this.rot = this.front(0) + Math.PI * 1.5;
        this.place();
        this.animateTo(this.front(0), 1600);
    },
    grab(e) {
        // A press on a switch or a button is theirs; elsewhere it turns the carousel
        for (let n = e.target; n && n !== this.host; n = n.getParent()) if (n instanceof UI.Component && n.interactive) return;
        this.anim && this.anim.stop();
        const rot0 = this.rot, t0 = Date.now();
        let lastX = 0, lastT = t0, v = 0;
        const card = this.cards.find((c) => { for (let n = e.target; n; n = n.getParent()) if (n === c) return true; return false; });
        UI.drag(e, (dx) => {
            const now = Date.now();
            v = (dx - lastX) / Math.max(1, now - lastT);
            lastX = dx; lastT = now;
            this.rot = rot0 + dx * 0.004;
            this.place();
        }, () => {
            const n = this.cards.length, step = 2 * Math.PI / n;
            let target;
            if (Math.abs(lastX) < 4 && card) {
                // A click on a card that isn't in front turns it to the front
                target = this.front(card._index);
                while (target - this.rot > Math.PI) target -= 2 * Math.PI;
                while (this.rot - target > Math.PI) target += 2 * Math.PI;
            } else {
                // Inertia, then the nearest card in front
                const free = this.rot + v * 0.004 * 350;
                target = Math.round(free / step) * step;
            }
            this.animateTo(target, 900);
        });
    }
};

/* ----------------------------------------------------------------------------------------------- Inbox list */
const MAIL = [
    ["Grace Hopper", "Found a moth in relay 70", "bug", "online"],
    ["Alan Turing", "Can machines think? Draft 3", "paper", "away"],
    ["Ada Lovelace", "Notes on the analytical engine", "notes", "online"],
    ["Edsger Dijkstra", "Goto considered harmful", "opinion", "offline"],
    ["Margaret Hamilton", "Apollo guidance: the 1202 alarm", "urgent", "online"],
    ["Claude Shannon", "A mathematical theory of juggling", "fun", "away"],
    ["Barbara Liskov", "Substitution, once more", "types", "online"],
    ["Ken Thompson", "Reflections on trusting trust", "security", "offline"]
];
function buildInbox(list) {
    Morph.mailRows = [];
    MAIL.forEach(([who, subject, tag, status], i) => {
        const row = Elements.Create("section", { class: "item" });
        const t = UI.theme;
        Object.assign(row.style, { flexDirection: "row", height: 76, alignItems: "center", gap: 14, paddingLeft: 16, paddingRight: 16,
            radius: 14, backgroundColor: "#15151d", borderColor: "#23232e", borderWidth: 1 });
        row.add(UI.create("avatar", { name: who, size: 44, status }));
        const text = Elements.Create("section", {});
        Object.assign(text.style, { flexDirection: "column", flexGrow: 1, gap: 2 });
        text.add(UI.create("text", { variant: "large" }, who));
        text.add(UI.create("text", { variant: "muted" }, subject));
        row.add(text);
        row.add(UI.create("badge", { variant: i == 4 ? "destructive" : "secondary" }, tag));
        row.on("mousedown", () => selectMail(i));
        list.add(row);
        Morph.mailRows.push(row);
    });
}
function selectMail(i) {
    Morph.mailSelected = i;
    Morph.mailRows.forEach((r, j) => { r.style.backgroundColor = j == i ? "#262040" : "#15151d"; r.style.borderColor = j == i ? "#6d5cff" : "#23232e"; });
    Morph.log("mail " + i + " selected (" + MAIL[i][0] + ")");
}

/* ---------------------------------------------------------------------------------------------------- Start */
window.addEventListener("ready", () => {
    UI.install();
    UI.setTheme("dark");
    const $ = (id) => document.getElementById(id);
    Morph.stage = $("stage");
    Morph.stats = $("stats");
    Morph.screens = {};
    for (const s of SCREENS) Morph.screens[s] = $("screen-" + s);
    for (const s of SCREENS) if (s != Morph.screen) Morph.screens[s].hide();
    $("hero").overflow = false;

    Morph.nav = {};
    for (const s of SCREENS) {
        Morph.nav[s] = $("nav-" + s);
        Morph.nav[s].on("press", () => {
            const r = UI.bounds(Morph.nav[s]);
            navigate(s, Morph.lastDown ? Morph.lastDown[0] : r.left + r.width / 2, Morph.lastDown ? Morph.lastDown[1] : r.top + r.height);
        });
    }
    Morph.fxButtons = {};
    for (const f of ["auto"].concat(Morph.order)) {
        Morph.fxButtons[f] = $("fx-" + f);
        Morph.fxButtons[f].on("press", () => setFx(f));
    }

    buildInbox($("inbox-list"));
    Carousel.build($("carousel"));

    Morph.layers = {};
    for (const f of Morph.order) Morph.layers[f] = new Layer(FX[f]);
    Morph.lens = new Layer(FX.lens);
    Morph.lens.set("u_zoom", 1.8);
    Morph.lens.set("u_on", 0);

    // The ripple starts where the screen was left from: the last press
    document.canvas.on("mousedown", (e) => { Morph.lastDown = [e.x, e.y]; });
    document.canvas.on("mouseup", () => { if (Morph.lensOn) setTimeout(refreshLens, 350); });
    document.canvas.on("mousemove", (e) => { if (Morph.lensOn) Morph.lens.set("u_point", e.x, e.y); });
    $("lens").on("input", (e) => {
        Morph.lensOn = e.checked;
        if (e.checked) {
            Morph.lens.canvas.show();
            refreshLens();
        } else {
            Morph.lens.set("u_on", 0);
            Morph.lens.canvas.hide();
        }
    });
    window.on("resize", () => { for (const l of Object.values(Morph.layers).concat([Morph.lens])) l.resize(window.innerWidth, window.innerHeight); refreshLens(); });
    // The first read of the window switches its reading on: do it once now
    setTimeout(() => document.getScreenData(), 300);
    setFx("auto");
    updateNav();
    if (process.argv.indexOf("--selftest") != -1) selfTest();
});

/* Drives the mouse: a transition of each kind (held halfway for a screenshot), a click on the new screen during
   each one, the carousel turned and a moving card pressed, the lens and a click through it */
function selfTest() {
    const M = (t, x, y) => window.simulateMouse(t, x, y);
    const log = Morph.log;
    const at = (ms, fn) => setTimeout(fn, ms);
    const center = (el) => { const r = UI.bounds(el); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const click = (el, dx, dy) => { const [x, y] = center(el); M("move", x + (dx || 0), y + (dy || 0)); M("down", x + (dx || 0), y + (dy || 0)); M("up", x + (dx || 0), y + (dy || 0)); };
    const $ = (id) => document.getElementById(id);
    Morph.hold = { at: 0.45, ms: 3000 };
    const go = (t0, fx, screen, during) => {
        at(t0, () => { click(Morph.fxButtons[fx]); });
        at(t0 + 200, () => { log("go to " + screen + " with " + fx); click(Morph.nav[screen]); });
        at(t0 + 700, during);
    };
    // 1. Ripple to the inbox; a message is picked while the ripple runs
    go(2000, "ripple", "inbox", () => { click(Morph.mailRows[2]); at(100, () => log("during the ripple, selected mail: " + Morph.mailSelected + ", transition running " + Morph.busy)); });
    // 2. Dissolve to the settings; a switch is toggled while it burns
    go(7000, "dissolve", "settings", () => { const s = $("s-dark"), b = s.checked; click(s, -s.getDimensions().width / 2 + 20, 0); at(100, () => log("during the dissolve, dark mode switch " + b + " -> " + s.checked + ", running " + Morph.busy)); });
    // 3. Pixel sort to the form; the terms are checked during the glitch
    go(12000, "glitch", "form", () => { const c = $("f-terms"), b = c.checked; click(c, -c.getDimensions().width / 2 + 10, 0); at(100, () => log("during the pixel sort, terms " + b + " -> " + c.checked + ", running " + Morph.busy)); });
    // 4. Page curl to the apps
    go(17000, "curl", "apps", () => log("curl running " + Morph.busy));
    // 5. The carousel: turned by a drag, then a moving card's button pressed
    at(22000, () => {
        const [x, y] = center($("carousel"));
        log("drag the carousel");
        M("move", x, y + 200); M("down", x, y + 200);
        for (let i = 1; i <= 10; i++) at(i * 16, () => M("move", x - i * 45, y + 200));
        at(180, () => M("up", x - 450, y + 200));
        at(420, () => {
            // The card nearest to the front, moving: press its button where it is now
            const card = Carousel.cards.slice().sort((a, b) => b.depth - a.depth)[0];
            const before = Carousel.presses;
            const r = UI.bounds(card.open);
            // UI.bounds() ignores the transforms: compute where the button is on screen
            const [cx, cy] = Carousel.center(), hostR = UI.bounds(Carousel.host);
            const ox = hostR.left + cx + card.translateX, oy = hostR.top + cy + card.translateY;
            const lx = r.left + r.width / 2 - (hostR.left + cx), ly = r.top + r.height / 2 - (hostR.top + cy);
            const px = ox + lx * card.scaleX, py = oy + ly * card.scaleY;
            log("press 'Open' of a card moving at " + Carousel.speed().toFixed(2) + " rad/s, scale " + card.scaleX.toFixed(2) + "," + card.scaleY.toFixed(2));
            M("move", px, py); M("down", px, py); M("up", px, py);
            at(200, () => log("presses " + before + " -> " + Carousel.presses));
        });
    });
    // 6. The lens over the carousel, and a click through it on a switch of the front card
    at(25500, () => { click($("lens"), -$("lens").getDimensions().width / 2 + 18, 0); at(100, () => log("lens on: " + Morph.lensOn)); });
    at(26200, () => {
        const card = Carousel.cards.slice().sort((a, b) => b.depth - a.depth)[0];
        const sw = card.sw, b = sw.checked;
        const r = UI.bounds(sw);
        const [cx, cy] = Carousel.center(), hostR = UI.bounds(Carousel.host);
        const px = hostR.left + cx + card.translateX + (r.left + 18 - (hostR.left + cx)) * card.scaleX;
        const py = hostR.top + cy + card.translateY + (r.top + r.height / 2 - (hostR.top + cy)) * card.scaleY;
        M("move", px, py);
        at(400, () => { M("down", px, py); M("up", px, py); });
        at(700, () => log("through the lens, switch " + b + " -> " + sw.checked + " at " + (Date.now() - Morph.t0) + " ms"));
    });
    at(27800, () => refreshLens());
    // Probe: is getScreenData() fresh? Read the pixel of the knob of a switch, toggle it, read again
    at(28300, () => {
        const card = Carousel.cards.slice().sort((a, b) => b.depth - a.depth)[0], sw = card.sw;
        const r = UI.bounds(sw), W = window.innerWidth;
        const px = (img, x, y) => { const i = (Math.round(y) * img.width + Math.round(x)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]].join(","); };
        const kx = r.left + 3 + 9 + 20, ky = r.top + 12; // where the knob is when on
        const probe = (tag) => { const img = document.getScreenData(); log("probe " + tag + " checked=" + sw.checked + " knob-on pixel " + px(img, kx, ky) + " (" + img.width + "x" + img.height + ", W " + W + ")"); };
        Morph.lens.canvas.hide();
        afterFrames(Morph.readDelay, () => {
            probe("A");
            sw.toggle();
            setTimeout(() => { probe("B +500ms"); sw.toggle(); setTimeout(() => { probe("C +500ms"); Morph.lens.canvas.show(); }, 500); }, 500);
        });
    });
    at(31000, () => log("frames " + JSON.stringify(document.getFrameStats())));
}
