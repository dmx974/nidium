/*
 * Gravity UI 3D: --selftest. Everything a user does, done with simulated mouse events (the window stays in the
 * background), and what the scene says about it afterwards.
 */
"use strict";

window.addEventListener("ready", () => {
    const pose = process.argv.indexOf("--pose") != -1;
    if ((process.argv.indexOf("--selftest") == -1 && !pose) || !Gravity3D.sim || GPU.failed) return;
    const G = UI.GL3D, T = Gravity3D, sim = T.sim, faces = T.faces, cam = T.cam;
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const mouse = (...a) => window.simulateMouse(...a);
    let failed = 0;
    const say = (what, ok, text) => { if (!ok) failed++; console.log("[gravity] selftest " + what + (ok ? " ok: " : " FAILED: ") + text); };
    const seen = {}, last = {}, fps = [];
    T.on("*", (e) => { seen[e.type] = (seen[e.type] || 0) + 1; last[e.type] = e; });
    T.on("second", (e) => fps.push(e));
    const span = (from) => { const l = fps.slice(from); return l.length ? Math.min(...l.map((e) => e.fps)) : 0; };
    const kindOf = (b) => faces.variants[T.face[b]].kind;
    // A point of a body (in pixels of its component) on the screen
    function onScreen(b, cx, cy) {
        const v = faces.variants[T.face[b]], P = sim.cpu.pos, Q = sim.cpu.quat, o = b * 4, [W, H] = T.size();
        const l = T.qrot([Q[o], Q[o + 1], Q[o + 2], Q[o + 3]], [(cx + FACE.PAD) / 100 - v.w / 200, v.h / 200 - (cy + FACE.PAD) / 100, SCENE_T / 2]);
        return G.project(cam.viewProj, [P[o] + l[0], P[o + 1] + l[1], P[o + 2] + l[2]], W, H);
    }
    /*
     * A body of a kind whose component can be clicked: its face is turned to the camera, and the points asked
     * (in pixels of the component) are not hidden by another body. Returns { body, points: [[x, y]...] }.
     */
    function find(kind, points, accept) {
        const P = sim.cpu.pos, Q = sim.cpu.quat, [W, H] = T.size();
        sim.read();
        const list = [];
        for (let b = 0; b < sim.count; b++) {
            if (kind && kindOf(b) != kind || (accept && !accept(b))) continue;
            const o = b * 4, n = T.qrot([Q[o], Q[o + 1], Q[o + 2], Q[o + 3]], [0, 0, 1]);
            const d = [cam.eye[0] - P[o], cam.eye[1] - P[o + 1], cam.eye[2] - P[o + 2]], l = Math.hypot(d[0], d[1], d[2]);
            if ((n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) / l > 0.75) list.push([l, b]);
        }
        list.sort((a, b) => a[0] - b[0]);
        for (const [, b] of list.slice(0, 400)) {
            const v = faces.variants[T.face[b]], out = [];
            for (const [cx, cy] of points || [[v.cw / 2 || v.w / 2, v.ch / 2 || v.h / 2]]) {
                const p = onScreen(b, cx, cy);
                if (!p || p[0] < 420 || p[0] > W - 60 || p[1] < 80 || p[1] > H - 60) break;
                const hit = T.pickBody(Math.round(p[0]), Math.round(p[1]), false);
                if (!hit || hit.body != b || !hit.front) break;
                out.push([Math.round(p[0]), Math.round(p[1])]);
            }
            if (out.length == (points ? points.length : 1)) return { body: b, points: out };
        }
        return null;
    }
    const click = async (x, y) => { mouse("move", x, y); mouse("down", x, y, 1); await wait(90); mouse("up", x, y, 1); };

    // --pose, for pictures: once the pile rests, the camera goes to a slider, which is dragged to 80 and held
    if (pose) {
        (async () => {
            while (sim.time < T.state().rainEnd + 4.5 && T.state().running) await wait(250);
            let f = find("slider", [[30, 11], [116, 11]]);
            if (!f) return console.log("[gravity] pose: no slider found");
            const o = f.body * 4, P = sim.cpu.pos;
            Object.assign(cam.goal, { target: [P[o], P[o + 1], P[o + 2]], dist: 7, pitch: 0.95 });
            T.touched();
            await wait(1200);
            f = find("slider", [[30, 11], [116, 11]]);
            if (!f) return console.log("[gravity] pose: no slider found near the camera");
            const [p0, p1] = f.points;
            mouse("move", p0[0], p0[1]); mouse("down", p0[0], p0[1], 1);
            await wait(100);
            for (let k = 1; k <= 8; k++) { mouse("move", Math.round(p0[0] + (p1[0] - p0[0]) * k / 8), Math.round(p0[1] + (p1[1] - p0[1]) * k / 8)); await wait(30); }
            await wait(300);
            console.log("[gravity] pose: slider " + f.body + " held at " + T.value[f.body] + ", mouse at " + p1[0] + ", " + p1[1]);
        })();
        return;
    }
    (async () => {
        // The fall: the frame rate while every body moves
        while (sim.time < T.state().rainEnd + 0.5) await wait(250);
        let s = T.stats();
        const fall = span(1), cost = Math.max(...fps.slice(1).map((e) => e.physics));
        say("fall", sim.count == 15000 && s.bad == 0 && fall >= 150, sim.count + " bodies, " + sim.particles + " spheres, " + fall + " fps at least while they fall, GPU physics " + cost.toFixed(2) +
            " ms a frame at most, " + s.bad + " invalid");
        await wait(4000);
        s = T.stats();
        say("pile", s.bad == 0 && s.asleep > sim.count * 0.9, s.asleep + " of " + s.n + " asleep 4.5 s after the last wave, top at " + s.top.toFixed(2) + ", mean speed " + s.speed.toFixed(4));

        // Left drag: 100 pixels right and 50 down are 0.6 and 0.25 radians, wherever it starts (on a component too)
        let yaw = cam.goal.yaw, pitch = cam.goal.pitch;
        mouse("move", 900, 500); mouse("down", 900, 500, 1);
        for (let k = 1; k <= 10; k++) mouse("move", 900 + k * 10, 500 + k * 5);
        await wait(200);
        mouse("up", 1000, 550, 1);
        await wait(500);
        say("orbit", Math.abs(cam.goal.yaw - (yaw - 0.6)) < 0.001 && Math.abs(cam.goal.pitch - (pitch + 0.25)) < 0.001 && Math.abs(cam.yaw - cam.goal.yaw) < 0.01 && !seen.toggle && !seen.jump,
            "yaw " + (cam.goal.yaw - yaw).toFixed(3) + ", pitch " + (cam.goal.pitch - pitch).toFixed(3) + " rad, nothing clicked");

        // Right drag: the scene follows the mouse
        const [W, H] = T.size();
        let a = T.anchor(900, 500);
        mouse("move", 900, 500); mouse("down", 900, 500, 3);
        for (let k = 1; k <= 10; k++) mouse("move", 900 + k * 8, 500 + k * 4);
        await wait(200);
        mouse("up", 980, 540, 3);
        await wait(600);
        let p = G.project(cam.viewProj, a, W, H);
        say("pan", !!p && Math.hypot(p[0] - 980, p[1] - 540) < 12, "what was under the mouse at 900, 500 is at " + (p ? p[0].toFixed(0) + ", " + p[1].toFixed(0) : "nowhere") + " after a drag to 980, 540");

        // The wheel: closer, towards what is under the mouse
        a = T.anchor(1150, 330);
        const dist = cam.goal.dist;
        mouse("wheel", 1150, 330, 0, -128);
        await wait(900);
        p = G.project(cam.viewProj, a, W, H);
        say("zoom", cam.goal.dist < dist * 0.75 && !!p && Math.hypot(p[0] - 1150, p[1] - 330) < 4, "distance " + dist.toFixed(1) + " -> " + cam.dist.toFixed(1) + ", the point under the mouse is at " +
            (p ? p[0].toFixed(1) + ", " + p[1].toFixed(1) : "nowhere") + " (1150, 330)");
        T.resetView();
        Object.assign(cam.goal, { dist: 30, pitch: 0.9 });
        await wait(900);

        // A switch and a checkbox: a click toggles them, and their face is the one of their new state
        for (const kind of ["switch", "checkbox"]) {
            const f = find(kind);
            if (!f) { say(kind, false, "none found facing the camera"); continue; }
            const was = faces.variants[T.face[f.body]].state.checked, n = seen.toggle || 0;
            await click(f.points[0][0], f.points[0][1]);
            await wait(150);
            const live = faces.live.some((l) => l.body == f.body);
            await wait(600);
            const st = faces.variants[T.face[f.body]].state, e = last.toggle || {};
            say(kind, (seen.toggle || 0) == n + 1 && e.body == f.body && e.checked == !was && st.checked == !was && live && !faces.live.some((l) => l.body == f.body),
                "body " + f.body + " \"" + st.label + "\" " + (was ? "on" : "off") + " -> " + (st.checked ? "on" : "off") + ", animated in the live texture: " + live);
        }

        // A button: it jumps
        let f = find("button");
        if (f) {
            const y0 = sim.readBody(f.body)[1];
            await click(f.points[0][0], f.points[0][1]);
            await wait(260);
            const y1 = sim.readBody(f.body)[1];
            say("button", seen.jump == 1 && last.jump.body == f.body && y1 > y0 + 0.3, "body " + f.body + " \"" + last.jump.label + "\" jumped from " + y0.toFixed(2) + " to " + y1.toFixed(2));
        } else say("button", false, "none found facing the camera");
        await wait(1200);

        // A slider: its thumb follows the mouse along the track, wherever the body points
        f = find("slider", [[30, 11], [120, 11]]);
        if (f) {
            const [p0, p1] = f.points;
            mouse("move", p0[0], p0[1]); mouse("down", p0[0], p0[1], 1);
            await wait(120);
            const v0 = T.value[f.body];
            for (let k = 1; k <= 8; k++) { mouse("move", Math.round(p0[0] + (p1[0] - p0[0]) * k / 8), Math.round(p0[1] + (p1[1] - p0[1]) * k / 8)); await wait(30); }
            await wait(120);
            const v1 = T.value[f.body];
            mouse("up", p1[0], p1[1], 1);
            await wait(500);
            const st = faces.variants[T.face[f.body]].state;
            say("slider", v0 == 15 && v1 == 85 && st.value == 85 && last.slide.done && !faces.live.some((l) => l.body == f.body),
                "body " + f.body + ": " + v0 + " where it was pressed, " + v1 + " after the drag, its face is the one of " + st.value);
        } else say("slider", false, "none found with a free track");

        // Held: the body is grabbed and follows the mouse, then it's thrown
        f = find(null, null, (b) => kindOf(b) != "slider");
        if (f) {
            const [x, y] = f.points[0], y0 = sim.readBody(f.body)[1], clicks = (seen.toggle || 0) + (seen.jump || 0);
            mouse("move", x, y); mouse("down", x, y, 1);
            await wait(450);
            const held = T.state().drag;
            for (let k = 1; k <= 10; k++) { mouse("move", x, y - k * 22); await wait(30); }
            await wait(350);
            const y1 = sim.readBody(f.body)[1];
            mouse("up", x, y - 220, 1);
            await wait(100);
            say("grab", held == "grab" && seen.grab == 1 && last.grab.body == f.body && y1 > y0 + 1.5 && seen.throw == 1 && (seen.toggle || 0) + (seen.jump || 0) == clicks,
                "body " + f.body + " (" + kindOf(f.body) + ") held after 450 ms: " + held + ", lifted from " + y0.toFixed(2) + " to " + y1.toFixed(2) + ", thrown, not clicked");
        } else say("grab", false, "no body found");
        T.resetView();
        await wait(1500);

        // Blast
        let s0 = T.stats(), from = fps.length;
        T.blast();
        await wait(700);
        s = T.stats();
        say("blast", s.top > s0.top + 3 && s.fast > 1000 && s.bad == 0, "top from " + s0.top.toFixed(1) + " to " + s.top.toFixed(1) + ", " + s.fast + " bodies faster than 0.5, " + s.asleep + " asleep");
        await wait(2500);

        // No weight, then weight again
        const gravity = document.getElementById("gravity");
        s0 = T.stats();
        gravity.toggle();
        await wait(2500);
        s = T.stats();
        const g0 = sim.gravity.slice();
        gravity.toggle();
        await wait(200);
        say("zero g", Math.hypot(g0[0], g0[1], g0[2]) == 0 && s.mean > s0.mean + 0.5 && s.asleep < sim.count / 20 && s.bad == 0 && sim.gravity[1] < -10,
            "mean height from " + s0.mean.toFixed(2) + " to " + s.mean.toFixed(2) + " in 2.5 s, " + s.asleep + " asleep; weight back: " + sim.gravity[1].toFixed(1));
        await wait(2800);

        // The tray tilts: the weight turns in the frame of the tray, and the pile slides
        const tiltx = document.getElementById("tiltx");
        sim.read();
        const zMean = () => { let z = 0; for (let i = 0; i < sim.count; i++) z += sim.cpu.pos[i * 4 + 2]; return z / sim.count; };
        const z0 = zMean();
        tiltx.set_("value", 100, true);
        await wait(2500);
        sim.read();
        const z1 = zMean(), gz = sim.gravity[2];
        tiltx.set_("value", 50, true);
        say("tilt", Math.abs(T.tilt.x - 0.42) < 0.01 && Math.abs(gz) > 4 && Math.abs(z1 - z0) > 0.3, "tilt " + T.tilt.x.toFixed(2) + " rad, weight along the tray " + gz.toFixed(2) +
            ", the pile moved by " + (z1 - z0).toFixed(2));
        await wait(2500);

        // Add 500
        document.getElementById("add").emit("press", {});
        await wait(300);
        say("add", sim.count == 15500 && last.rain.count == 500, sim.count + " bodies, " + sim.particles + " spheres");

        // The worst case: a blast in the full pile and 500 more at once, everything drawn. Nothing is read back
        // meanwhile (a readback waits for the GPU)
        await wait(2500);
        const w0 = fps.length;
        T.blast();
        document.getElementById("add").emit("press", {});
        await wait(4300);
        const worst = fps.slice(w0, w0 + 4), low = Math.min(...worst.map((e) => e.fps));
        say("blast and add", sim.count == 16000 && worst.length >= 3 && low >= 150, sim.count + " bodies, per second: " + worst.map((e) => e.fps + " fps (physics " + e.physics.toFixed(2) + " ms, drawing " +
            e.draw.toFixed(2) + " ms, longest frame " + e.longest + " ms)").join(", "));

        // The other theme: every face is painted again by the kit
        const theme = document.getElementById("theme");
        theme.toggle();
        await wait(400);
        const name = UI.theme.name, ms = faces.buildMs;
        theme.toggle();
        say("theme", name == "light" && UI.theme.name == "dark", faces.variants.length + " faces painted again in " + ms + " ms for the light theme, and back");

        // The window
        const sized = (w, h) => window.innerWidth == w && T.canvas.width == w && T.canvas.height == h && T.size()[0] == w && T.size()[1] == h;
        window.setSize(1280, 720);
        await wait(700);
        const small = sized(1280, 720);
        window.setSize(1600, 900);
        await wait(700);
        say("resize", small && sized(1600, 900), "1280x720: " + small + ", back to 1600x900: " + sized(1600, 900));
        say("frame rate", span(1) >= 150, span(1) + " fps at least over the whole test (" + span(from) + " since the blast), " + fps.length + " seconds");

        // Left alone, the pile falls asleep and the frames stop; the mouse starts them again
        const t0 = Date.now();
        while (T.state().running && Date.now() - t0 < 30000) await wait(250);
        const rest = !T.state().running, took = (Date.now() - t0) / 1000;
        mouse("move", 900, 500); mouse("down", 900, 500, 3); mouse("move", 902, 500); mouse("up", 902, 500, 3);
        await wait(300);
        say("rest", rest && seen.rest >= 1 && T.state().running, rest ? "at rest after " + took.toFixed(1) + " s, running again after a click" : "still running after 30 s: " + T.awake() + " bodies awake");
        console.log("[gravity] selftest done: " + (failed ? failed + " FAILED" : "all ok") + ", " + T.sim.count + " bodies");
    })().catch((e) => console.log("[gravity] selftest FAILED: " + e + "\n" + e.stack));
});
