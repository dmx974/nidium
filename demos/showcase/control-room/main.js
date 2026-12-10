/*
 * Control room: builds the scene, runs one requestAnimationFrame loop for everything,
 * and schedules the detonations (the countdown, the sky, and every panel react to them).
 */
"use strict";

window.addEventListener("ready", () => {
    const root = document.canvas;
    const PERIOD = 14;
    const world = { next: 7, period: PERIOD, since: -1, target: null, fps: 0, coords: "", vector: "" };

    const panels = {
        top: new TopBar(), radar: new Radar(), gauges: new Gauges(), map: new WorldMap(), spectrum: new Spectrum(),
        terminal: new Terminal(), countdown: new Countdown(), threat: new Threat(), ticker: new Ticker(), reticle: new Reticle()
    };

    let W = window.innerWidth, H = window.innerHeight;
    const sky = new Sky(root, W, H);

    // All the 2D canvases are created again when the size of the window changes
    function build() {
        for (const c of LAYERS) c.removeFromParent();
        LAYERS.length = 0;
        const m = 16, gap = 10, top = 62, bottom = H - 44;
        const lw = 380, rw = 460;
        const cx0 = m + lw + gap, cx1 = W - m - rw - gap, cw = Math.min(600, cx1 - cx0);
        const ccx = (cx0 + cx1) / 2;

        panels.top.mount(root, m, 10, W - 2 * m);
        panels.reticle.mount(root);
        const rh = Math.min(420, Math.round((bottom - top) * 0.5));
        panels.radar.mount(root, m, top, lw, rh);
        panels.gauges.mount(root, m, top + rh + gap, lw, bottom - top - rh - gap);
        const mh = 250, sh = 150;
        panels.map.mount(root, W - m - rw, top, rw, mh);
        panels.spectrum.mount(root, W - m - rw, top + mh + gap, rw, sh);
        panels.terminal.mount(root, W - m - rw, top + mh + sh + 2 * gap, rw, bottom - top - mh - sh - 2 * gap);
        panels.countdown.mount(root, ccx - cw / 2, top, cw, 112);
        panels.threat.mount(root, ccx - cw / 2, bottom - 112, cw, 112);
        panels.ticker.mount(root, 0, H - 30, W);
    }
    build();

    let pending = 0;
    let frames = 0, fpsStart = 0, last = 0;
    const t0 = Date.now();

    function detonate(t) {
        sky.detonate(t);
        world.since = 0;
        for (const p of ["radar", "gauges", "map", "spectrum", "terminal", "threat"]) panels[p].detonation(t);
    }

    function loop(ts) {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000;
        const dt = last ? Math.min(0.1, t - last) : 1 / 60;
        last = t;

        // Frame rate, measured from the callbacks
        frames++;
        if (t - fpsStart >= 1) {
            world.fps = Math.round(frames / (t - fpsStart));
            console.log("[control-room] fps " + world.fps);
            frames = 0;
            fpsStart = t;
        }

        // Resize: wait until the size stays the same for 150 ms
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth; H = window.innerHeight;
            sky.resize(W, H);
            pending = t + 0.15;
        }
        if (pending && t > pending) { pending = 0; build(); }

        if (t >= world.next) {
            detonate(t);
            world.next = t + PERIOD;
        }
        world.since = sky.boomStart === undefined ? -1 : t - sky.boomStart;
        if (world.next - t < 6 && world.next - t > 5.9 && !world.armed) {
            world.armed = true;
            panels.terminal.push("target designated  grid 41-C  [ " + hex(4) + " ]", 1);
        }
        if (world.next - t > 6) world.armed = false;

        sky.frame(t);
        // Where the next (or the current) detonation is, for the reticle
        if (world.next - t < 5.5 && !(world.since >= 0 && world.since < 6)) {
            if (!world.aim || world.aimFor != world.next) {
                world.aimFor = world.next;
                const cam = sky.camera(world.next + 0.5, 0);
                const side = (Math.random() * 2 - 1) * 5;
                world.aim = [cam.ro[0] + cam.cw[0] * 20 + cam.cu[0] * side, 1.7, cam.ro[2] + cam.cw[2] * 20 + cam.cu[2] * side];
                sky.nextBoom = world.aim;
            }
            world.target = sky.project(world.aim);
        } else if (world.since >= 0 && world.since < 6) {
            world.target = sky.project(sky.boom);
        } else {
            world.target = null;
        }
        const c = sky.cam;
        world.coords = "LAT " + (51.4721 + c.ro[2] * 0.0003).toFixed(4) + " N   LON " + (0.0012 + c.ro[0] * 0.0003).toFixed(4) +
            " W   ALT " + Math.round(11240 + c.ro[1] * 80) + " M";
        world.vector = ((Math.atan2(c.cw[0], c.cw[2]) * 180 / Math.PI + 360) % 360).toFixed(1) + " DEG";

        for (const k in panels) panels[k].update(t, dt, world);
    }
    requestAnimationFrame(loop);
});
