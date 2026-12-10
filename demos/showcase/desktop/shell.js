/*
 * nidium OS: a desktop shell. Wallpaper (a 2D canvas with a fragment shader), status bar with a control center,
 * windows (drag, resize, raise, snap, close / minimize / maximize), a dock that magnifies under the mouse,
 * a launcher (UI.command), notifications (UI.toast). The apps are in apps.js.
 * Nothing runs at rest: every animation stops when it's done, and the wallpaper pauses after 20 s without input.
 */
"use strict";

const Elements = require("Elements");

const Shell = {
    apps: {},          // id -> { id, name, icon, colors: [a, b], width, height, create(win) }
    windows: [],       // open windows, from the back to the front
    W: 1600, H: 900,
    BAR: 30,
    wallpaper: null,
    dock: null,
    status: null
};

/* --------------------------------------------------------------------------------------------- Wallpaper */
const WALLPAPER_SHADER = `
#ifdef GL_ES
precision highp float;
#endif
uniform float u_time;
uniform float u_hue;
uniform float u_bright;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.02 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
}
vec3 palette(float t) {
    return 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.1, 0.2) + t + vec3(u_hue)));
}
void main(void) {
    vec2 uv = n_TexCoord;
    vec2 p = vec2(uv.x * n_Resolution.x / n_Resolution.y, uv.y) * 2.2;
    float t = u_time * 0.05;
    // Domain warping: flowing ribbons
    vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
    vec2 r = vec2(fbm(p + 3.5 * q + vec2(1.7, 9.2) + t * 1.5), fbm(p + 3.5 * q + vec2(8.3, 2.8) - t));
    float f = fbm(p + 3.0 * r);
    vec3 deep = vec3(0.03, 0.03, 0.09);
    vec3 col = mix(deep, palette(0.55 + f * 0.35) * 0.9, smoothstep(0.25, 0.95, f));
    col = mix(col, palette(0.8 + r.x * 0.3), smoothstep(0.55, 1.0, length(q)) * 0.55);
    col += palette(0.62) * pow(smoothstep(0.62, 0.9, f), 3.0) * 0.6;
    // Vignette, grain
    vec2 v = uv - 0.5;
    col *= 1.0 - dot(v, v) * 1.1;
    col += (hash(gl_FragCoord.xy + fract(u_time)) - 0.5) * 0.015;
    gl_FragColor = vec4(col * u_bright, 1.0);
}
`;

class Wallpaper {
    constructor(parent) {
        this.canvas = new Canvas(Shell.W, Shell.H);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        parent.add(this.canvas);
        this.ctx = this.canvas.getContext("2d");
        this.program = this.ctx.attachFragmentShader(WALLPAPER_SHADER);
        this.u = {};
        for (const n of ["u_time", "u_hue", "u_bright"]) this.u[n] = this.program.getUniformLocation(n);
        this.time = 7;
        this.hue = 0.62;
        this.bright = 1;
        this.live = true;
        this.lastInput = Date.now();
        this.running = false;
        this.apply();
        this.wake();
    }
    apply() {
        this.program.uniform1f(this.u.u_time, this.time);
        this.program.uniform1f(this.u.u_hue, this.hue);
        this.program.uniform1f(this.u.u_bright, this.bright);
        // The canvas must change for the frame to be drawn again
        this.ctx.clearRect(0, 0, 1, 1);
    }
    resize(w, h) { this.canvas.width = w; this.canvas.height = h; this.apply(); }
    set(name, value) { this[name] = value; this.apply(); }
    // Something happened: animate again (for 20 s)
    wake() {
        this.lastInput = Date.now();
        if (!this.live || this.running) return;
        this.running = true;
        let last = Date.now();
        const tick = () => {
            const now = Date.now(), idle = (now - this.lastInput) / 1000;
            // Slows down smoothly from 18 s to 20 s without input, then stops
            const speed = this.live ? Math.max(0, Math.min(1, (20 - idle) / 2)) : 0;
            this.time += (now - last) / 1000 * speed;
            last = now;
            this.apply();
            if (speed > 0) requestAnimationFrame(tick);
            else this.running = false;
        };
        requestAnimationFrame(tick);
    }
}

/* --------------------------------------------------------------------------------------------- Status bar */
function drawWifi(ctx, x, y, c) {
    ctx.strokeStyle = c; ctx.lineWidth = 1.6; ctx.lineCap = "round";
    for (let i = 1; i <= 3; i++) { ctx.beginPath(); ctx.arc(x, y + 5, i * 4, Math.PI * 1.25, Math.PI * 1.75); ctx.stroke(); }
    ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y + 5, 1.6, 0, Math.PI * 2); ctx.fill();
}
function drawBattery(ctx, x, y, c, level) {
    ctx.strokeStyle = c; ctx.lineWidth = 1.2;
    ctx.strokeRect(x + 0.5, y - 5.5, 22, 11, 3);
    ctx.fillStyle = c;
    ctx.fillRect(x + 23.5, y - 2, 2, 4);
    ctx.fillRect(x + 2.5, y - 3.5, 18 * level, 7, 1.5);
}
function drawVolume(ctx, x, y, c, level) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x + 4, y - 3); ctx.lineTo(x + 9, y - 7); ctx.lineTo(x + 9, y + 7);
    ctx.lineTo(x + 4, y + 3); ctx.lineTo(x, y + 3); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
        if (level <= i / 3) break;
        ctx.beginPath(); ctx.arc(x + 9, y, 4 + i * 4, -0.7, 0.7); ctx.stroke();
    }
}

class StatusBar extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "default"; }
    constructor(a) {
        super(a);
        Object.assign(this.style, { position: "absolute", left: 0, top: 0, width: "100%", height: Shell.BAR });
        this.volume = 0.7;
        this.wifi = true;
        this.active = "Finder";
        // The anchor of the control center
        this.anchor = new Elements.element({});
        Object.assign(this.anchor.style, { position: "absolute", right: 12, top: 0, width: 150, height: Shell.BAR });
        this.add(this.anchor);
        const tick = () => { this.requestPaint(); setTimeout(tick, 60000 - Date.now() % 60000 + 50); };
        setTimeout(tick, 60000 - Date.now() % 60000 + 50);
    }
    paint(ctx, w, h) {
        const t = UI.theme, dark = t.name != "light";
        ctx.fillStyle = dark ? "rgba(10, 10, 16, 0.45)" : "rgba(255, 255, 255, 0.55)";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)";
        ctx.fillRect(0, h - 1, w, 1);
        const fg = dark ? "#ffffff" : "#111111";
        ctx.textBaseline = "middle";
        // Logo: a small glass drop
        const g = ctx.createLinearGradient(14, 8, 28, 22);
        g.addColorStop(0, "#7cf7ff"); g.addColorStop(1, "#a35cff");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(22, 15, 7, 0, Math.PI * 2); ctx.fill();
        UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
        ctx.fillStyle = fg;
        ctx.textAlign = "left";
        ctx.fillText(this.active, 40, h / 2 + 0.5);
        UI.setFont(ctx, { fontSize: 13 });
        let x = 48 + UI.measureText(this.active, { fontSize: 13, fontFamily: t.fontFamilyStrong });
        for (const m of ["File", "Edit", "View", "Window", "Help"]) {
            ctx.fillStyle = dark ? "rgba(255, 255, 255, 0.78)" : "rgba(0, 0, 0, 0.72)";
            ctx.fillText(m, x, h / 2 + 0.5);
            x += UI.measureText(m, { fontSize: 13 }) + 18;
        }
        // Right: clock, battery, wifi, volume
        const d = new Date();
        const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        const clock = days[d.getDay()] + " " + d.getDate() + "  " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
        ctx.textAlign = "right";
        ctx.fillStyle = fg;
        ctx.fillText(clock, w - 16, h / 2 + 0.5);
        const cw = UI.measureText(clock, { fontSize: 13 });
        drawBattery(ctx, w - 16 - cw - 44, h / 2, fg, 0.82);
        if (this.wifi) drawWifi(ctx, w - 16 - cw - 64, h / 2 - 6, fg);
        drawVolume(ctx, w - 16 - cw - 100, h / 2, fg, this.volume);
    }
    onPress(e) {
        if (e.x > Shell.W - 260) openControlCenter();
    }
}
UI.define("shell-status", StatusBar);

/* The control center: a popover of the kit with its switches and sliders */
let s_CC = null;
function openControlCenter() {
    if (s_CC && s_CC.isOpen) { s_CC.close(); return; }
    const col = Elements.Create("section", {});
    Object.assign(col.style, { flexDirection: "column", gap: 14, width: 300 });
    const heading = UI.create("text", { variant: "h4" }, "Control Center");
    col.add(heading);
    const sw = (label, checked, fn) => {
        const s = UI.create("switch", { checked }, label);
        s.on("input", (e) => fn(e.checked));
        col.add(s);
        return s;
    };
    sw("Wi-Fi", Shell.status.wifi, (v) => { Shell.status.wifi = v; Shell.status.requestPaint(); });
    sw("Do not disturb", Shell.dnd, (v) => { Shell.dnd = v; });
    sw("Dark mode", UI.theme.name != "light", (v) => setTheme(v ? "dark" : "light"));
    sw("Live wallpaper", Shell.wallpaper.live, (v) => { Shell.wallpaper.live = v; Shell.wallpaper.wake(); });
    const slider = (label, value, fn) => {
        col.add(UI.create("text", { variant: "muted" }, label));
        const s = UI.create("slider", { value, trackWidth: 300 });
        s.on("input", (e) => fn(e.value / 100));
        col.add(s);
    };
    slider("Brightness", Shell.wallpaper.bright * 100, (v) => Shell.wallpaper.set("bright", 0.25 + v * 0.75));
    slider("Volume", Shell.status.volume * 100, (v) => { Shell.status.volume = v; Shell.status.requestPaint(); });
    s_CC = UI.popover(Shell.status.anchor, col, { width: 332, side: "bottom", align: "end" });
}

function setTheme(name) {
    UI.setTheme(name);
    Shell.status.requestPaint();
    for (const w of Shell.windows) w.requestPaint();
    Shell.dock.requestPaint();
}

/* --------------------------------------------------------------------------------------------- Windows */
const TITLE = 38;

class ShellWindow extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "default"; }
    constructor(a) {
        super(a);
        this.coating = 40;
        Object.assign(this.style, { position: "absolute", flexDirection: "column", paddingTop: TITLE });
        this.app = null;
        this.mode = null;
        this.hoverButton = -1;
        this.maximized = null;
        this.minimized = false;
    }
    setup(app, x, y) {
        this.app = app;
        this.title = app.name;
        Object.assign(this.style, { left: x, top: y, width: app.width, height: app.height });
        this.body = Elements.Create("section", {});
        Object.assign(this.body.style, { flexGrow: 1, flexDirection: "column" });
        this.add(this.body);
        app.create(this.body, this);
        // A press anywhere in the window raises it, also when a component of its app takes the press
        this.on("mousedown", () => { if (!this.isFront && !this.minimized) focusWindow(this); });
        this.on("mouseleave", () => { this.hoverButton = -1; this.requestPaint(); });
        this.on("mousemove", (e) => {
            const b = this.buttonAt(e.x - this.style.left, e.y - this.style.top);
            if (b != this.hoverButton) { this.hoverButton = b; this.requestPaint(); }
        });
    }
    get rect() { const s = this.style; return { x: s.left, y: s.top, w: s.width, h: s.height }; }
    setRect(r) { Object.assign(this.style, { left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }); }
    get isFront() { return Shell.windows[Shell.windows.length - 1] === this; }
    buttonAt(x, y) {
        if (y < 8 || y > 30) return -1;
        for (let i = 0; i < 3; i++) if (Math.abs(x - (20 + i * 20)) <= 8) return i;
        return -1;
    }
    paint(ctx, w, h) {
        const t = UI.theme, dark = t.name != "light", focused = this.isFront;
        // Shadow, body, title bar
        ctx.shadowColor = dark ? "rgba(0, 0, 0, 0.6)" : "rgba(0, 0, 0, 0.28)";
        ctx.shadowBlur = focused ? 36 : 18;
        ctx.shadowOffsetY = focused ? 14 : 6;
        ctx.fillStyle = t.background;
        ctx.fillRect(0, 0, w, h, 12);
        ctx.shadowColor = "rgba(0, 0, 0, 0)";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = dark ? "rgba(255, 255, 255, 0.045)" : "rgba(0, 0, 0, 0.035)";
        ctx.fillRect(0, 0, w, TITLE, 12);
        ctx.fillRect(0, TITLE - 12, w, 12);
        ctx.fillStyle = t.border;
        ctx.fillRect(0, TITLE - 1, w, 1);
        ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
        // Close, minimize, maximize
        const colors = ["#ff5f57", "#febc2e", "#28c840"];
        const hover = this.hoverButton >= 0;
        for (let i = 0; i < 3; i++) {
            const cx = 20 + i * 20, cy = TITLE / 2;
            ctx.fillStyle = focused || hover ? colors[i] : (dark ? "#3a3a40" : "#d0d0d4");
            ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
            if (hover) {
                ctx.strokeStyle = "rgba(0, 0, 0, 0.55)"; ctx.lineWidth = 1.3; ctx.lineCap = "round";
                ctx.beginPath();
                if (i == 0) { ctx.moveTo(cx - 2.5, cy - 2.5); ctx.lineTo(cx + 2.5, cy + 2.5); ctx.moveTo(cx + 2.5, cy - 2.5); ctx.lineTo(cx - 2.5, cy + 2.5); }
                if (i == 1) { ctx.moveTo(cx - 3, cy); ctx.lineTo(cx + 3, cy); }
                if (i == 2) { ctx.moveTo(cx - 3, cy); ctx.lineTo(cx + 3, cy); ctx.moveTo(cx, cy - 3); ctx.lineTo(cx, cy + 3); }
                ctx.stroke();
            }
        }
        UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
        ctx.fillStyle = focused ? t.foreground : t.mutedForeground;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(this.title, w / 2, TITLE / 2 + 0.5);
        // Resize grip
        ctx.strokeStyle = t.mutedForeground;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(w - 6, h - 14); ctx.lineTo(w - 14, h - 6);
        ctx.moveTo(w - 6, h - 9); ctx.lineTo(w - 9, h - 6);
        ctx.stroke();
    }
    onPointerDown(e) {
        Shell.wallpaper.wake();
        focusWindow(this);
        const x = e.x - this.style.left, y = e.y - this.style.top;
        const b = this.buttonAt(x, y);
        this.start = this.rect;
        this.mode = null;
        if (b == 0) this.mode = "close";
        else if (b == 1) this.mode = "minimize";
        else if (b == 2) this.mode = "maximize";
        else if (x > this.start.w - 18 && y > this.start.h - 18) this.mode = "resize";
        else if (y < TITLE) this.mode = "move";
    }
    onPointerMove(dx, dy, e) {
        Shell.wallpaper.wake();
        const s = this.start;
        if (this.mode == "move") {
            // Dragging a maximized or snapped window gives it its size back, under the pointer
            if (this.maximized && Math.hypot(dx, dy) > 6) {
                const r = this.maximized;
                this.maximized = null;
                const k = (e.x - s.x) / s.w;
                this.start = { x: e.x - r.w * k, y: s.y, w: r.w, h: r.h };
                this.setRect(this.start);
                this.dragOrigin = { x: dx, y: dy };
                return;
            }
            const o = this.dragOrigin || { x: 0, y: 0 };
            this.setRect({ x: this.start.x + dx - o.x, y: Math.max(Shell.BAR, this.start.y + dy - o.y), w: this.start.w, h: this.start.h });
            showSnap(snapZone(e.x, e.y));
        } else if (this.mode == "resize") {
            this.setRect({ x: s.x, y: s.y, w: Math.max(260, s.w + dx), h: Math.max(180, s.h + dy) });
        }
    }
    onPointerUp(dx, dy, e) {
        const mode = this.mode;
        this.mode = null;
        this.dragOrigin = null;
        if (mode == "move") {
            const zone = snapZone(e.x, e.y);
            showSnap(null);
            if (zone) { this.maximized = this.rect; animateRect(this, zoneRect(zone), 260); }
        } else if (mode && this.buttonAt(e.x - this.style.left, e.y - this.style.top) == ["close", "minimize", "maximize"].indexOf(mode)) {
            if (mode == "close") closeWindow(this);
            if (mode == "minimize") minimizeWindow(this);
            if (mode == "maximize") toggleMaximize(this);
        }
    }
}
UI.define("shell-window", ShellWindow);

function animateRect(win, to, ms, done, fade) {
    const from = win.rect;
    win.anim && win.anim.stop();
    const o0 = win.style.opacity === undefined ? 1 : win.style.opacity;
    win.anim = UI.Overlays.animate(ms, UI.ease.out, (p) => {
        win.setRect({ x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p, w: from.w + (to.w - from.w) * p, h: from.h + (to.h - from.h) * p });
        if (fade !== undefined) win.style.opacity = o0 + (fade - o0) * p;
    }, () => { win.anim = null; done && done(); });
}

function snapZone(x, y) {
    if (y <= Shell.BAR + 4) return "max";
    if (x <= 6) return "left";
    if (x >= Shell.W - 6) return "right";
    return null;
}
function zoneRect(zone) {
    const top = Shell.BAR + 6, h = Shell.H - top - 100, m = 6;
    if (zone == "left") return { x: m, y: top, w: Shell.W / 2 - m * 1.5, h };
    if (zone == "right") return { x: Shell.W / 2 + m / 2, y: top, w: Shell.W / 2 - m * 1.5, h };
    return { x: m, y: top, w: Shell.W - 2 * m, h };
}
let s_Snap = null;
function showSnap(zone) {
    if (!s_Snap) {
        s_Snap = new Elements.element({});
        Object.assign(s_Snap.style, { position: "absolute", radius: 14, backgroundColor: "rgba(120, 170, 255, 0.26)",
            borderColor: "rgba(190, 215, 255, 0.8)", borderWidth: 2, opacity: 0 });
        Shell.desktop.add(s_Snap);
    }
    if (zone == s_Snap.zone) return;
    s_Snap.zone = zone;
    if (zone) {
        const r = zoneRect(zone);
        Object.assign(s_Snap.style, { left: r.x, top: r.y, width: r.w, height: r.h });
        // Just under the window that is dragged
        s_Snap.bringToFront();
        Shell.windows[Shell.windows.length - 1].bringToFront();
    }
    const from = s_Snap.style.opacity, to = zone ? 1 : 0;
    UI.Overlays.animate(140, UI.ease.out, (p) => { s_Snap.style.opacity = from + (to - from) * p; });
}

function focusWindow(win) {
    const i = Shell.windows.indexOf(win);
    if (i >= 0) Shell.windows.splice(i, 1);
    Shell.windows.push(win);
    win.bringToFront();
    Shell.dock.bringToFront();
    for (const w of Shell.windows) w.requestPaint();
    Shell.status.active = win.app.name;
    Shell.status.requestPaint();
}

function openApp(id) {
    Shell.wallpaper.wake();
    const app = Shell.apps[id];
    const existing = Shell.windows.find((w) => w.app === app);
    if (existing) {
        if (existing.minimized) restoreWindow(existing);
        else focusWindow(existing);
        return existing;
    }
    Shell.dock.launch(id);
    const n = Shell.windows.length;
    const x = app.x !== undefined ? app.x : 220 + n * 40, y = app.y !== undefined ? app.y : 90 + n * 30;
    const win = UI.create("shell-window");
    win.setup(app, x, y);
    win.style.opacity = 0;
    Shell.desktop.add(win);
    focusWindow(win);
    // Opens from a slightly smaller scale (a transform: nothing is laid out again)
    animateScale(win, 0.92, 1, 0, 1, 240);
    Shell.dock.requestPaint();
    return win;
}

function closeWindow(win) {
    // A hosted application is unloaded: its timers, frame callbacks and listeners go away
    if (win.hosted) console.log("[desktop] unloaded " + win.app.id + ": " + win.hosted.unload() + " timers/callbacks/listeners removed");
    animateScale(win, 1, 0.9, win.style.opacity === undefined ? 1 : win.style.opacity, 0, 180, () => {
        win.removeFromParent();
        Shell.windows.splice(Shell.windows.indexOf(win), 1);
        const top = Shell.windows.filter((w) => !w.minimized).pop();
        if (top) focusWindow(top); else { Shell.status.active = "Finder"; Shell.status.requestPaint(); }
        Shell.dock.requestPaint();
    }, 0);
}

/* Scale and opacity of a window around its center, from s0/o0 to s1/o1 */
function animateScale(win, s0, s1, o0, o1, ms, done) {
    win.anim && win.anim.stop();
    win.originX = win.originY = 0.5;
    win.translateX = win.translateY = 0;
    win.anim = UI.Overlays.animate(ms, UI.ease.out, (p) => {
        win.scale = s0 + (s1 - s0) * p;
        win.style.opacity = o0 + (o1 - o0) * p;
    }, () => { win.anim = null; done && done(); });
}

/*
 * Minimize: the window is sucked into its icon of the dock, a genie made of an affine transform (no mesh): it
 * narrows first toward the column of the icon, then falls into it and gets short, faster and faster. Only the
 * transform changes at each step (translateX/Y, scaleX/Y from the top left corner), the window keeps its size.
 */
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function genie(win, r, icon, p) {
    const ex = smooth(0, 0.6, p), ey = Math.pow(smooth(0.12, 1, p), 1.6), eh = smooth(0.3, 1, p);
    const sx = 1 + (icon.w / r.w - 1) * ex, sy = 1 + (icon.h / r.h - 1) * eh;
    const cx = r.x + r.w / 2 + (icon.x + icon.w / 2 - r.x - r.w / 2) * ex;
    win.originX = win.originY = 0;
    win.scaleX = sx; win.scaleY = sy;
    win.translateX = cx - r.w * sx / 2 - r.x;
    win.translateY = (icon.y - r.y) * ey;
    win.style.opacity = 1 - smooth(0.6, 1, p);
}
function resetTransform(win) {
    win.scaleX = win.scaleY = 1;
    win.translateX = win.translateY = 0;
    win.originX = win.originY = 0.5;
}
function minimizeWindow(win) {
    win.anim && win.anim.stop();
    win.minimized = true;
    const r = win.rect, icon = Shell.dock.iconRect(win.app.id);
    win.anim = UI.Overlays.animate(520, (t) => t, (p) => genie(win, r, icon, p), () => {
        win.anim = null;
        win.hide();
        resetTransform(win);
    });
    const top = Shell.windows.filter((w) => !w.minimized).pop();
    if (top) focusWindow(top);
}
function restoreWindow(win) {
    win.anim && win.anim.stop();
    win.minimized = false;
    const r = win.rect, icon = Shell.dock.iconRect(win.app.id);
    genie(win, r, icon, 1);
    win.show();
    focusWindow(win);
    win.anim = UI.Overlays.animate(440, (t) => t, (p) => genie(win, r, icon, 1 - p), () => {
        win.anim = null;
        resetTransform(win);
        win.style.opacity = 1;
    });
}
function toggleMaximize(win) {
    if (win.maximized) { const r = win.maximized; win.maximized = null; animateRect(win, r, 260); }
    else { win.maximized = win.rect; animateRect(win, zoneRect("max"), 260); }
}

/* --------------------------------------------------------------------------------------------- Dock */
const DOCK_IDS = ["launcher", "notes", "terminal", "calculator", "photos", "settings", "relay", "tempo", "inkwell", "skyline", "forge", "pulse", "atlas", "huddle", "vault", "stride", "beam", "ledger", "darkroom", "muse"];
const ICON = 54, GAP = 12, PAD = 12, MAG = 0.85, SPREAD = 110;

class Dock extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "default"; }
    constructor(a) {
        super(a);
        this.coating = 30;
        this.scales = DOCK_IDS.map(() => 1);
        this.mouseX = null;
        this.bounces = {};
        this.H = 150;
        Object.assign(this.style, { position: "absolute", height: this.H });
    }
    layoutDock() {
        const w = Math.min(Shell.W - 20, DOCK_IDS.length * (ICON + GAP) + 220);
        Object.assign(this.style, { left: Math.round((Shell.W - w) / 2), top: Shell.H - this.H, width: w });
    }
    // Where each icon is, for the current scales (x of the left side, size)
    positions(scales) {
        const sizes = scales.map((s) => ICON * s);
        const total = sizes.reduce((a, b) => a + b, 0) + GAP * (sizes.length - 1);
        let x = (this.style.width - total) / 2;
        return sizes.map((s) => { const p = { x, s }; x += s + GAP; return p; });
    }
    iconRect(id) {
        const i = DOCK_IDS.indexOf(id), p = this.positions(DOCK_IDS.map(() => 1))[i];
        return { x: this.style.left + p.x, y: this.style.top + this.H - PAD - ICON - 8, w: ICON, h: ICON };
    }
    launch(id) { this.bounces[id] = Date.now(); this.requestPaint(); }
    hover(x, y) {
        const inside = x !== null && y > this.style.top + this.H - PAD * 2 - ICON - 30 && x > this.style.left && x < this.style.left + this.style.width;
        const mx = inside ? x - this.style.left : null;
        if (mx !== this.mouseX) { this.mouseX = mx; this.requestPaint(); }
    }
    targets() {
        // Magnification from the pointer, with a smooth gaussian falloff (on the rest positions)
        const rest = this.positions(DOCK_IDS.map(() => 1));
        return rest.map((p) => this.mouseX === null ? 1 : 1 + MAG * Math.exp(-Math.pow((p.x + ICON / 2 - this.mouseX) / SPREAD, 2)));
    }
    paint(ctx, w, h) {
        const t = UI.theme, dark = t.name != "light";
        const targets = this.targets();
        let moving = false;
        for (let i = 0; i < this.scales.length; i++) {
            const d = targets[i] - this.scales[i];
            this.scales[i] += d * 0.28;
            if (Math.abs(d) > 0.002) moving = true; else this.scales[i] = targets[i];
        }
        const pos = this.positions(this.scales);
        const left = pos[0].x - PAD, right = pos[pos.length - 1].x + pos[pos.length - 1].s + PAD;
        const top = h - ICON - PAD * 2 - 8;
        // The glass shelf
        ctx.shadowColor = "rgba(0, 0, 0, 0.35)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
        ctx.fillStyle = dark ? "rgba(28, 28, 36, 0.55)" : "rgba(255, 255, 255, 0.5)";
        ctx.fillRect(left, top, right - left, h - top - 8, 22);
        ctx.shadowColor = "rgba(0, 0, 0, 0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
        ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.16)" : "rgba(255, 255, 255, 0.8)";
        ctx.lineWidth = 1;
        ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, h - top - 9, 22);
        const now = Date.now();
        DOCK_IDS.forEach((id, i) => {
            const app = Shell.apps[id], p = pos[i], s = p.s;
            let bounce = 0;
            if (this.bounces[id]) {
                const k = (now - this.bounces[id]) / 1000;
                if (k < 1.1) { bounce = Math.abs(Math.sin(k * Math.PI * 2.7)) * 26 * (1 - k / 1.1); moving = true; }
                else delete this.bounces[id];
            }
            const y = h - PAD - 8 - s - bounce;
            const g = ctx.createLinearGradient(p.x, y, p.x, y + s);
            g.addColorStop(0, app.colors[0]); g.addColorStop(1, app.colors[1]);
            ctx.fillStyle = g;
            ctx.fillRect(p.x, y, s, s, s * 0.24);
            ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
            ctx.fillRect(p.x, y, s, s * 0.5, s * 0.24);
            UI.drawIcon(ctx, app.icon, p.x + s / 2, y + s / 2, s * 0.5, "#ffffff");
            // Running
            if (Shell.windows.some((w) => w.app === app)) {
                ctx.fillStyle = dark ? "rgba(255, 255, 255, 0.85)" : "rgba(0, 0, 0, 0.7)";
                ctx.beginPath(); ctx.arc(p.x + s / 2, h - 11, 2.2, 0, Math.PI * 2); ctx.fill();
            }
            // Label above the icon under the pointer: after a short dwell, faded in, and never over a window
            const under = this.mouseX !== null && this.mouseX >= p.x && this.mouseX <= p.x + s;
            if (under && this.tipId !== id) { this.tipId = id; this.tipSince = now; }
            if (under) {
                UI.setFont(ctx, { fontSize: 12 });
                const tw = UI.measureText(app.name, { fontSize: 12 }) + 18;
                const lx = p.x + s / 2 - tw / 2, ly = y - 34;
                const gx = this.style.left + lx, gy = this.style.top + ly;
                const covered = Shell.windows.some((w) => !w.minimized && w.style.opacity !== 0 && w.rect.x < gx + tw + 6 && w.rect.x + w.rect.w > gx - 6 && w.rect.y < gy + 30 && w.rect.y + w.rect.h > gy - 6);
                const a = covered ? 0 : Math.min(1, Math.max(0, (now - this.tipSince - 350) / 150));
                if (!covered && a < 1) moving = true;
                if (a > 0) {
                    ctx.globalAlpha = a;
                    ctx.fillStyle = dark ? "rgba(30, 30, 38, 0.9)" : "rgba(255, 255, 255, 0.92)";
                    ctx.fillRect(lx, ly, tw, 24, 7);
                    ctx.fillStyle = t.foreground;
                    ctx.textAlign = "center"; ctx.textBaseline = "middle";
                    ctx.fillText(app.name, p.x + s / 2, y - 22 + 0.5);
                    ctx.globalAlpha = 1;
                }
            }
        });
        if (this.mouseX === null) this.tipId = null;
        if (moving) this._uiRepaintSoon();
    }
    onPress(e) {
        const x = e.x - this.style.left;
        const pos = this.positions(this.scales);
        const i = pos.findIndex((p) => x >= p.x - GAP / 2 && x <= p.x + p.s + GAP / 2);
        if (i < 0) return;
        const id = DOCK_IDS[i];
        if (id == "launcher") openLauncher();
        else openApp(id);
    }
}
UI.define("shell-dock", Dock);

/* --------------------------------------------------------------------------------------------- Launcher */
function openLauncher() {
    Shell.wallpaper.wake();
    const items = Object.values(Shell.apps).filter((a) => a.id != "launcher").map((a) => ({
        label: a.name, group: "Applications", icon: a.icon, keywords: a.keywords || "", onSelect: () => openApp(a.id)
    }));
    items.push({ label: "Light theme", group: "System", icon: "ion-ios-sunny", onSelect: () => setTheme("light") });
    items.push({ label: "Dark theme", group: "System", icon: "ion-ios-moon", onSelect: () => setTheme("dark") });
    items.push({ label: "Send a test notification", group: "System", icon: "ion-ios-bell", onSelect: () => notify("Hello from the launcher", "Notifications are UI.toast()") });
    return UI.command(items, { placeholder: "Open an app or run a command..." });
}

function notify(title, description, variant) {
    if (Shell.dnd) return;
    UI.toast(title, { description, variant });
}

/* --------------------------------------------------------------------------------------------- Start */
window.addEventListener("ready", () => {
    Shell.W = window.innerWidth;
    Shell.H = window.innerHeight;
    Shell.wallpaper = new Wallpaper(document.canvas);

    const desktop = Shell.desktop = new Elements.element({});
    Object.assign(desktop.style, { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" });
    document.canvas.add(desktop);

    Shell.status = UI.create("shell-status");
    desktop.add(Shell.status);
    Shell.dock = UI.create("shell-dock");
    desktop.add(Shell.dock);
    Shell.dock.layoutDock();

    // Any pointer move: the dock, and the wallpaper wakes up
    document.canvas.on("mousemove", (e) => { Shell.dock.hover(e.x, e.y); Shell.wallpaper.wake(); });
    document.canvas.on("mousedown", () => Shell.wallpaper.wake());
    window.on("keydown", (e) => {
        Shell.wallpaper.wake();
        if (e.ctrlKey && e.keyCode == 32) openLauncher();
    });
    desktop.on("resize", () => {
        if (window.innerWidth == Shell.W && window.innerHeight == Shell.H) return;
        Shell.W = window.innerWidth;
        Shell.H = window.innerHeight;
        Shell.wallpaper.resize(Shell.W, Shell.H);
        Shell.dock.layoutDock();
    });

    openApp("photos");
    openApp("notes");
    openApp("terminal");
    setTimeout(() => notify("Welcome to nidium OS", "Ctrl+Space opens the launcher. Drag a window to an edge to snap it."), 600);
    setTimeout(() => notify("New message from Ada", "\"The glass panels look unreal. Ship it.\"", "info"), 9000);

    if (process.argv.indexOf("--selftest") != -1) selfTest();
    const appsArg = process.argv.find((a) => a.startsWith("--apps="));
    if (appsArg) appsTest(appsArg.split("=")[1].split(","));
});

/* Drives the shell with simulated mouse events, for the screenshots (times from the start, in ms) */
function selfTest() {
    const M = (type, x, y) => window.simulateMouse(type, x, y);
    const at = (ms, fn) => setTimeout(fn, ms);
    const log = (s) => console.log("[desktop] " + s);
    const dockY = Shell.H - 40;
    const icon = (id) => { const r = Shell.dock.iconRect(id); return [r.x + r.w / 2, r.y + r.h / 2]; };
    // 1. Hover the dock
    at(1500, () => { log("hover dock"); M("move", icon("terminal")[0] + 20, dockY); });
    // 2. Drag the notes window by its title bar, then snap it to the left half
    at(2600, () => {
        log("drag notes");
        const w = Shell.windows.find((w) => w.app.id == "notes"), r = w.rect;
        const x0 = r.x + r.w / 2, y0 = r.y + 18;
        M("move", x0, y0); M("down", x0, y0);
        for (let i = 1; i <= 10; i++) at(i * 50, () => { M("move", x0 - i * (x0 - 2) / 10, y0 + i * 20); if (i == 5) log("mid " + JSON.stringify(w.rect)); });
        at(600, () => { log("before up " + JSON.stringify(w.rect)); M("up", 2, y0 + 200); });
        at(1100, () => log("after snap " + JSON.stringify(w.rect)));
    });
    // 3. Launch the calculator from the dock (bounce)
    at(4000, () => { log("launch calculator"); const [x, y] = icon("calculator"); M("move", x, y); M("click", x, y); });
    // 4. The control center
    at(5200, () => { log("control center"); M("move", Shell.W - 100, 15); M("click", Shell.W - 100, 15); });
    at(6600, () => { log("control center open: " + (s_CC && s_CC.isOpen)); M("move", 1300, 600); M("click", 1300, 600); });
    at(6900, () => { log("control center open after a click outside: " + (s_CC && s_CC.isOpen)); });
    // 5. The launcher
    at(7000, () => { log("launcher"); Shell.launcher = openLauncher(); Shell.launcher.type("ca"); });
    at(8400, () => { Shell.launcher.close(); });
    // 6. Minimize the photos window into the dock
    at(8700, () => {
        log("minimize photos");
        const w = Shell.windows.find((w) => w.app.id == "photos");
        focusWindow(w);
        const r = w.rect;
        M("move", r.x + 40, r.y + 19); M("down", r.x + 40, r.y + 19); M("up", r.x + 40, r.y + 19);
    });
    at(9500, () => { const w = Shell.windows.find((w) => w.app.id == "photos"); log("photos minimized " + w.minimized + ", hidden " + !w.visible + ", scale " + w.scaleX + "," + w.scaleY); });
    // 7. The dock icon takes it back
    at(9700, () => { log("restore photos"); const [x, y] = icon("photos"); M("move", x, y); M("click", x, y); });
    at(10500, () => {
        const w = Shell.windows.find((w) => w.app.id == "photos");
        log("photos restored: minimized " + w.minimized + ", rect " + JSON.stringify(w.rect) + ", scale " + w.scaleX + "," + w.scaleY + ", translate " + w.translateX + "," + w.translateY + ", opacity " + w.style.opacity);
        log("frames " + JSON.stringify(document.getFrameStats ? document.getFrameStats() : {}));
    });
    // The wallpaper stops 20 s after the last input (8.7 s): nothing should run after 29 s
    at(31000, () => { log("at 31 s " + JSON.stringify(document.getFrameStats())); });
    at(36000, () => { log("at 36 s " + JSON.stringify(document.getFrameStats())); });
}

/* Opens hosted apps side by side (--apps=relay,skyline,pulse), then closes the first one */
function appsTest(ids) {
    const log = (m) => console.log("[desktop] " + m);
    const n = ids.length, top = Shell.BAR + 6, h = Shell.H - top - 96, w = (Shell.W - 6 * (n + 1)) / n;
    setTimeout(() => {
        ids.forEach((id, i) => {
            const win = openApp(id);
            setTimeout(() => win.setRect({ x: 6 + i * (w + 6), y: top, w, h }), 300);
            log("opened " + id + (win.hosted && win.hosted.error ? " ERROR " + win.hosted.error : ""));
        });
    }, 1000);
    let s0 = null;
    setTimeout(() => { s0 = document.getFrameStats(); s0.t = Date.now(); }, 3000);
    setTimeout(() => {
        const s = document.getFrameStats();
        log("frames " + JSON.stringify(s) + ", " + Math.round((s.frames - s0.frames) * 1000 / (Date.now() - s0.t)) + " fps from 3 to 6 s");
        for (const win of Shell.windows) if (win.hosted) {
            const st = win.hosted.state;
            log(win.app.id + ": timeouts " + st.timeouts.size + ", intervals " + st.intervals.size + ", frames " + st.frames.size + ", listeners " + st.listeners.length);
        }
    }, 6000);
    // A click in the list of Relay opens the conversation, in its own window
    if (ids[0] == "relay") setTimeout(() => {
        const relay = Shell.windows.find((w) => w.app.id == "relay");
        const r = UI.bounds(relay.hosted.byId("list"));
        const x = r.left + 120, y = r.top + 64 * 2 + 32;
        log("subject before: '" + relay.hosted.byId("subject").textContent + "'");
        log("list at " + JSON.stringify(r) + ", click at " + x + "," + y);
        window.simulateMouse("move", x, y); window.simulateMouse("down", x, y); window.simulateMouse("up", x, y);
        setTimeout(() => log("after a click on the third row: current " + relay.hosted.state.own.Relay.store.current + ", subject '" + relay.hosted.byId("subject").textContent + "', front window " + Shell.windows[Shell.windows.length - 1].app.id), 300);
    }, 4000);
    if (process.argv.indexOf("--close") != -1) setTimeout(() => closeWindow(Shell.windows.find((w) => w.app.id == ids[0])), 9000);
}
