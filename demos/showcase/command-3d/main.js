/*
 * Helios Command: the room. One WebGL canvas the size of the window for the 3D scene (three stations far apart
 * in the same space), a camera that orbits a station and flies to another one, and the 2D layers above.
 */
"use strict";

const STATIONS = [
    { id: "earth", name: "ORBITAL", sub: "EARTH // SAT-NET", center: [0, 0, 0], dist: 36, min: 17, max: 70, yaw: -0.62, pitch: 0.2, range: 7, fall: 55 },
    { id: "terrain", name: "TACTICAL", sub: "SECTOR KILO-7", center: [84, -4, -30], dist: 64, min: 24, max: 95, yaw: -0.5, pitch: 0.6, range: 9, fall: 60 },
    { id: "graph", name: "NETWORK", sub: "MESH TOPOLOGY", center: [-84, 2, -30], dist: 52, min: 22, max: 90, yaw: 0.4, pitch: 0.18, range: 12, fall: 70 },
    { id: "bridge", name: "BRIDGE", sub: "ALL STATIONS", center: [0, -2, -22], dist: 185, min: 120, max: 240, yaw: 0, pitch: 0.34, range: 90, fall: 200 }
];

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;

    const canvas = new Canvas(W, H);
    canvas.position = "relative";
    canvas.left = 0;
    canvas.top = 0;
    root.add(canvas);
    const gl = canvas.getContext("webgl");

    const cam = new Camera();
    const post = new Post(gl);
    const space = new Space(gl);
    const earth = new Earth(gl, STATIONS[0].center, 10);
    const terrain = new Terrain(gl, STATIONS[1].center);
    const frame = { cam, time: 0, dt: 0, res: [W, H] };

    function resize() {
        canvas.width = W;
        canvas.height = H;
        gl.viewport(0, 0, W, H);
        const vp = gl.getParameter(gl.VIEWPORT);
        frame.res = [vp[2] || W, vp[3] || H];
        post.resize(frame.res[0], frame.res[1]);
        cam.w = W;
        cam.h = H;
        cam.aspect = W / H;
    }
    resize();

    /* The camera: an orbit around the station (yaw, pitch, distance), eased, or a flight between two of them */
    const view = { station: STATIONS[0], yaw: STATIONS[0].yaw, pitch: STATIONS[0].pitch, dist: STATIONS[0].dist, flight: null, idle: 0 };
    const goal = { yaw: view.yaw, pitch: view.pitch, dist: view.dist };
    const orbitEye = (s, yaw, pitch, dist) => [s.center[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
        s.center[1] + Math.sin(pitch) * dist, s.center[2] + Math.cos(yaw) * Math.cos(pitch) * dist];

    function flyTo(id) {
        const to = STATIONS.find((s) => s.id == id);
        if (!to || to == view.station || view.flight) return false;
        const from = view.station;
        const far = V3.dist(from.center, to.center);
        view.flight = { from, to, t: 0, duration: 2.6, eye0: cam.eye.slice(), target0: cam.target.slice(), lift: far * 0.16 };
        Helios.emit("station:depart", { from: from.id, to: to.id, duration: view.flight.duration });
        return true;
    }
    Helios.flyTo = flyTo;
    Helios.station = () => view.station.id;

    let drag = null;
    root.addEventListener("mousedown", (e) => { drag = { x: e.x, y: e.y, moved: 0 }; });
    root.addEventListener("mousemove", (e) => {
        if (!drag || view.flight) return;
        const dx = e.x - drag.x, dy = e.y - drag.y;
        drag.x = e.x;
        drag.y = e.y;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        goal.yaw -= dx * 0.006;
        goal.pitch = clamp(goal.pitch + dy * 0.005, -0.2, 1.35);
        view.idle = 0;
    });
    root.addEventListener("mouseup", () => { drag = null; });
    window.addEventListener("wheel", (e) => {
        if (view.flight) return;
        const s = view.station;
        goal.dist = clamp(goal.dist * Math.exp(-(e.yrel || 0) * 0.08), s.min, s.max);
        view.idle = 0;
        Helios.emit("zoom", { station: s.id, distance: goal.dist });
    });
    window.addEventListener("keydown", (e) => {
        const k = e.keyCode;
        if (k >= 49 && k <= 52) flyTo(STATIONS[k - 49].id);
    });

    let frames = 0, fpsStart = 0, last = 0, fps = 0;
    const t0 = Date.now();
    // --station=terrain starts on a station
    const arg = (name) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
    if (arg("station")) setTimeout(() => flyTo(arg("station")), 300);

    function loop() {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000;
        const dt = last ? Math.min(0.1, t - last) : 1 / 60;
        last = t;
        frames++;
        if (t - fpsStart >= 1) {
            fps = Math.round(frames / (t - fpsStart));
            console.log("[helios] fps " + fps);
            frames = 0;
            fpsStart = t;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            resize();
        }

        // Camera
        const fl = view.flight;
        if (fl) {
            fl.t = Math.min(1, fl.t + dt / fl.duration);
            const k = easeInOut(fl.t), to = fl.to;
            const eye1 = orbitEye(to, to.yaw, to.pitch, to.dist);
            const bump = Math.sin(k * Math.PI);
            cam.eye = V3.lerp(fl.eye0, eye1, k);
            cam.eye[1] += bump * fl.lift;
            // The target leaves first and arrives first: the camera turns towards where it goes
            const kt = easeInOut(clamp(fl.t * 1.35, 0, 1));
            cam.target = V3.lerp(fl.target0, to.center, kt);
            cam.fov = (42 + bump * 16) * Math.PI / 180;
            post.warp = bump * Math.min(1, Math.abs(Math.sin(fl.t * Math.PI)) * 1.6);
            if (fl.t >= 1) {
                view.flight = null;
                view.station = to;
                view.yaw = goal.yaw = to.yaw;
                view.pitch = goal.pitch = to.pitch;
                view.dist = goal.dist = to.dist;
                post.warp = 0;
                Helios.emit("station:arrive", { id: to.id });
            }
        } else {
            view.idle += dt;
            if (!drag && view.idle > 2) goal.yaw += dt * 0.035;
            const k = 1 - Math.exp(-dt * 7);
            view.yaw += (goal.yaw - view.yaw) * k;
            view.pitch += (goal.pitch - view.pitch) * k;
            view.dist += (goal.dist - view.dist) * k;
            cam.eye = orbitEye(view.station, view.yaw, view.pitch, view.dist);
            cam.target = view.station.center.slice();
            cam.fov = 42 * Math.PI / 180;
        }
        cam.update();
        const focusStation = fl ? fl.to : view.station;
        const fk = 1 - Math.exp(-dt * 5);
        post.focus += (V3.dist(cam.eye, cam.target) - post.focus) * fk;
        post.range += (focusStation.range - post.range) * fk;
        post.fall += (focusStation.fall - post.fall) * fk;

        frame.time = t;
        frame.dt = dt;
        earth.update(t, dt);
        terrain.update(t, dt);
        terrain.prepare(frame);

        post.begin();
        space.draw(frame);
        earth.drawOpaque(frame);
        terrain.drawOpaque(frame);

        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        earth.drawGlow(frame);
        terrain.drawGlow(frame);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        post.end(cam, t);
    }
    Helios.emit("boot", {});
    requestAnimationFrame(loop);
});
