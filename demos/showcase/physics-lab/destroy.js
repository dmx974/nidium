/*
 * Destruction: a wall of bricks and a wrecking ball on a rope, in a rigid body engine (rigid.js: boxes and discs,
 * contacts by clipping, sequential impulses, friction). A brick hit hard enough breaks into four pieces (twice at most).
 * The impacts throw sparks and dust, shake the view, and fire "impact" and "break" events for the sound.
 * Drag anything with the mouse (the ball too).
 */
"use strict";

(() => {
    const BW = 62, BH = 28, COLS = 10, ROWS = 13, LEN = 430, BALL_R = 46, MAX_BODIES = 560;
    const SHADES = ["#b4543a", "#a34a33", "#c4623f", "#8f3f2d", "#b85a3c", "#9c4531"];
    const st = { w: 0, h: 0, fracture: true, shake: 0, t: 0, hold: null, ball: null, ground: 0, px: 0, py: 0, seed: 3, did: {}, grabbing: false, demoPtr: null, broke: 0 };
    let world = null, parts = [], skyline = [], stars = [], trail = [];
    const rnd = () => { st.seed = (st.seed * 16807) % 2147483647; return st.seed / 2147483647; };

    function build(w, h) {
        st.w = w; st.h = h; st.t = 0; st.did = {}; st.hold = null; st.shake = 0; st.broke = 0; st.seed = 3;
        world = new PWorld();
        world.gravity = 2000; world.iterations = 12;
        world.onContact = onContact;
        st.ground = h - 60;
        world.add(new PBody(w / 2, h - 30, w * 3, 60, 0, true));
        world.add(new PBody(-30, h / 2, 60, h * 3, 0, true));
        world.add(new PBody(w + 30, h / 2, 60, h * 3, 0, true));
        const xw = w * 0.5;
        for (let r = 0; r < ROWS; r++) {
            const odd = r % 2, n = odd ? COLS - 1 : COLS;
            for (let c = 0; c < n; c++) {
                const b = world.add(new PBody(xw + (odd ? BW : BW / 2) + c * BW, st.ground - BH / 2 - r * BH, BW - 1, BH - 1, 0));
                b.friction = 0.7; b.restitution = 0.05; b.gen = 0; b.shade = Math.floor(rnd() * SHADES.length); b.cool = 0;
            }
        }
        st.px = xw - 150; st.py = st.ground - 170 - LEN;
        const ball = PBody.circle(0, 0, BALL_R, 7);
        ball.friction = 0.35; ball.restitution = 0.25; ball.isBall = true; ball.cool = 0;
        world.add(ball);
        st.ball = ball;
        pose(ball, 65);
        world.ropes.push({ body: ball, px: st.px, py: st.py, pvx: 0, pvy: 0, len: LEN });
        parts = []; trail = [];
        // The skyline and the stars, from the seed
        skyline = []; stars = [];
        for (let x = 0; x < w; x += 40 + rnd() * 40) skyline.push({ x, w: 40 + rnd() * 60, h: 60 + rnd() * 180 });
        for (let i = 0; i < 80; i++) stars.push({ x: rnd() * w, y: rnd() * h * 0.5, r: 0.5 + rnd() * 1.2 });
    }
    // The ball on its rope at |deg| degrees from the vertical (negative: left)
    function pose(ball, deg) {
        const a = deg * Math.PI / 180;
        ball.x = st.px - Math.sin(a) * LEN; ball.y = st.py + Math.cos(a) * LEN;
        ball.vx = ball.vy = ball.av = 0; ball.update();
    }
    // Pull the ball back, then let it go (frames of 1/120 s)
    function swing(deg) {
        const b = st.ball, a = deg * Math.PI / 180;
        st.hold = { from: [b.x, b.y], to: [st.px - Math.sin(a) * LEN, st.py + Math.cos(a) * LEN], t: 0, dur: 1.1 };
    }

    function burst(x, y, speed, ball) {
        const n = Math.min(26, 4 + speed / 90);
        for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2, v = 150 + Math.random() * speed * 0.6;
            if (parts.length < 400) parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: 0, max: 0.35 + Math.random() * 0.5, k: 0 });
        }
        for (let i = 0; i < Math.min(8, 1 + speed / 300); i++) {
            if (parts.length < 400) parts.push({ x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 90, life: 0, max: 0.9 + Math.random() * 0.8, k: 1, r: 8 + Math.random() * 14 });
        }
        if (ball) st.shake = Math.min(1, st.shake + speed / 4000);
    }

    function onContact(a, b, p, speed) {
        if (a.cool > 0 || b.cool > 0) return;
        a.cool = b.cool = 0.1;
        const ballHit = a.isBall || b.isBall, ground = !a.invMass || !b.invMass;
        Lab.emit("impact", { x: p.x, y: p.y, speed, kind: ballHit ? "ball" : ground ? "ground" : "brick" });
        if (speed > 320) burst(p.x, p.y, speed, ballHit);
        // A hard hit breaks a brick: the ball, or a piece coming fast
        const victim = !a.invMass || a.isBall ? b : !b.invMass || b.isBall ? a : (speed > 1200 ? (Math.random() < 0.5 ? a : b) : null);
        // A hard hit of the ball shatters what is around the contact
        if (ballHit && speed > 600 && st.fracture) {
            for (const o of world.bodies) {
                if (!o.invMass || o.isBall || o.gen === undefined || o.gen >= 2) continue;
                if (Math.hypot(o.x - p.x, o.y - p.y) < 62 + speed * 0.04) { todo.push(o); const ball = a.isBall ? a : b; o.vx += ball.vx * 0.25; o.vy += ball.vy * 0.25; }
            }
        }
        if (victim && victim.invMass && !victim.isBall && victim.gen !== undefined && victim.gen < 2 && st.fracture && (ballHit ? speed > 380 : speed > 1200)) todo.push(victim);
    }
    let todo = [];

    function breakBrick(b, hit) {
        if (world.bodies.length > MAX_BODIES || world.bodies.indexOf(b) < 0) return;
        world.remove(b);
        b.gen = b.gen || 0;
        const hw = b.w / 4, hh = b.h / 4;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const lx = sx * hw, ly = sy * hh;
            const nb = new PBody(b.x + lx * b.c - ly * b.s, b.y + lx * b.s + ly * b.c, b.w / 2 - 0.5, b.h / 2 - 0.5, b.angle);
            nb.friction = 0.7; nb.restitution = 0.1; nb.gen = b.gen + 1; nb.shade = b.shade; nb.cool = 0.15;
            const a = Math.atan2(ly, lx) + b.angle;
            nb.vx = b.vx + Math.cos(a) * (60 + Math.random() * 160); nb.vy = b.vy + Math.sin(a) * (60 + Math.random() * 160) - 60;
            nb.av = b.av + (Math.random() - 0.5) * 8;
            world.add(nb);
        }
        st.broke++;
        Lab.emit("break", { x: b.x, y: b.y, speed: hit });
    }

    function step(dt) {
        st.t += dt;
        const ball = st.ball;
        if (st.hold) {
            const h = st.hold;
            h.t += dt;
            const p = Math.min(1, h.t / h.dur), e = p * p * (3 - 2 * p);
            ball.x = h.from[0] + (h.to[0] - h.from[0]) * e; ball.y = h.from[1] + (h.to[1] - h.from[1]) * e;
            ball.vx = ball.vy = ball.av = 0; ball.update();
            if (p >= 1 && h.t > h.dur + 0.25) st.hold = null;
        }
        for (const b of world.bodies) if (b.cool > 0) b.cool -= dt;
        todo = [];
        const holding = !!st.hold && st.hold.t < st.hold.dur + 0.25;
        if (holding) { ball.invMass0 = ball.invMass; }
        world.step(dt);
        if (st.hold) { const h = st.hold; if (h.t < h.dur + 0.25) { const p = Math.min(1, h.t / h.dur), e = p * p * (3 - 2 * p); ball.x = h.from[0] + (h.to[0] - h.from[0]) * e; ball.y = h.from[1] + (h.to[1] - h.from[1]) * e; ball.vx = ball.vy = 0; ball.update(); } }
        // The pieces to break (once each)
        const seen = new Set();
        for (const b of todo) if (!seen.has(b)) { seen.add(b); breakBrick(b, Math.hypot(b.vx, b.vy)); }
        // The particles
        for (let i = parts.length - 1; i >= 0; i--) {
            const p = parts[i];
            p.life += dt;
            if (p.life > p.max) { parts.splice(i, 1); continue; }
            if (p.k == 0) { p.vy += 1500 * dt; p.vx *= 0.995; } else { p.vx *= 0.99; p.vy *= 0.99; }
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.k == 0 && p.y > st.ground) { p.y = st.ground; p.vy *= -0.3; p.vx *= 0.6; }
        }
        st.shake *= 0.92;
        const sp = Math.hypot(ball.vx, ball.vy);
        if (Math.floor(st.t * 120) % 2 == 0) { trail.push([ball.x, ball.y, sp]); if (trail.length > 9) trail.shift(); }
    }

    function draw(ctx, w, h) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "#0a0f24"); g.addColorStop(0.55, "#2a1b46"); g.addColorStop(0.85, "#8a3b52"); g.addColorStop(1, "#d9784a");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
        for (const s of stars) ctx.fillRect(s.x, s.y, s.r, s.r);
        // The moon
        const mg = ctx.createRadialGradient(w * 0.82, h * 0.18, 4, w * 0.82, h * 0.18, 90);
        mg.addColorStop(0, "rgba(255, 244, 214, 1)"); mg.addColorStop(0.25, "rgba(255, 233, 190, 0.9)"); mg.addColorStop(1, "rgba(255, 220, 170, 0)");
        ctx.fillStyle = mg;
        ctx.beginPath(); ctx.arc(w * 0.82, h * 0.18, 90, 0, Math.PI * 2); ctx.fill();
        // The skyline
        ctx.fillStyle = "#1c1030";
        for (const b of skyline) ctx.fillRect(b.x, st.ground - b.h, b.w, b.h + 2);
        ctx.fillStyle = "rgba(255, 214, 130, 0.55)";
        for (const b of skyline) for (let y = st.ground - b.h + 10; y < st.ground - 20; y += 22) for (let x = b.x + 6; x < b.x + b.w - 8; x += 14) if (((x * 7 + y * 13) | 0) % 5 == 0) ctx.fillRect(x, y, 4, 7);
        // The ground
        const gg = ctx.createLinearGradient(0, st.ground, 0, h);
        gg.addColorStop(0, "#3a2a3e"); gg.addColorStop(1, "#150f1c");
        ctx.fillStyle = gg;
        ctx.fillRect(0, st.ground, w, h - st.ground);
        ctx.fillStyle = "rgba(255, 190, 140, 0.5)";
        ctx.fillRect(0, st.ground, w, 2);

        ctx.save();
        if (st.shake > 0.01) ctx.translate((Math.random() - 0.5) * st.shake * 22, (Math.random() - 0.5) * st.shake * 22);

        // The crane
        ctx.fillStyle = "#2a2f3d";
        const tx = st.px - 120;
        ctx.fillRect(tx - 14, st.py - 40, 28, st.ground - st.py + 40);
        ctx.fillRect(tx - 30, st.py - 52, st.px - tx + 90, 14);
        ctx.strokeStyle = "#4b5368"; ctx.lineWidth = 2;
        ctx.beginPath(); for (let y = st.py - 20; y < st.ground - 20; y += 40) { ctx.moveTo(tx - 14, y); ctx.lineTo(tx + 14, y + 40); ctx.moveTo(tx + 14, y); ctx.lineTo(tx - 14, y + 40); } ctx.stroke();
        ctx.fillStyle = "#ffcf5c"; ctx.fillRect(st.px - 10, st.py - 40, 20, 12, 3);

        // Bricks: one path per shade, then the edges
        const bodies = world.bodies;
        for (let s = 0; s < SHADES.length; s++) {
            ctx.fillStyle = SHADES[s];
            ctx.beginPath();
            for (const b of bodies) {
                if (b.shade !== s) continue;
                const v = b.v;
                ctx.moveTo(v[0][0], v[0][1]); ctx.lineTo(v[1][0], v[1][1]); ctx.lineTo(v[2][0], v[2][1]); ctx.lineTo(v[3][0], v[3][1]); ctx.closePath();
            }
            ctx.fill();
        }
        ctx.strokeStyle = "rgba(255, 210, 170, 0.45)"; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const b of bodies) { if (b.shade === undefined) continue; ctx.moveTo(b.v[0][0], b.v[0][1]); ctx.lineTo(b.v[1][0], b.v[1][1]); }
        ctx.stroke();
        ctx.strokeStyle = "rgba(30, 8, 4, 0.6)"; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const b of bodies) { if (b.shade === undefined) continue; ctx.moveTo(b.v[1][0], b.v[1][1]); ctx.lineTo(b.v[2][0], b.v[2][1]); ctx.lineTo(b.v[3][0], b.v[3][1]); ctx.lineTo(b.v[0][0], b.v[0][1]); }
        ctx.stroke();

        // The rope: links
        const ball = st.ball;
        const dx = ball.x - st.px, dy = ball.y - st.py, d = Math.hypot(dx, dy), n = Math.max(2, Math.floor(d / 14));
        ctx.strokeStyle = "#9aa4b8"; ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const t0 = i / n, t1 = (i + 0.7) / n;
            ctx.moveTo(st.px + dx * t0, st.py + dy * t0); ctx.lineTo(st.px + dx * t1, st.py + dy * t1);
        }
        ctx.stroke();

        // The ball: a trail when it's fast, then a steel sphere
        for (let i = 0; i < trail.length - 1; i++) {
            const k = Math.min(1, trail[i][2] / 1100);
            if (k < 0.3) continue;
            ctx.fillStyle = "rgba(255, 170, 90, " + (0.04 + 0.16 * k * (i + 1) / trail.length).toFixed(3) + ")";
            ctx.beginPath(); ctx.arc(trail[i][0], trail[i][1], BALL_R * (0.7 + 0.3 * i / trail.length), 0, Math.PI * 2); ctx.fill();
        }
        const bg = ctx.createRadialGradient(ball.x - 16, ball.y - 18, 4, ball.x, ball.y, BALL_R);
        bg.addColorStop(0, "#f2f5fb"); bg.addColorStop(0.35, "#9aa6ba"); bg.addColorStop(0.8, "#3a4254"); bg.addColorStop(1, "#171b26");
        ctx.fillStyle = bg;
        ctx.beginPath(); ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(ball.x, ball.y, BALL_R - 0.5, 0, Math.PI * 2); ctx.stroke();
        // A mark that turns with it, so that the spin is visible
        ctx.strokeStyle = "rgba(20, 26, 40, 0.5)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(ball.x - Math.cos(ball.angle) * BALL_R * 0.7, ball.y - Math.sin(ball.angle) * BALL_R * 0.7); ctx.lineTo(ball.x + Math.cos(ball.angle) * BALL_R * 0.7, ball.y + Math.sin(ball.angle) * BALL_R * 0.7); ctx.stroke();

        // Dust, then sparks (added to what's behind: they glow)
        for (const p of parts) {
            if (p.k != 1) continue;
            const k = p.life / p.max;
            ctx.fillStyle = "rgba(215, 190, 170, " + (0.35 * (1 - k)).toFixed(3) + ")";
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + k * 1.6), 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalCompositeOperation = "lighter";
        ctx.lineWidth = 2.5;
        for (const p of parts) {
            if (p.k != 0) continue;
            const k = 1 - p.life / p.max;
            ctx.strokeStyle = "rgba(255, " + Math.round(120 + 110 * k) + ", " + Math.round(40 + 60 * k) + ", " + k.toFixed(2) + ")";
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke();
        }
        ctx.globalCompositeOperation = "source-over";
        ctx.restore();
        if (st.grabbing && world.grab) {
            const gb = world.grab, r = gb.body;
            ctx.strokeStyle = "rgba(255, 255, 255, 0.7)"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(gb.tx, gb.ty); ctx.lineTo(r.x + gb.lx * r.c - gb.ly * r.s, r.y + gb.lx * r.s + gb.ly * r.c); ctx.stroke();
        }
        if (Lab.auto && st.demoPtr) { /* the demo has no cursor: the crane is the actor */ }
    }

    function auto(t) {
        const T = t % 36;
        if (T < 0.02 && st.did.cycle) { build(st.w, st.h); st.did = {}; }
        if (T > 1) st.did.cycle = true;
        const once = (k, when, fn) => { if (T >= when && !st.did[k]) { st.did[k] = true; fn(); } };
        once("s1", 0.3, () => swing(70));
        once("s2", 12, () => swing(78));
        once("s3", 24, () => swing(86));
    }

    Lab.register({
        id: "destroy", name: "Destruction",
        init: build, step, draw, auto,
        state: st,
        audio() { const b = st.ball; return { motion: Math.min(1, Math.hypot(b.vx, b.vy) / 1500), rolling: 0 }; },
        count: () => world ? world.bodies.length - 3 : 0,
        info: () => st.broke + " bricks broken",
        down(x, y) {
            const b = world.bodyAt(x, y);
            if (!b) return;
            st.hold = null;
            const [lx, ly] = b.toLocal(x, y);
            world.grab = { body: b, lx: lx - b.w / 2, ly: ly - b.h / 2, tx: x, ty: y };
            st.grabbing = true;
        },
        move(x, y) { if (world.grab) { world.grab.tx = x; world.grab.ty = y; } },
        up() { world.grab = null; st.grabbing = false; },
        controls(add) {
            const f = UI.create("switch", { checked: st.fracture }, "Fracture");
            f.on("input", (e) => { st.fracture = e.checked; });
            const sw = UI.create("button", { variant: "secondary", size: "sm" }, "Swing");
            sw.on("press", () => swing(75));
            const reset = UI.create("button", { variant: "secondary", size: "sm" }, "Reset");
            reset.on("press", () => { build(st.w, st.h); });
            [f, sw, reset].forEach(add);
        }
    });
})();
