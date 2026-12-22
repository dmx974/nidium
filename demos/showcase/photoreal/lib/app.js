/*
 * Photoreal: what the demos share. The WebGL 2 canvas of the window, the renderer, the HUD with its common
 * panels (render stats, post processing), the orbit camera (drag, wheel) and the director of the cinematic
 * mode (shots, with cuts and moves), the loop, and the event hook of the demo (for the sound):
 *
 *   globalThis.Photoreal.on("cut", ({ name }) => ...)        a camera cut of the cinematic mode
 *   globalThis.Photoreal.on("control", ({ label, value }) => ...)   a control of the HUD
 *   globalThis.Photoreal.on(<demo specific>, ...)            see ../README.md
 *
 * Arguments of the demos: --orbit (starts in the orbit mode instead of the cinematic one), --shot=N (holds that
 * shot), --hide-ui, --scale=0.5 (render resolution), --seconds=N (quits after N seconds, logging the timings).
 */

import { Renderer } from "./renderer.js";
import { HUD, formatCount } from "./hud.js";
import { v3, clamp, smoothstep, lerp } from "./math.js";

/*
 * The assets a showcase downloads apart (install.bat, sh install.sh) : true when each one is there, in the assets
 * folder of the showcase or in the one the showcases shared before. Otherwise a notice over the window says what is
 * missing and the command that gets it (the AssetNotice module of nidium), and the showcase doesn't start : the caller
 * returns. names : the directories under assets/, as "polyhaven/fern_02" or "khronos/CarConcept".
 */
export function assetsInstalled(name, names, shared = "../assets/") {
    return require("AssetNotice").check({
        name, required: true,
        files: names.map((n) => ["assets/" + n, shared + n]),
        detail: `Missing: ${names.length} models, textures and skies of Poly Haven and Khronos (CC0, CC-BY).`,
    });
}

export const args = {
    get(name, def) {
        const a = process.argv.find((s) => s.startsWith("--" + name + "="));
        return a ? a.split("=")[1] : def;
    },
    num(name, def) { const v = this.get(name, null); return v === null ? def : parseFloat(v); },
    flag(name) { return process.argv.indexOf("--" + name) !== -1; },
};

// The events of the demo, for the sound and other listeners
class Events {
    constructor() { this.listeners = {}; }
    on(name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn); return () => this.off(name, fn); }
    off(name, fn) { const l = this.listeners[name]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    emit(name, data) {
        for (const fn of this.listeners[name] || []) {
            try { fn(data); } catch (e) { console.log(`[photoreal] listener of ${name}: ${e.message}`); }
        }
        for (const fn of this.listeners["*"] || []) fn(name, data);
    }
}

const ease = (t) => t * t * (3 - 2 * t);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/*
 * The director: a list of shots { name, duration, from: { position, target, fov, focus, aperture },
 * to: {...}, ease } played in a loop. Each start of a shot is a cut.
 */
export class Director {
    constructor(app, shots) {
        this.app = app;
        this.shots = shots;
        this.index = -1;
        this.t = 0;
        this.hold = args.num("shot", -1);
    }

    update(dt, cam) {
        if (!this.shots.length) return;
        if (this.index < 0 || this.t >= this.shots[this.index].duration) {
            this.index = this.hold >= 0 ? this.hold % this.shots.length : (this.index + 1) % this.shots.length;
            this.t = 0;
            this.app.cut(this.shots[this.index].name);
        }
        const s = this.shots[this.index];
        const k = (s.ease || easeInOut)(clamp(this.t / s.duration, 0, 1));
        const from = typeof s.from === "function" ? s.from() : s.from, to = typeof s.to === "function" ? s.to() : s.to || from;
        cam.position = v3.lerp(from.position, to.position, k);
        cam.target = v3.lerp(from.target, to.target, k);
        cam.fov = lerp(from.fov || 40, to.fov || from.fov || 40, k) * Math.PI / 180;
        if (from.focus !== undefined) cam.focus = lerp(from.focus, to.focus === undefined ? from.focus : to.focus, k);
        else cam.focus = v3.len(v3.sub(cam.target, cam.position));
        cam.aperture = lerp(from.aperture || 0, to.aperture === undefined ? from.aperture || 0 : to.aperture, k);
        if (s.update) s.update(k, cam, this.t);
        this.t += dt;
    }
}

export class App {
    /*
     * o: title, subtitle, accent, orbit ({ target, distance, yaw, pitch, min, max }), shots, settings (of the renderer)
     */
    constructor(o) {
        this.o = o;
        this.events = new Events();
        globalThis.Photoreal = this.events;
        this.cinematic = !args.flag("orbit");
        this.time = 0;
        this.frames = 0;
        this.updaters = [];
        const or = o.orbit || {};
        this.orbit = {
            target: or.target || [0, 1, 0], distance: or.distance || 6, yaw: or.yaw || 0.6, pitch: or.pitch || 0.25,
            min: or.min || 1, max: or.max || 40, fov: or.fov || 40, minPitch: or.minPitch === undefined ? -0.05 : or.minPitch, maxPitch: or.maxPitch || 1.4,
        };
        this.goal = Object.assign({}, this.orbit);
        this.idle = 0;
    }

    async start() {
        const W = window.innerWidth, H = window.innerHeight;
        const root = document.canvas;
        this.scale = args.num("scale", 1);
        this.canvas = new Canvas(W, H);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        root.add(this.canvas);
        const gl = this.gl = this.canvas.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
        if (!gl || !gl.createVertexArray) throw new Error("WebGL 2 is not available");
        this.renderer = new Renderer(gl, this.o.settings || {});
        // --set=volumetric:0,exposure:1 overrides settings (to compare, and for the screenshots)
        for (const kv of (args.get("set", "") || "").split(",").filter(Boolean)) {
            const [k, v] = kv.split(":");
            this.renderer.settings[k] = isNaN(+v) ? v : +v;
        }
        // The pixels of the display (--scale: more or fewer of them); what is blurred stays as wide in points
        const ratio = () => this.gl.drawingBufferWidth / this.canvas.width;
        this.renderer.resize(W * this.scale * ratio(), H * this.scale * ratio(), ratio());
        this.renderer.on("cut", (e) => this.events.emit("cut", e));

        this.hud = new HUD(root, { title: this.o.title, subtitle: this.o.subtitle, accent: this.o.accent, info: this.o.info || [] });
        this.hud.on("control", (e) => this.events.emit("control", e));
        this.hud.on("hud", (e) => this.events.emit("hud", e));
        if (args.flag("hide-ui")) this.hud.toggle();
        this.director = new Director(this, this.o.shots || []);
        this._input();

        window.addEventListener("resize", () => {
            const w = window.innerWidth, h = window.innerHeight;
            this.canvas.width = w;
            this.canvas.height = h;
            this.renderer.resize(w * this.scale * ratio(), h * this.scale * ratio(), ratio());
        });
        this.loading = this.hud.panel("loading", { title: "LOADING", anchor: "bl", x: 20, y: 76, w: 360 });
        this.loadingText = "";
        this.loading.text(() => this.loadingText);
        this.hud.update(0, {}, false);
    }

    status(s) {
        this.loadingText = s;
        console.log(`[${this.o.name || "photoreal"}] ${s}`);
        if (this.loading) { this.loading.dirty = true; this.hud.update(0, {}, false); }
    }

    // The panels every demo has: render statistics and post processing
    commonPanels() {
        const R = this.renderer, S = R.settings, hud = this.hud;
        if (this.loading) {
            const i = hud.panels.indexOf(this.loading);
            if (i >= 0) hud.panels.splice(i, 1);
            if (this.loading.canvas) this.loading.canvas.hide();
            this.loading = null;
            hud.needsLayout = true;
        }
        const render = hud.panel("render", { title: "RENDER // GPU", anchor: "tl", x: 20, y: 66, w: 290 });
        render.graph("FRAME TIME", () => this.frameMs, { max: 16.7, unit: "ms", budget: 8.33 });
        render.stat("TRIANGLES", () => formatCount(R.stats ? R.stats.triangles : 0));
        render.stat("DRAW CALLS", () => (R.stats ? R.stats.drawCalls : 0));
        render.stat("RESOLUTION", () => `${R.width} x ${R.height}`);
        render.bars("CPU (ms)", () => [["shadows", R.timings.shadows || 0], ["scene", (R.timings.scene || 0) - (R.timings.shadows || 0)], ["post", (R.timings.total || 0) - (R.timings.scene || 0)], ["frame", this.jsMs || 0]], { max: 4 });

        const post = hud.panel("post", { title: "IMAGE", anchor: "bl", x: 20, y: 76, w: 290 });
        post.slider("EXPOSURE (EV)", { min: -4, max: 4, step: 0.1, value: S.exposure, format: (v) => (v > 0 ? "+" : "") + v.toFixed(1), onChange: (v) => (S.exposure = v) });
        post.choice("TONE MAPPING", ["AGX", "ACES", "LINEAR"], S.tonemap, (i) => (S.tonemap = i));
        post.toggle("TEMPORAL AA", S.taa, (v) => { S.taa = v; R.historyValid = false; });
        post.toggle("AMBIENT OCCLUSION", S.ssao, (v) => (S.ssao = v));
        post.slider("BLOOM", { min: 0, max: 0.2, step: 0.005, value: S.bloom, format: (v) => v.toFixed(3), onChange: (v) => (S.bloom = v) });
        this.dofToggle = post.toggle("DEPTH OF FIELD", true, (v) => (this.dof = v));
        this.dof = true;
        this.viewRow = post.choice("VIEW", ["LIT", "ALBEDO", "NORMAL", "ROUGH", "AO", "CLAY", "CAVITY"], 0, (i) => (S.debugView = i));
        return { render, post };
    }

    cut(name) {
        this.hud.shot = name.toUpperCase();
        this.renderer.cutCamera(name);
    }

    setCinematic(on) {
        this.cinematic = on;
        if (!on) {
            // The orbit continues from where the camera is
            const c = this.renderer.camera, d = v3.sub(c.position, this.goal.target);
            this.goal.distance = this.orbit.distance = v3.len(d);
            this.goal.yaw = this.orbit.yaw = Math.atan2(d[0], d[2]);
            this.goal.pitch = this.orbit.pitch = Math.asin(clamp(d[1] / this.goal.distance, -1, 1));
        } else {
            this.director.index = -1;
        }
        this.events.emit("mode", { cinematic: on });
    }

    _input() {
        let drag = null;
        this.canvas.addEventListener("mousedown", (e) => { drag = { x: e.x, y: e.y }; if (this.onPick) this.onPick(e); });
        this.canvas.addEventListener("mousemove", (e) => {
            if (!drag) return;
            const dx = e.x - drag.x, dy = e.y - drag.y;
            drag.x = e.x; drag.y = e.y;
            if (this.onDrag && this.onDrag(dx, dy, e)) return;
            if (this.cinematic) this.setCinematic(false);
            this.goal.yaw -= dx * 0.005;
            this.goal.pitch = clamp(this.goal.pitch + dy * 0.004, this.orbit.minPitch, this.orbit.maxPitch);
            this.idle = 0;
        });
        this.canvas.addEventListener("mouseup", () => { drag = null; });
        window.addEventListener("wheel", (e) => {
            if (this.cinematic) this.setCinematic(false);
            this.goal.distance = clamp(this.goal.distance * Math.exp((e.deltaY || -(e.yrel || 0) * 30) * 0.001), this.orbit.min, this.orbit.max);
            this.idle = 0;
        });
        window.addEventListener("keydown", (e) => {
            if (e.keyCode === 67) this.setCinematic(!this.cinematic);  // C
            if (e.keyCode === 32 && this.cinematic) this.director.t = 1e9; // space: next shot
            if (this.onKey) this.onKey(e.keyCode);
        });
    }

    _orbit(dt, cam) {
        const k = 1 - Math.exp(-dt * 8);
        for (const key of ["yaw", "pitch", "distance"]) this.orbit[key] += (this.goal[key] - this.orbit[key]) * k;
        this.orbit.target = v3.lerp(this.orbit.target, this.goal.target, k);
        // Slow auto rotation once idle
        this.idle += dt;
        if (this.idle > 6) this.goal.yaw += dt * 0.08;
        const o = this.orbit;
        cam.target = o.target.slice();
        cam.position = v3.add(o.target, v3.fromAngles(o.yaw, o.pitch, o.distance));
        cam.fov = o.fov * Math.PI / 180;
        cam.focus = o.distance;
        cam.aperture = 0;
    }

    // update(dt, t) is called before each frame
    run(update) {
        const R = this.renderer;
        let last = 0;
        const seconds = args.num("seconds", 0);
        const t0 = performance.now();
        let logClock = 0, logFrames = 0, logMs = 0, worst = 0;
        const loop = () => {
            requestAnimationFrame(loop);
            const now = performance.now();
            const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
            last = now;
            this.frameMs = dt * 1000;
            this.time += dt;
            const cam = R.camera;
            if (this.cinematic) this.director.update(dt, cam); else this._orbit(dt, cam);
            if (!this.dof) cam.aperture = 0;
            if (update) update(dt, this.time);
            R.render(dt);
            this.jsMs = performance.now() - now;
            this.hud.update(dt, R.stats || {}, this.cinematic);
            // Log once per second
            logClock += dt; logFrames++; logMs += this.jsMs; worst = Math.max(worst, dt * 1000);
            if (logClock >= 1) {
                console.log(`[${this.o.name}] fps ${(logFrames / logClock).toFixed(1)} worst ${worst.toFixed(1)}ms cpu ${(logMs / logFrames).toFixed(2)}ms tris ${formatCount(R.stats.triangles)} draws ${R.stats.drawCalls}`);
                logClock = 0; logFrames = 0; logMs = 0; worst = 0;
            }
            if (seconds && (now - t0) / 1000 > seconds) window.quit();
        };
        requestAnimationFrame(loop);
    }
}

export { ease, easeInOut, smoothstep };
