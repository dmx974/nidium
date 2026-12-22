/*
 * Gravity UI 3D: 15 000 components of the UI kit as rigid bodies in a tray.
 * The window, the camera (left drag orbits, right drag pans, the wheel zooms towards the mouse), the mouse on
 * the bodies (a click is a click on the component, a hold grabs the body), the panel.
 *
 * Gravity3D.on(type, fn) tells what happens (see the README).
 */
"use strict";

const Gravity3D = {
    listeners: {},
    on(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    emit(type, e) {
        e = Object.assign({ type, time: this.sim ? this.sim.time : 0 }, e);
        for (const fn of (this.listeners[type] || []).concat(this.listeners["*"] || [])) fn(e);
    }
};

window.addEventListener("ready", () => {
    UI.install();
    const G = UI.GL3D, root = document.canvas;
    const arg = (name, def) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : def; };
    const has = (name) => process.argv.indexOf("--" + name) != -1;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    let W = window.innerWidth, H = window.innerHeight;
    const canvas = new Canvas(W, H);
    Object.assign(canvas, { position: "relative", left: 0, top: 0 });
    root.add(canvas);
    // Under the panel of the layout
    canvas.sendToBack();
    const gl = canvas.getContext("webgl2", { antialias: true, pixelRatio: window.devicePixelRatio || 1 });
    const fpsText = document.getElementById("fps"), gpuText = document.getElementById("gpu"), panel = document.getElementById("panel");
    // The mouse on the panel belongs to the panel
    const onPanel = (c) => { for (let n = 0; c && n < 12; n++, c = c.getParent()) if (c === panel) return true; return false; };
    if (!gl) { console.log("[gravity] WebGL 2 is needed"); fpsText.content = "WebGL 2 is needed (index-2d.nml is the 2D version)"; return; }

    const sim = new GravitySim(gl), faces = new GravityFaces(gl), scene = new GravityScene(gl, sim, faces), timer = GPU.timer(gl);
    Object.assign(Gravity3D, { gl, sim, scene, faces, timer });
    if (GPU.failed) { console.log("[gravity] the GPU solver could not be set up"); fpsText.content = "The GPU solver could not be set up"; return; }
    console.log("[gravity] " + faces.variants.length + " faces painted by the kit in " + faces.buildMs + " ms");
    if (has("events")) Gravity3D.on("*", (e) => console.log("[gravity] event " + JSON.stringify(e).slice(0, 200)));

    /* ------------------------------------------------------------------------------------------- Bodies */
    const rand = (() => { let s = 12345; return () => ((s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 0) / 4294967296; })();
    const qmul = (a, b) => [a[3] * b[0] + b[3] * a[0] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + b[3] * a[1] + a[2] * b[0] - a[0] * b[2],
        a[3] * b[2] + b[3] * a[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
    const qrot = (q, v) => {
        const cx = q[1] * v[2] - q[2] * v[1] + q[3] * v[0], cy = q[2] * v[0] - q[0] * v[2] + q[3] * v[1], cz = q[0] * v[1] - q[1] * v[0] + q[3] * v[2];
        return [v[0] + 2 * (q[1] * cz - q[2] * cy), v[1] + 2 * (q[2] * cx - q[0] * cz), v[2] + 2 * (q[0] * cy - q[1] * cx)];
    };
    // What the CPU knows of a body: its face (which says its kind), and the value of a slider that was moved
    const face = new Int16Array(SIM.CAPACITY), value = new Float32Array(SIM.CAPACITY).fill(-1);
    const MIX = ["button", "button", "button", "switch", "switch", "slider", "checkbox", "badge", "badge"];
    const pick = (list) => list[Math.floor(rand() * list.length)];
    let rainEnd = 0;
    /*
     * New bodies, as a rain: layers of a lattice at the top of the tray, a wave of 3 layers every 0.3 second
     * (a wave falls further than its height before the next one appears). A card takes two places.
     */
    function rain(count) {
        const list = [], cell = 1.8, per = Math.floor(2 * (SIM.HALF - 0.4) / cell), x0 = -per * cell / 2 + cell / 2, t0 = Math.max(sim.time, rainEnd);
        let place = 0;
        count = Math.min(count, SIM.CAPACITY - sim.count);
        for (let i = 0; i < count; i++) {
            let col = place % per;
            const card = rand() < 0.04;
            if (card && col == per - 1) { place++; col = 0; }
            const layer = Math.floor(place / (per * per)), row = Math.floor(place / per) % per, wave = Math.floor(layer / 3);
            const v = pick(faces.byKind[card ? "card" : pick(MIX)]);
            const yaw = card ? (rand() - 0.5) * 0.3 : rand() * Math.PI * 2, tilt = (rand() - 0.5) * 0.5, ax = rand() * Math.PI * 2;
            // Flat, turned around the vertical, then tilted a little around an axis of the floor
            const q1 = [Math.sin(-Math.PI / 4), 0, 0, Math.cos(-Math.PI / 4)], q2 = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
            const q3 = [Math.cos(ax) * Math.sin(tilt / 2), 0, Math.sin(ax) * Math.sin(tilt / 2), Math.cos(tilt / 2)];
            list.push({ w: v.w / 100, h: v.h / 100, face: v.index, at: t0 + wave * 0.3,
                pos: [x0 + (col + (card ? 0.5 : 0)) * cell + (rand() - 0.5) * 0.05, SIM.TOP - 1.2 - (layer % 3) * 0.62, x0 + row * cell + (rand() - 0.5) * 0.05],
                quat: qmul(q3, qmul(q2, q1)), vel: [0, -7, 0], ang: [(rand() - 0.5) * 2, (rand() - 0.5) * 2, (rand() - 0.5) * 2] });
            place += card ? 2 : 1;
            rainEnd = t0 + (wave + 1) * 0.3;
        }
        const first = sim.add(list);
        if (first < 0) return 0;
        const added = sim.count - first;
        scene.begin();
        for (let i = 0; i < added; i++) {
            face[first + i] = list[i].face;
            value[first + i] = -1;
            scene.setFace(first + i, faces.variants[list[i].face].tile, false);
        }
        scene.end();
        Gravity3D.emit("rain", { count: added, bodies: sim.count, duration: rainEnd - t0 });
        touched();
        return added;
    }

    /* ------------------------------------------------------------------------------------------- Camera */
    const G0 = 14;      // the weight
    const cam = { yaw: 0.6, pitch: 0.56, dist: 46, target: [0, 1, 1.5], fov: 40 * Math.PI / 180, eye: [0, 0, 0], viewProj: null, inv: null,
        goal: { yaw: 0.6, pitch: 0.56, dist: 46, target: [0, 1, 1.5] } };
    const tilt = { x: 0, z: 0, gx: 0, gz: 0 };
    const SUN = (() => { const l = Math.hypot(0.42, 0.80, 0.36); return [0.42 / l, 0.80 / l, 0.36 / l]; })();
    let sunSim = SUN;
    // The tray is tilted, not the world: the solver stays in the frame of the tray, where it is the weight, the sun
    // and the camera that turn
    function tiltMatrix() {
        const cx = Math.cos(tilt.x), sx = Math.sin(tilt.x), cz = Math.cos(tilt.z), sz = Math.sin(tilt.z), m = new Float32Array(16);
        // Rz * Rx, columns
        m[0] = cz; m[1] = sz; m[2] = 0;
        m[4] = -sz * cx; m[5] = cz * cx; m[6] = sx;
        m[8] = sz * sx; m[9] = -cz * sx; m[10] = cx;
        m[15] = 1;
        return m;
    }
    // A direction of the world, in the frame of the tray (the transpose of the tilt)
    const toTray = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
    function updateCamera(dt) {
        const k = 1 - Math.exp(-dt * 14), g = cam.goal;
        cam.yaw += (g.yaw - cam.yaw) * k;
        cam.pitch += (g.pitch - cam.pitch) * k;
        cam.dist += (g.dist - cam.dist) * k;
        for (let i = 0; i < 3; i++) cam.target[i] += (g.target[i] - cam.target[i]) * k;
        const kt = 1 - Math.exp(-dt * 6), moved = Math.abs(tilt.gx - tilt.x) + Math.abs(tilt.gz - tilt.z) > 1e-4;
        tilt.x += (tilt.gx - tilt.x) * kt;
        tilt.z += (tilt.gz - tilt.z) * kt;
        const cp = Math.cos(cam.pitch), d = cam.dist, m = tiltMatrix();
        const eye = [cam.target[0] + Math.sin(cam.yaw) * cp * d, cam.target[1] + Math.sin(cam.pitch) * d, cam.target[2] + Math.cos(cam.yaw) * cp * d];
        cam.view = G.lookAt(eye, cam.target);
        cam.viewProj = G.mul(G.mul(G.perspective(cam.fov, W / H, 0.5, 400), cam.view), m);
        cam.inv = G.invert(cam.viewProj);
        cam.eye = toTray(m, eye);
        cam.forward = toTray(m, [cam.target[0] - eye[0], cam.target[1] - eye[1], cam.target[2] - eye[2]]);
        sunSim = toTray(m, SUN);
        const down = toTray(m, [0, -1, 0]), g0 = gravityOn ? G0 : 0;
        sim.gravity = [down[0] * g0, down[1] * g0, down[2] * g0];
        if (moved) sim.wake();
        return moved || Math.abs(g.yaw - cam.yaw) + Math.abs(g.pitch - cam.pitch) + Math.abs(g.dist - cam.dist) / cam.dist > 1e-4 ||
            Math.hypot(g.target[0] - cam.target[0], g.target[1] - cam.target[1], g.target[2] - cam.target[2]) > 1e-3;
    }
    const rayAt = (x, y) => G.ray(cam.inv, x, y, W, H);

    /* ------------------------------------------------------------------------------------------- Picking */
    // The body under a point of the window: its state is read back (the CPU waits for the GPU: on a press, not at
    // each frame), then the ray is tried against each box. { body, t, local, point, front }
    function pickBody(x, y, fresh) {
        const ray = rayAt(x, y), P = sim.cpu.pos, Q = sim.cpu.quat, ht = SCENE_T / 2;
        if (fresh !== false) sim.read();
        let best = null;
        for (let i = 0; i < sim.count; i++) {
            const o = i * 4;
            if (P[o + 3] < 0.5) continue;
            const s = sim.spec[i], dx = ray.o[0] - P[o], dy = ray.o[1] - P[o + 1], dz = ray.o[2] - P[o + 2];
            // A sphere around the box first: most bodies are far from the ray
            const along = -(dx * ray.d[0] + dy * ray.d[1] + dz * ray.d[2]), r2 = (s.w * s.w + s.h * s.h) / 4 + ht * ht;
            if (dx * dx + dy * dy + dz * dz - along * along > r2 || (best && along - 1.4 > best.t)) continue;
            // The ray in the frame of the box
            const qi = [-Q[o], -Q[o + 1], -Q[o + 2], Q[o + 3]], lo = qrot(qi, [dx, dy, dz]), ld = qrot(qi, ray.d), half = [s.w / 2, s.h / 2, ht];
            let t0 = 0, t1 = Infinity;
            for (let a = 0; a < 3 && t0 <= t1; a++) {
                if (Math.abs(ld[a]) < 1e-9) { if (Math.abs(lo[a]) > half[a]) t0 = Infinity; continue; }
                let ta = (-half[a] - lo[a]) / ld[a], tb = (half[a] - lo[a]) / ld[a];
                if (ta > tb) [ta, tb] = [tb, ta];
                t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
            }
            if (t0 > t1 || (best && t0 >= best.t)) continue;
            const local = [lo[0] + ld[0] * t0, lo[1] + ld[1] * t0, lo[2] + ld[2] * t0];
            // On one of its two faces: the back shows the component as seen from behind
            const side = local[2] > ht - 1e-3 ? 1 : local[2] < -ht + 1e-3 ? -1 : 0;
            local[0] *= side || 1;
            best = { body: i, t: t0, local, front: side != 0, point: [ray.o[0] + ray.d[0] * t0, ray.o[1] + ray.d[1] * t0, ray.o[2] + ray.d[2] * t0] };
        }
        return best;
    }
    // Where a point of a body (in its frame) is on its component, in pixels of the component, or null out of it
    function onComponent(i, local) {
        const v = faces.variants[face[i]];
        if (v.kind == "card" || v.kind == "badge") return null;
        const x = (local[0] + v.w / 200) * 100 - FACE.PAD, y = (v.h / 200 - local[1]) * 100 - FACE.PAD;
        return x >= -4 && x <= v.cw + 4 && y >= -4 && y <= v.ch + 4 ? [x, y] : null;
    }
    // The same for the body as it is now (it moves while the mouse is down): one texel read back
    function onBodyNow(i, x, y) {
        const s = sim.readBody(i), ray = rayAt(x, y), qi = [-s[4], -s[5], -s[6], s[7]];
        const lo = qrot(qi, [ray.o[0] - s[0], ray.o[1] - s[1], ray.o[2] - s[2]]), ld = qrot(qi, ray.d);
        if (Math.abs(ld[2]) < 1e-6) return null;
        // The face that is turned to the camera
        const side = lo[2] > 0 ? 1 : -1, t = (side * SCENE_T / 2 - lo[2]) / ld[2];
        return [(lo[0] + ld[0] * t) * side, lo[1] + ld[1] * t, side * SCENE_T / 2];
    }

    /* ------------------------------------------------------------------------------------------- Components */
    // The body gets a component of its own, drawn in the live texture while it animates
    function liven(i) {
        const l = faces.touch(i, face[i], value[i] >= 0 ? value[i] : undefined);
        if (l.gone) { settle(l.gone); l.gone = null; }
        l.moving = true;
        scene.setFace(i, l.tile, true);
        return l;
    }
    // Back to a face of the big texture: the one of its state (a slider: the nearest value there is)
    function settle(l) {
        const st = l.variant.state, c = l.comp, kind = l.variant.kind;
        let index = l.variant.index;
        if (kind == "switch" || kind == "checkbox") index = faces.find(kind, { label: st.label, checked: c.checked });
        else if (kind == "slider") index = faces.find(kind, { value: Math.round(c.value / 5) * 5 });
        face[l.body] = index;
        scene.setFace(l.body, faces.variants[index].tile, false);
        faces.release(l);
    }
    function press(hit, at, x, y) {
        const i = hit.body, l = liven(i), c = l.comp, kind = l.variant.kind;
        c._setState("pressed", true);
        if (kind == "slider") { c.onPointerDown({ layerX: at[0] }); value[i] = c.value; }
        scene.selected = i;
        Gravity3D.emit("press", { kind, body: i });
        return { body: i, live: l, kind, x, y, startX: at[0] };
    }
    // The press was not one (the mouse went away, or stayed): nothing is clicked
    function cancel(p) {
        p.live.comp._setState("pressed", false);
        p.live.moving = true;
        scene.selected = -1;
    }
    function release(p, x, y) {
        const c = p.live.comp, i = p.body;
        c._setState("pressed", false);
        p.live.moving = true;
        scene.selected = -1;
        if (p.kind == "slider") {
            c.onPointerUp(0);
            value[i] = c.value;
            Gravity3D.emit("slide", { body: i, value: c.value, done: true });
        } else {
            const was = c.checked;
            c.onPress({});
            c.emit("press", {});
            if (p.kind == "button") {
                // A pressed button jumps, and spins
                sim.once.kick = [(rand() - 0.5) * 3, 9, (rand() - 0.5) * 3, i];
                Gravity3D.emit("jump", { body: i, label: p.live.variant.state.label });
            } else Gravity3D.emit("toggle", { kind: p.kind, body: i, checked: c.checked, was });
        }
    }

    /* ------------------------------------------------------------------------------------------- Mouse */
    let drag = null, gravityOn = true, lastInput = Date.now();
    const touched = () => { lastInput = Date.now(); wakeLoop(); };
    // Where the mouse is in the scene, at the depth of a point: on the plane through it that faces the camera
    function atDepth(x, y, p) {
        const ray = rayAt(x, y), f = cam.forward;
        const k = ((p[0] - ray.o[0]) * f[0] + (p[1] - ray.o[1]) * f[1] + (p[2] - ray.o[2]) * f[2]) / (ray.d[0] * f[0] + ray.d[1] * f[1] + ray.d[2] * f[2]);
        return [ray.o[0] + ray.d[0] * k, ray.o[1] + ray.d[1] * k, ray.o[2] + ray.d[2] * k];
    }
    // What the wheel zooms to and the right drag holds: a body, or the floor
    function anchor(x, y) {
        const hit = pickBody(x, y);
        if (hit) return hit.point;
        const ray = rayAt(x, y);
        if (ray.d[1] < -1e-3) { const k = -ray.o[1] / ray.d[1]; return [ray.o[0] + ray.d[0] * k, 0, ray.o[2] + ray.d[2] * k]; }
        return atDepth(x, y, [cam.eye[0] + cam.forward[0], cam.eye[1] + cam.forward[1], cam.eye[2] + cam.forward[2]]);
    }
    function grab(d, hit, x, y) {
        const p = hit.point.slice();
        d.mode = "grab";
        d.body = hit.body;
        d.depth = p;
        sim.grab = { body: hit.body, target: [p[0], p[1] + 0.4, p[2]] };
        // What rested on it has nothing under it anymore
        sim.wake();
        scene.selected = hit.body;
        Gravity3D.emit("grab", { body: hit.body, kind: faces.variants[face[hit.body]].kind });
    }
    root.addEventListener("mousedown", (e) => {
        if (drag || onPanel(e.target)) return;
        touched();
        const g = cam.goal;
        if (e.which == 3) {
            drag = { mode: "pan", x: e.x, y: e.y };
            return;
        }
        const hit = pickBody(e.x, e.y), at = hit && hit.front ? onComponent(hit.body, hit.local) : null;
        drag = { mode: "orbit", x: e.x, y: e.y, moved: 0, hit };
        if (hit && e.shiftKey) { grab(drag, hit, e.x, e.y); return; }
        if (at) { drag.mode = "press"; drag.press = press(hit, at, e.x, e.y); }
        if (hit && !(at && drag.press.kind == "slider")) {
            // Held without moving: the body is grabbed (a component is then not clicked)
            const d = drag;
            d.timer = setTimeout(() => {
                if (drag !== d || d.moved >= 5 || (d.mode != "orbit" && d.mode != "press")) return;
                if (d.mode == "press") cancel(d.press);
                grab(d, d.hit, d.x, d.y);
            }, 280);
        }
    });
    root.addEventListener("mousemove", (e) => {
        const d = drag;
        if (!d) return;
        touched();
        const dx = e.x - d.x, dy = e.y - d.y, g = cam.goal;
        d.x = e.x; d.y = e.y;
        d.moved = (d.moved || 0) + Math.abs(dx) + Math.abs(dy);
        // A drag that starts on a component (but a slider) is a drag of the camera: 15 000 of them cover the scene
        if (d.mode == "press" && d.press.kind != "slider" && d.moved >= 6) { cancel(d.press); d.mode = "orbit"; }
        if (d.mode == "orbit" && d.moved >= 5) {
            g.yaw -= dx * 0.006;
            g.pitch = clamp(g.pitch + dy * 0.005, 0.06, 1.52);
        } else if (d.mode == "pan") {
            // The scene follows the mouse: a pixel is that much of the world at the distance of the target
            const k = 2 * Math.tan(cam.fov / 2) * cam.dist / H, v = cam.view;
            for (let i = 0; i < 3; i++) g.target[i] = clamp(g.target[i] - (v[i * 4] * dx - v[i * 4 + 1] * dy) * k, i == 1 ? -2 : -40, i == 1 ? 25 : 40);
        } else if (d.mode == "grab") {
            const p = atDepth(e.x, e.y, d.depth);
            sim.grab.target = [clamp(p[0], -SIM.HALF + 0.5, SIM.HALF - 0.5), clamp(p[1] + 0.4, 0.3, SIM.TOP - 1), clamp(p[2], -SIM.HALF + 0.5, SIM.HALF - 0.5)];
        } else if (d.mode == "press") {
            const p = d.press;
            if (p.kind == "slider") {
                const local = onBodyNow(p.body, e.x, e.y);
                if (local) {
                    const v = p.live.variant, cx = (local[0] + v.w / 200) * 100 - FACE.PAD, was = p.live.comp.value;
                    p.live.comp.onPointerMove(cx - p.startX);
                    value[p.body] = p.live.comp.value;
                    p.live.moving = true;
                    if (was != p.live.comp.value) Gravity3D.emit("slide", { body: p.body, value: p.live.comp.value, done: false });
                }
            }
        }
    });
    root.addEventListener("mouseup", (e) => {
        const d = drag;
        if (!d) return;
        drag = null;
        touched();
        clearTimeout(d.timer);
        if (d.mode == "press") release(d.press, e.x, e.y);
        else if (d.mode == "grab") {
            sim.grab = null;
            sim.wake();
            scene.selected = -1;
            Gravity3D.emit("throw", { body: d.body });
        }
    });
    // At rest no frame runs: a new size is an input like another
    root.on("resize", touched);
    window.addEventListener("wheel", (e) => {
        const b = UI.bounds(panel);
        if (e.x >= b.left && e.x < b.left + b.width && e.y >= b.top && e.y < b.top + b.height) return;
        touched();
        // 64 pixels for a notch: 15 % closer or further, and what is under the mouse stays under it
        const g = cam.goal, k = Math.exp(clamp(e.yrel || 0, -256, 256) * 0.0025), dist = clamp(g.dist * k, 1.5, 120), s = dist / g.dist, a = anchor(e.x, e.y);
        // The anchor is in the frame of the tray, the target in the world: the same without a tilt, close with one
        for (let i = 0; i < 3; i++) g.target[i] = a[i] + (g.target[i] - a[i]) * s;
        g.dist = dist;
        Gravity3D.emit("zoom", { distance: dist });
    });

    /* ------------------------------------------------------------------------------------------- Panel */
    const gravitySwitch = document.getElementById("gravity"), themeSwitch = document.getElementById("theme");
    gravitySwitch.on("input", (e) => {
        gravityOn = e.checked;
        // Weightless: a slow drag, and a push for each in its own direction
        sim.damp = gravityOn ? 0 : 0.25;
        if (!gravityOn) sim.once.stir = 1.6;
        sim.wake();
        Gravity3D.emit("gravity", { on: gravityOn });
        touched();
    });
    document.getElementById("add").on("press", () => {
        const n = rain(500);
        if (!n) fpsText.content = "The tray is full: " + sim.count + " bodies";
    });
    function blast() {
        // From the floor, under what the camera looks at
        const c = [clamp(cam.target[0], -SIM.HALF, SIM.HALF), 0.2, clamp(cam.target[2], -SIM.HALF, SIM.HALF)];
        sim.once.blast = [c[0], c[1], c[2], 26];
        Gravity3D.emit("blast", { x: c[0], z: c[2] });
        touched();
    }
    document.getElementById("blast").on("press", blast);
    document.getElementById("reset").on("press", () => {
        // Everything again, from the top
        const n = sim.count;
        sim.clear();
        rainEnd = 0;
        for (const l of faces.live.slice()) faces.release(l);
        rain(n);
        Gravity3D.emit("reset", { bodies: n });
    });
    themeSwitch.on("input", (e) => {
        UI.setTheme(e.checked ? "light" : "dark");
        faces.build();
        scene.theme();
        Gravity3D.emit("theme", { name: UI.theme.name });
        touched();
    });
    for (const [id, axis] of [["tiltx", "gx"], ["tiltz", "gz"]]) {
        document.getElementById(id).on("input", (e) => {
            tilt[axis] = (e.value - 50) / 50 * 0.42;
            Gravity3D.emit("tilt", { x: tilt.gx, z: tilt.gz });
            touched();
        });
    }
    function resetView() {
        Object.assign(cam.goal, { yaw: 0.6, pitch: 0.56, dist: 46, target: [0, 1, 1.5] });
        touched();
    }
    window.addEventListener("keydown", (e) => {
        if (e.keyCode == 66) blast();
        else if (e.keyCode == 71) { gravitySwitch.toggle(); }
        else if (e.keyCode == 82) resetView();
    });

    /* ------------------------------------------------------------------------------------------- Frames */
    const fixedSteps = parseInt(arg("steps", "0"));
    let last = Date.now(), frames = 0, t0 = last, steps = 0, running = false, fps = 0, longest = 0;
    // How many bodies are awake: their velocities are read back (once a second, when nothing else happens)
    function awake() {
        sim.read();
        const P = sim.cpu.pos, V = sim.cpu.vel;
        let n = 0;
        for (let i = 0; i < sim.count; i++) if (P[i * 4 + 3] < 0.5 || V[i * 4 + 3] < SIM.SLEEP) n++;
        return n;
    }
    function frame() {
        const now = Date.now(), dt = Math.min(0.05, (now - last) / 1000);
        if (frames) longest = Math.max(longest, now - last);
        last = now;
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth; H = window.innerHeight;
            canvas.width = W; canvas.height = H;
            touched();
        }
        timer.poll();
        const moving = updateCamera(dt);
        timer.time("physics", () => { if (fixedSteps) { sim.run(fixedSteps); steps += fixedSteps; } else steps += sim.advance(dt); });
        for (const l of faces.update()) settle(l);
        timer.time("draw", () => scene.draw(cam, sunSim, W, H));
        frames++;
        if (now - t0 >= 1000) {
            fps = Math.round(frames * 1000 / (now - t0));
            const ms = timer.flush();
            const line = fps + " fps   " + sim.count + " bodies", gpu = "GPU: physics " + (ms.physics || 0).toFixed(2) + " ms (" + (steps / frames).toFixed(1) + " steps), drawing " + (ms.draw || 0).toFixed(2) + " ms";
            console.log("[gravity] " + line + "   " + gpu);
            fpsText.content = line;
            gpuText.content = gpu;
            Gravity3D.emit("second", { fps, physics: ms.physics || 0, draw: ms.draw || 0, steps: steps / frames, longest });
            longest = 0;
            Gravity3D.fps = fps;
            frames = 0; steps = 0; t0 = now;
            if (has("stats")) stats();
            // Nothing happened for 3 seconds: once every body sleeps, the frames stop until something does
            if (now - lastInput > 3000 && sim.time > rainEnd + 1 && !moving && !drag && !faces.live.some((l) => l.moving) && !has("always")) {
                const n = awake();
                // The last few, wedged and trembling: they sleep too
                if (n > 0 && n <= sim.count / 500) sim.once.sleep = true;
                if (n == 0) {
                    running = false;
                    fpsText.content = "at rest   " + sim.count + " bodies";
                    gpuText.content = "Every body sleeps: nothing is computed or drawn.";
                    console.log("[gravity] at rest");
                    Gravity3D.emit("rest", { bodies: sim.count });
                    return;
                }
            }
        }
        requestAnimationFrame(frame);
    }
    function wakeLoop() {
        if (running) return;
        running = true;
        if (sim.time > 0) Gravity3D.emit("wake", {});
        last = Date.now(); t0 = last; frames = 0; steps = 0;
        sim.owed = 0;
        requestAnimationFrame(frame);
    }
    function stats() {
        // How the pile is: read back (the CPU waits for the GPU)
        sim.read();
        const P = sim.cpu.pos, V = sim.cpu.vel, A = sim.cpu.ang;
        let n = 0, sp = 0, top = 0, fast = 0, bad = 0, asleep = 0, spin = 0, ySum = 0, slow = 0, moving = 0, turning = 0;
        const awakeList = [];
        for (let i = 0; i < sim.count; i++) {
            if (P[i * 4 + 3] < 0.5) continue;
            const v = Math.hypot(V[i * 4], V[i * 4 + 1], V[i * 4 + 2]), y = P[i * 4 + 1];
            if (!(v >= 0) || !(y >= -1)) { bad++; continue; }
            n++; sp += v; spin += Math.hypot(A[i * 4], A[i * 4 + 1], A[i * 4 + 2]); ySum += y;
            if (v > 0.5) fast++;
            if (y > top) top = y;
            if (V[i * 4 + 3] >= SIM.SLEEP) asleep++;
            else {
                const w = Math.hypot(A[i * 4], A[i * 4 + 1], A[i * 4 + 2]);
                if (v * v < 0.02 && w * w < 0.3) slow++;
                else if (v * v >= 0.02) moving++; else turning++;
                if (awakeList.length < 6) awakeList.push(i + " y " + y.toFixed(2) + " v " + v.toFixed(3) + " w " + w.toFixed(3) + " n " + V[i * 4 + 3] + " " + faces.variants[face[i]].kind);
            }
        }
        Gravity3D.last = { n, asleep, slow, fast, bad, top, mean: ySum / n, speed: sp / n };
        if (!has("stats")) return Gravity3D.last;
        console.log("[gravity] stats t=" + sim.time.toFixed(1) + ": " + n + " in the tray, " + asleep + " asleep (awake: " + slow + " slow, " + moving + " moving, " + turning + " turning; " + awakeList.join(" | ") + "), mean speed " + (sp / n).toFixed(3) + ", mean spin " + (spin / n).toFixed(3) + ", " + fast +
            " faster than 0.5, mean height " + (ySum / n).toFixed(2) + ", top " + top.toFixed(2) + ", " + bad + " invalid");
    }
    Object.assign(Gravity3D, { cam, tilt, rain, blast, pickBody, onComponent, anchor, resetView, face, value, awake, stats, wakeLoop, touched, canvas, qrot,
        size: () => [W, H], state: () => ({ running, rainEnd, gravityOn, drag: drag ? drag.mode : null }) });

    // --view=yaw,pitch,distance[,x,y,z] and --light: for pictures
    const view = arg("view", "").split(",").map(Number);
    if (view.length >= 3) {
        Object.assign(cam.goal, { yaw: view[0], pitch: view[1], dist: view[2] }, view.length >= 6 ? { target: view.slice(3, 6) } : {});
        Object.assign(cam, { yaw: view[0], pitch: view[1], dist: view[2], target: cam.goal.target.slice() });
    }
    if (has("light")) themeSwitch.toggle();
    rain(parseInt(arg("bodies", "15000")));
    console.log("[gravity] " + sim.count + " bodies, " + sim.particles + " spheres");
    Gravity3D.emit("boot", { bodies: sim.count });
    wakeLoop();
});
