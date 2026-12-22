/*
 * Kessler Watch: the room. One WebGL canvas (the Earth, 23 000 objects in orbit and what they leave behind when
 * they break up), the camera rig and the HDR frame of Helios Command, the catalog that screens the conjunctions,
 * and the 2D layers above.
 */
"use strict";

// gain, size, low: how the points are drawn from there (low: the gain of the low orbits, which are a ball of light
// from far away). The center of the third one follows what is watched
const VIEWS = [
    { id: "leo", name: "LOW ORBIT", sub: "200 - 2 000 KM", center: [0, 0, 0], dist: 40, min: 15, max: 90, yaw: 0.6, pitch: 0.32, minPitch: -1.3, drift: 0.02, range: 12, fall: 70, gain: 1.1, size: 0.36, low: 1 },
    { id: "geo", name: "GEO BELT", sub: "35 786 KM", center: [0, 0, 0], dist: 205, min: 110, max: 380, yaw: -0.5, pitch: 0.26, minPitch: -1.3, drift: 0.012, range: 90, fall: 320, gain: 2.2, size: 0.62, low: 0.1 },
    { id: "chase", name: "CONJUNCTION", sub: "CLOSEST APPROACH", center: [0, 0, 12], dist: 2.2, min: 0.5, max: 14, yaw: 0.9, pitch: 0.3, minPitch: -1.3, drift: 0.05, range: 2.5, fall: 40, gain: 1.0, size: 0.3, low: 1 },
    { id: "polar", name: "POLAR", sub: "SHELLS FROM ABOVE", center: [0, 0, 0], dist: 100, min: 40, max: 380, yaw: 0, pitch: 1.3, minPitch: -1.3, drift: 0.01, range: 50, fall: 200, gain: 1.5, size: 0.46, low: 0.3 }
];

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;
    const canvas = new Canvas(W, H);
    Object.assign(canvas, { position: "relative", left: 0, top: 0 });
    root.add(canvas);
    const gl = GX.context(canvas);
    console.log("[kessler] " + (GX.gl2 ? "WebGL 2" : "WebGL 1") + (GX.samples ? ", " + GX.samples + " samples" : ""));

    let start = Date.now();
    const catalog = new Catalog(7);
    console.log("[kessler] catalog: " + catalog.count + " objects, " + catalog.conjunctions.length + " conjunctions, " + (Date.now() - start) + " ms");
    const cam = new Camera();
    const post = new Post(gl);
    post.bloomGain = 0.7;
    const space = new Space(gl);
    start = Date.now();
    const field = new Field(gl, catalog);
    console.log("[kessler] map: " + (GEO.real ? "Natural Earth" : "outlines by hand") + ", " + (Date.now() - start) + " ms");
    const frame = { cam, time: 0, dt: 0, res: [W, H] };

    function resize() {
        canvas.width = W;
        canvas.height = H;
        // In points: what is a size on the screen has the same one whatever the pixels of the display (GX.ratio)
        frame.res = [W, H];
        post.resize(gl.drawingBufferWidth, gl.drawingBufferHeight);
        cam.w = W;
        cam.h = H;
        cam.aspect = W / H;
    }
    resize();

    let watch = null;
    const rig = new Rig(root, cam, post, VIEWS, { move: (x, y) => watch.onMove(x, y), click: (x, y) => watch.onClick(x, y) });
    rig.update(0);
    const room = { cam, post, catalog, field, view: rig, stations: VIEWS, flyTo: (id) => rig.flyTo(id), time: 0, fps: 0 };
    watch = new Watch(root, room);
    Helios.room = room;
    Helios.catalog = catalog;
    Helios.flyTo = room.flyTo;
    Helios.station = () => rig.station.id;

    const arg = (name) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
    if (arg("station")) setTimeout(() => rig.flyTo(arg("station")), 300);
    if (arg("warp")) setTimeout(() => watch.setWarp(Number(arg("warp"))), 500);
    // --selftest: goes through the room with simulated mouse events, prints what the bus says and what it checked
    if (process.argv.indexOf("--selftest") != -1) {
        const say = (what, ok, text) => console.log("[kessler] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
        Helios.on("*", (e) => { if (!/hover|pass|zoom/.test(e.type)) console.log("[kessler] event " + e.type + " " + JSON.stringify(e).slice(0, 170)); });
        const click = (x, y) => { window.simulateMouse("move", x, y); window.simulateMouse("down", x, y, 0); window.simulateMouse("up", x, y, 0); };
        const button = (name) => { const b = watch.buttons.find((q) => q.name == name), P = watch.controls.canvas; click(P.left + b.x + 10, P.top + b.y + 10); };
        const station = (i) => click(watch.bar.buttons[i].x + 40, watch.bar.buttons[i].y + 20);
        const sizes = () => [["scene", canvas.width, canvas.height], ["overlay", watch.overlay.canvas.width, watch.overlay.canvas.height],
            ["camera", cam.w, cam.h], ["post", Math.round(post.w / GX.ratio), Math.round(post.h / GX.ratio)]];
        let picked = -1, before = 0, row = null;
        const steps = [
            [1500, () => rig.exercise("kessler", sizes)],
            // A payload in the free part of the window, alone within 30 pixels
            [5500, () => {
                for (let i = 0; i < catalog.count && picked < 0; i++) {
                    if (catalog.kind(i) != 0) continue;
                    const pos = catalog.where(i), p = cam.project(pos);
                    if (!p || watch.behind(pos) || p[0] < 420 || p[0] > W - 420 || p[1] < 120 || p[1] > H - 160) continue;
                    if (watch.pick(p[0], p[1], 5) == i && watch.pick(p[0] + 9, p[1], 5) < 0) { picked = i; click(Math.round(p[0]), Math.round(p[1])); }
                }
            }],
            [6000, () => say("pick", picked >= 0 && watch.sel == picked, picked >= 0 ? catalog.name(picked) + " selected: " + (watch.sel == picked) : "no free object found")],
            [6300, () => { row = catalog.conjunctions[1]; click(watch.list.canvas.left + 100, watch.list.canvas.top + 56 + 20); }],
            [6600, () => say("conjunction row", !!row && !!watch.pair && watch.pair.id == row.id, watch.pair ? catalog.name(watch.pair.a) + " x " + catalog.name(watch.pair.b) + " watched" : "none")],
            [6800, () => button("warp60")],
            [7800, () => { say("rate", catalog.warp == 60 && catalog.rate > 30, "x" + catalog.warp + ", running at x" + catalog.rate.toFixed(0)); before = catalog.tracked; button("breakup"); }],
            [8500, () => say("breakup", catalog.stats.breakups >= 1 && catalog.kinds[3] > 100 && !catalog.alive(picked),
                catalog.kinds[3] + " fragments, " + before + " -> " + catalog.tracked + " tracked, parent gone: " + !catalog.alive(picked))],
            [9000, () => click(watch.kinds.canvas.left + 60, watch.kinds.canvas.top + 47 + 2 * 22)],
            [9500, () => { say("filter", field.show[2] == 0, "debris hidden: " + (field.show[2] == 0)); click(watch.kinds.canvas.left + 60, watch.kinds.canvas.top + 47 + 2 * 22); }],
            [10500, () => station(2)], [14500, () => button("cascade")],
            [15000, () => { say("cascade", catalog.armed, "armed: " + catalog.armed); button("warp600"); }],
            [19000, () => { button("cascade"); button("warp1"); station(1); }], [23000, () => station(3)], [27000, () => station(0)],
            [31000, () => {
                const S = catalog.stats;
                console.log("[kessler] selftest done on " + rig.station.id + ": " + catalog.tracked + " tracked, " + S.breakups + " breakups, " + S.collisions + " collisions, " +
                    S.passes + " passes, T+" + Math.round(catalog.time) + " s");
            }]];
        for (const s of steps) setTimeout(s[1], s[0]);
    }

    let frames = 0, fpsStart = 0, last = 0, spent = 0, worst = 0;
    const look = { gain: VIEWS[0].gain, size: VIEWS[0].size, low: VIEWS[0].low };
    const t0 = Date.now();

    function loop() {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000;
        const dt = last ? Math.min(0.1, t - last) : 1 / 60;
        last = t;
        frames++;
        if (t - fpsStart >= 1) {
            room.fps = Math.round(frames / (t - fpsStart));
            console.log("[kessler] fps " + room.fps + ", catalog " + (spent / frames).toFixed(2) + " ms per frame, " + worst.toFixed(1) + " at worst");
            frames = spent = worst = 0;
            fpsStart = t;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            resize();
        }
        room.time = frame.time = t;
        frame.dt = dt;
        const c0 = Date.now();
        catalog.update(dt, t);
        const c1 = Date.now() - c0;
        spent += c1;
        worst = Math.max(worst, c1);
        // The panels first: they tell where the third station is
        watch.update(t, dt);
        rig.update(dt);
        field.update(t, dt);

        post.begin();
        space.draw(frame);
        field.drawOpaque(frame);
        // Everything that glows: added, tested against the depth of the Earth, without writing its own
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        const s = rig.flight ? rig.flight.to : rig.station;
        for (const k of ["gain", "size", "low"]) look[k] += (s[k] - look[k]) * (1 - Math.exp(-dt * 3));
        field.drawGlow(frame, look.gain, look.size, look.low);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        post.flash = Math.max(0, post.flash - dt * 1.6);
        post.end(cam, t);
    }
    Helios.emit("boot", {});
    requestAnimationFrame(loop);
});
