/*
 * Helios Command: the room. One WebGL canvas the size of the window for the 3D scene (three stations far apart
 * in the same space), a camera that orbits a station and flies to another one, and the 2D layers above.
 */
"use strict";

const STATIONS = [
    { id: "earth", name: "ORBITAL", sub: "EARTH // SAT-NET", center: [0, 0, 0], dist: 36, min: 17, max: 70, yaw: -0.62, pitch: 0.2, range: 7, fall: 55 },
    { id: "terrain", name: "TACTICAL", sub: "SECTOR KILO-7", center: [64, -9, -26], at: [64, -4, -26], dist: 64, min: 24, max: 95, yaw: -0.5, pitch: 0.6, range: 9, fall: 60 },
    { id: "graph", name: "NETWORK", sub: "MESH TOPOLOGY", center: [-64, 0, -26], at: [-64, 2, -26], dist: 52, min: 22, max: 90, yaw: 0.4, pitch: 0.18, range: 12, fall: 70 },
    { id: "bridge", name: "BRIDGE", sub: "ALL STATIONS", center: [0, -6, -14], dist: 158, min: 110, max: 220, yaw: 0, pitch: 0.42, range: 80, fall: 200 }
];

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;

    const canvas = new Canvas(W, H);
    canvas.position = "relative";
    canvas.left = 0;
    canvas.top = 0;
    root.add(canvas);
    const gl = GX.context(canvas);

    const cam = new Camera();
    const post = new Post(gl);
    const space = new Space(gl);
    space.buildDeck(STATIONS);
    const mapStart = Date.now();
    const earth = new Earth(gl, STATIONS[0].center, 10);
    console.log("[helios] " + (GX.gl2 ? "WebGL 2" : "WebGL 1") + (GX.samples ? ", " + GX.samples + " samples" : "") + (GX.instancing ? "" : ", no instances"));
    console.log("[helios] map: " + (GEO.real ? "Natural Earth" : "outlines by hand") + ", " + (Date.now() - mapStart) + " ms");
    const terrain = new Terrain(gl, STATIONS[1].at);
    const graph = new Graph(gl, STATIONS[2].at);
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

    let deck = null;
    const rig = new Rig(root, cam, post, STATIONS, { move: (x, y) => deck.onMove(x, y), click: (x, y) => deck.onClick(x, y) });
    rig.update(0);
    const room = { cam, post, earth, terrain, graph, view: rig, stations: STATIONS, flyTo: (id) => rig.flyTo(id), time: 0, fps: 0 };
    deck = new Deck(root, room);
    Helios.room = room;
    Helios.flyTo = room.flyTo;
    Helios.station = () => rig.station.id;

    // --station=terrain starts on a station
    const arg = (name) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
    if (arg("station")) setTimeout(() => rig.flyTo(arg("station")), 300);
    // --selftest: clicks through the room with simulated mouse events and prints what the bus says
    if (process.argv.indexOf("--selftest") != -1) {
        Helios.on("*", (e) => { if (e.type != "hover" && e.type != "link:open") console.log("[helios] event " + e.type + " " + JSON.stringify(e)); });
        const click = (x, y) => { window.simulateMouse("move", x, y); window.simulateMouse("down", x, y, 0); window.simulateMouse("up", x, y, 0); };
        const onObject = (kind) => {
            const o = deck.targets(rig.station.id).find((q) => q.kind == kind && cam.project(q.pos));
            const p = o && cam.project(o.pos);
            if (p) click(Math.round(p[0]), Math.round(p[1]));
            console.log("[helios] selftest click on " + kind + " " + (o ? o.name + " at " + Math.round(p[0]) + "," + Math.round(p[1]) : "none"));
        };
        const button = (i) => click(deck.bar.buttons[i].x + 40, deck.bar.buttons[i].y + 20);
        const sizes = () => [["scene", canvas.width, canvas.height], ["overlay", deck.overlay.canvas.width, deck.overlay.canvas.height],
            ["camera", cam.w, cam.h], ["post", Math.round(post.w / GX.ratio), Math.round(post.h / GX.ratio)]];
        const steps = [[1500, () => rig.exercise("helios", sizes)], [5500, () => onObject("satellite")], [7000, () => button(2)],
            [11000, () => onObject("cluster")], [13000, () => button(1)], [17000, () => onObject("unit")], [18500, () => button(3)],
            [22500, () => onObject("station")], [27000, () => console.log("[helios] selftest done on " + rig.station.id)]];
        for (const s of steps) setTimeout(s[1], s[0]);
    }

    let frames = 0, fpsStart = 0, last = 0, count = 0;
    const t0 = Date.now();

    function loop() {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000;
        const dt = last ? Math.min(0.1, t - last) : 1 / 60;
        last = t;
        frames++;
        if (t - fpsStart >= 1) {
            room.fps = Math.round(frames / (t - fpsStart));
            console.log("[helios] fps " + room.fps);
            frames = 0;
            fpsStart = t;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            resize();
        }
        rig.update(dt);
        room.time = frame.time = t;
        frame.dt = dt;

        // A station that is out of the picture isn't drawn, and its GPU passes (fog of war, forces) run 6 times slower
        const see = { earth: cam.sees(earth.center, 30), terrain: cam.sees(terrain.center, 34), graph: cam.sees(graph.center, 30) };
        const slow = ++count % 6 == 0;
        earth.update(t, dt);
        terrain.update(t, dt);
        if (see.terrain || slow) terrain.prepare(frame);
        graph.update(t, dt);
        if (see.graph || slow) graph.step(1 / 60);

        post.begin();
        space.draw(frame);
        if (see.earth) earth.drawOpaque(frame);
        if (see.terrain) terrain.drawOpaque(frame);

        // Everything that glows: added, tested against the depth of what is opaque, without writing its own
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        space.drawDeck(frame);
        if (see.earth) earth.drawGlow(frame);
        if (see.terrain) terrain.drawGlow(frame);
        if (see.graph) graph.drawGlow(frame);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        post.flash = Math.max(0, post.flash - dt * 1.6);
        post.end(cam, t);
        deck.update(t, dt);
    }
    Helios.emit("boot", {});
    requestAnimationFrame(loop);
});
