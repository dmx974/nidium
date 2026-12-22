/*
 * Orbital Foundry: a ring station being built in orbit around a gas giant. One WebGL 2 canvas (the sky, the hull,
 * what flies around it), the HDR frame of Helios Command (4 samples, depth of field, bloom, tone mapping) and its
 * bus for what happens (Helios.on(type, fn)).
 */
"use strict";

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;
    const canvas = new Canvas(W, H);
    Object.assign(canvas, { position: "relative", left: 0, top: 0 });
    root.add(canvas);
    const gl = GX.context(canvas);
    if (!GX.gl2) {
        console.log("[foundry] WebGL 2 is needed");
        const ctx = root.getContext("2d");
        ctx.fillStyle = "#9ab";
        ctx.fontSize = 16;
        ctx.fillText("Orbital Foundry needs WebGL 2", 40, 60);
        return;
    }
    console.log("[foundry] WebGL 2" + (GX.samples ? ", " + GX.samples + " samples" : ""));

    const arg = (name) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
    const has = (name) => process.argv.indexOf("--" + name) != -1;

    let start = Date.now();
    const yard = new Yard(11);
    console.log("[foundry] yard: " + RING.COUNT + " plates, " + yard.staticCount + " beams and panels, a plan of " + yard.events.length + " events over " +
        Math.round(yard.end) + " s, " + (Date.now() - start) + " ms");
    const cam = new Camera();
    cam.near = 0.3;
    cam.far = 1200;
    const post = new Post(gl);
    post.bloomGain = 0.8;
    post.threshold = 1.1;
    const sky = new Sky(gl);
    const parts = new Parts(gl, yard);
    const drones = new Drones(gl, yard, 5);
    const shuttles = new Shuttles(gl, 3);
    parts.extra = shuttles;
    const shafts = new Shafts(gl);
    const frame = { cam, time: 0, dt: 0, res: [W, H] };
    const room = { cam, post, sky, yard, parts, drones, shuttles, time: 0, fps: 0 };
    let board = null;
    const film = new Film(root, cam, post, room, { move: (x, y) => board.onMove(x, y), click: (x, y) => board.onClick(x, y) });
    room.film = film;
    board = new Board(root, room);
    Helios.board = board;
    Helios.room = room;
    Helios.film = film;

    function resize() {
        canvas.width = W;
        canvas.height = H;
        // In points: what is a size on the screen has the same one whatever the pixels of the display (GX.ratio)
        frame.res = [W, H];
        post.resize(gl.drawingBufferWidth, gl.drawingBufferHeight);
        cam.w = W;
        cam.h = H;
        cam.aspect = W / H;
        shafts.resize(W, H);
        board.layout(W, H);
    }
    resize();

    // What the yard says, for who listens (the sound): where it is heard from, and how far
    const heardAt = (pos) => {
        const p = cam.project(pos);
        return { distance: V3.dist(pos, cam.eye), pan: p ? clamp(p[0] / W * 2 - 1, -1, 1) : 0, seen: !!p && p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H };
    };
    yard.on((type, e) => {
        if (type == "sector") Helios.emit("sector:done", e);
        else if (type == "weld") Helios.emit("weld", Object.assign({ plate: e.plate, site: yard.times[e.plate * 8 + 5], duration: yard.times[e.plate * 8 + 2] }, heardAt(yard.place(e.plate).pos)));
        else if (type == "place") Helios.emit("plate", Object.assign({ plate: e.plate, site: yard.times[e.plate * 8 + 5] }, heardAt(yard.place(e.plate).pos)));
    });

    // --time=<s>: where the plan starts. --sun=<s>: the sun as it is at that time, for good. --shot=<n> --hold
    const t0 = Date.now(), offset = Number(arg("time")) || 0, sunAt = arg("sun") === "" ? -1 : Number(arg("sun"));
    shuttles.settle(offset);
    if (arg("shot")) { room.time = offset; film.cut(Number(arg("shot")) - 1); }
    if (has("hold")) film.hold = true;
    if (has("events")) Helios.on("*", (e) => console.log("[foundry] event " + e.type + " " + JSON.stringify(e).slice(0, 170)));

    // --selftest: goes through the room with simulated mouse events, and prints what it checked
    if (has("selftest")) {
        const say = (what, ok, text) => console.log("[foundry] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
        const seen = {};
        Helios.on("*", (e) => { seen[e.type] = (seen[e.type] || 0) + 1; });
        const click = (x, y) => { window.simulateMouse("move", x, y); window.simulateMouse("down", x, y, 0); window.simulateMouse("up", x, y, 0); };
        const shot = (i) => { const b = board.shots.buttons[i]; click(b.x + 60, b.y + 20); };
        const sizes = (w, h) => "window " + window.innerWidth + "x" + window.innerHeight + ", scene " + canvas.width + "x" + canvas.height + ", overlay " +
            board.overlay.canvas.width + "x" + board.overlay.canvas.height + ", camera " + cam.w + "x" + cam.h + ", post " + post.w + "x" + post.h;
        const sized = (w, h) => window.innerWidth == w && canvas.width == w && canvas.height == h && board.overlay.canvas.width == w && cam.w == w && cam.h == h &&
            Math.abs(post.w / post.h - w / h) < 0.01;
        let yaw = 0, pitch = 0, dist = 0, picked = -1;
        const steps = [
            [1500, () => {
                // The first pixels of a drag take the camera
                window.simulateMouse("move", 800, 450); window.simulateMouse("down", 800, 450, 0);
                window.simulateMouse("move", 810, 455); window.simulateMouse("move", 820, 460);
            }],
            [1700, () => {
                yaw = film.free ? film.free.goal.yaw : 0; pitch = film.free ? film.free.goal.pitch : 0;
                for (let k = 3; k <= 12; k++) window.simulateMouse("move", 800 + k * 10, 450 + k * 5);
                window.simulateMouse("up", 920, 510, 0);
            }],
            [2500, () => {
                // 100 pixels to the right and 50 down: 0.6 and 0.25 radians
                const f = film.free, ok = !!f && Math.abs(f.goal.yaw - (yaw - 0.6)) < 0.001 && Math.abs(f.goal.pitch - (pitch + 0.25)) < 0.001 && Math.abs(f.yaw - f.goal.yaw) < 0.01;
                say("drag", ok && seen.camera >= 1, f ? "the camera is free, turned by " + (f.yaw - yaw).toFixed(3) + ", " + (f.pitch - pitch).toFixed(3) + " radians" : "the camera is still on the film");
                dist = f ? f.goal.dist : 0;
                window.simulateMouse("wheel", 800, 450, 0, -128);
            }],
            [3200, () => { const f = film.free; say("wheel", !!f && f.goal.dist < dist * 0.8 && Math.abs(f.dist - f.goal.dist) < 0.5, f ? "distance " + dist.toFixed(1) + " -> " + f.dist.toFixed(1) : "no free camera"); window.setSize(1280, 720); }],
            [3800, () => { say("resize", sized(1280, 720), sizes()); window.setSize(1600, 900); }],
            [4600, () => { say("resize back", sized(1600, 900), sizes()); shot(3); }],
            [5200, () => {
                say("shot bar", film.index == 3 && !film.free, "on shot " + (film.index + 1) + " (" + film.shot.id + ")");
                film.hold = true;
                // A plate in place, facing the camera, in the free part of the window, that the ray finds
                for (let i = 0; i < RING.COUNT && picked < 0; i += 7) {
                    if (yard.stage(i, room.time) < 2) continue;
                    const f = yard.place(i), p = cam.project(f.pos);
                    if (!p || V3.dot(f.n, V3.norm(V3.sub(cam.eye, f.pos))) < 0.6 || p[0] < 400 || p[0] > W - 400 || p[1] < 120 || p[1] > H - 140) continue;
                    if (board.pick(p[0], p[1]) == i) { picked = i; click(Math.round(p[0]), Math.round(p[1])); }
                }
            }],
            [5800, () => { say("pick", picked >= 0 && board.sel == picked, picked >= 0 ? board.plateName(picked) + " selected: " + (board.sel == picked) + ", " + STAGES[yard.stage(picked, room.time)] : "no plate found"); film.hold = false; shot(1); }],
            [9000, () => shot(6)],
            [9500, () => console.log("[foundry] selftest docking shot: " + (film.shot.id == "dock" ? "on air, behind " + film.params.shuttle.name : "no shuttle about to dock, shot refused"))],
            [21000, () => shot(0)],
            [24000, () => {
                const C = yard.count;
                say("yard", seen.weld > 5 && seen.plate > 5 && seen.dock >= 1 && drones.made > 0, (seen.weld || 0) + " welds started, " + (seen.plate || 0) + " plates placed, " + (seen.dock || 0) +
                    " docks, " + (seen.undock || 0) + " departures, " + (seen.cut || 0) + " cuts, " + drones.made + " sparks in the last frame");
                console.log("[foundry] selftest done: hull " + (yard.progress * 100).toFixed(1) + " %, " + C.flying + " in flight, " + C.welding + " welds, " + room.fps + " fps");
            }]];
        for (const s of steps) setTimeout(s[1], s[0]);
    }

    let frames = 0, fpsStart = 0, last = 0, exposure = 1, saidAt = 0, ring = 1, ringDone = false, flash = 0;
    room.ring = () => ring;

    function loop() {
        requestAnimationFrame(loop);
        const real = (Date.now() - t0) / 1000, t = real + offset;
        const dt = last ? Math.min(0.1, real - last) : 1 / 60;
        last = real;
        frames++;
        if (real - fpsStart >= 1) {
            room.fps = Math.round(frames / (real - fpsStart));
            console.log("[foundry] fps " + room.fps + ", " + yard.welds.size + " welds, " + drones.made + " sparks in the last frame");
            frames = 0;
            fpsStart = real;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            resize();
        }
        room.time = frame.time = t;
        frame.dt = dt;
        yard.update(t);
        // The ring is closed: it is shown for 25 seconds, then the yard starts the next one
        if (yard.complete && !ringDone) {
            ringDone = true;
            Helios.emit("ring:done", { ring, plates: RING.COUNT });
        }
        if (ringDone && t > yard.end + 25) {
            ringDone = false;
            ring++;
            yard.plan(t);
            flash = 1;
            Helios.emit("ring:new", { ring });
        }
        flash = Math.max(0, flash - dt * 1.2);
        post.flash = flash;
        sky.update(sunAt >= 0 ? sunAt : t, dt);
        shuttles.update(t, heardAt);
        film.update(t, dt);
        // The eye gets used to the night
        exposure += ((sky.day > 0.5 ? 1.0 : 1.0 + (1 - sky.day * 2) * 1.2) - exposure) * (1 - Math.exp(-dt * 0.8));
        post.exposure = exposure;
        drones.update(frame);
        parts.setLights(cam, drones.lights);
        if (real - saidAt >= 0.5) {
            saidAt = real;
            Helios.emit("weld:density", { welds: yard.welds.size, nearest: drones.lights.length ? drones.lights[0].d : -1, sparks: drones.made });
        }

        sky.reflect();
        post.begin();
        sky.draw(cam);
        parts.draw(frame, sky, post);
        drones.draw(frame, sky, parts);
        drones.drawSparks(frame);
        shafts.draw(post, cam, sky);
        post.end(cam, t);

        board.update(t, dt);
    }
    Helios.emit("boot", {});
    requestAnimationFrame(loop);
});
