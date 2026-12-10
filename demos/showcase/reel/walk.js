/*
 * IV. Walk. The line stands up: two legs, two arms, and the point for a head. It walks through a day and
 * into a night, and the world draws itself as it comes near: trees, houses, lamps that light up when it
 * passes. Then it stops, and points at the sky.
 *
 * The walker is a function of the distance walked: the feet follow a cycle (on the ground half of the time,
 * swinging the other half), the knees and the elbows are found from both ends of each limb (two bones).
 */
"use strict";

(() => {
    const { seg, sat, smooth, key, E, rgba, mixc, caption, mark, lerp, hash, noise, win } = Reel.fn;
    const GROUND = 600, L1 = 46, L2 = 46, STEP = 62;

    /* The distance walked, and what it does to the camera */
    const dist = (t) => key(t, [1.6, 0], [2.6, 80, E.inQuad], [11.2, 1456, E.linear], [12.2, 1536, E.outQuad]);
    const speed = (t) => (dist(t + 0.01) - dist(t - 0.01)) / 0.02;
    const worldX = (t) => Reel.landing.x + dist(t);
    const screenX = (t) => key(t, [1.6, Reel.landing.x], [5.0, 600, E.inOutCubic], [10.8, 600], [13.2, 800, E.inOutCubic]);
    Reel.walkCam = (t) => worldX(t) - screenX(t);
    /* Night falls between 7 and 10.5 s */
    const nightAt = (t) => smooth(t, 6.8, 10.6);

    /* The knee between a hip and a foot, bent forward */
    const joint = (ax, ay, bx, by, l1, l2, dir) => {
        let dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
        const max = l1 + l2 - 0.01;
        if (d > max) { dx *= max / d; dy *= max / d; d = max; }
        const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
        return [ax + dx / d * a - dy / d * h * dir, ay + dy / d * a + dx / d * h * dir];
    };

    const walker = (c, x, t) => {
        const w = sat(speed(t) / 150), ph = dist(t) / (2 * STEP);
        const look = E.inOutCubic(seg(t, 12.4, 13.3));
        const hipY = GROUND - lerp(L1 + L2, 85, w) + 4 * Math.cos(ph * Math.PI * 4) * w;
        const lean = 0.12 * w - 0.10 * look + 0.02 * Math.sin(ph * Math.PI * 4);
        const sh = [x + 62 * Math.sin(lean), hipY - 62 * Math.cos(lean)];
        // The head follows the body a little late
        const late = dist(t - 0.06) / (2 * STEP);
        const hl = lean * 1.6 - 0.35 * look;
        const head = [sh[0] + 19 * Math.sin(hl), sh[1] - 19 * Math.cos(hl) + 2 * Math.cos(late * Math.PI * 4) * w];
        const foot = (p) => {
            p = p - Math.floor(p);
            if (p < 0.5) return [x + (STEP / 2 - p * 2 * STEP) * w, GROUND];
            const s = (p - 0.5) * 2, e = s * s * (3 - 2 * s);
            return [x + (-STEP / 2 + e * STEP) * w, GROUND - 17 * Math.sin(Math.PI * s) * w];
        };
        c.lineCap = "round"; c.lineJoin = "round";
        // The far side first, dimmer
        for (const side of [1, 0]) {
            const p = ph + side * 0.5, f = foot(p), kn = joint(x, hipY, f[0], f[1], L1, L2, -1);
            const swing = Math.sin((p + 0.25) * Math.PI * 2) * 0.62 * w;
            // The near arm rises to the sky at the end
            const up = side == 0 ? look : 0;
            const a1 = lerp(swing, -2.5, up), a2 = a1 - lerp(0.35 * w + 0.25 * Math.max(0, -swing), 0.25, up);
            const el = [sh[0] + 31 * Math.sin(a1), sh[1] + 31 * Math.cos(a1)];
            const hand = [el[0] + 30 * Math.sin(a2), el[1] + 30 * Math.cos(a2)];
            c.strokeStyle = side ? mixc(Reel.paper, Reel.ink, 0.45) : Reel.paper;
            c.lineWidth = side ? 4.5 : 5;
            c.beginPath();
            c.moveTo(x, hipY); c.lineTo(kn[0], kn[1]); c.lineTo(f[0], f[1]); c.lineTo(f[0] + 9 * w, f[1]);
            c.moveTo(sh[0], sh[1]); c.lineTo(el[0], el[1]); c.lineTo(hand[0], hand[1]);
            c.stroke();
            if (!side) continue;
            // The body between the two sides
            c.strokeStyle = Reel.paper; c.lineWidth = 5;
            c.beginPath(); c.moveTo(x, hipY); c.lineTo(sh[0], sh[1]); c.stroke();
        }
        c.fillStyle = Reel.red;
        c.beginPath(); c.arc(head[0], head[1], 9, 0, Math.PI * 2); c.fill();
        return head;
    };

    /* What stands along the way. Each thing draws itself when the walker gets within reach */
    const THINGS = [];
    for (let i = 0, x = 1130; x < 2900; i++) {
        const r = hash(i * 7.3 + 2), kind = i % 4 == 2 ? "lamp" : r < 0.38 ? "tree" : r < 0.72 ? "pine" : "house";
        THINGS.push({ x, kind, s: 0.8 + hash(i * 3.1) * 0.5, i });
        x += kind == "house" ? 250 : 150 + hash(i * 5.7) * 90;
    }
    const thing = (c, o, g, night, lit) => {
        const x = o.x, s = o.s, ink = rgba(Reel.paper, 0.78);
        c.strokeStyle = ink; c.lineWidth = 2; c.lineCap = "round"; c.lineJoin = "round";
        c.save();
        c.translate(x, GROUND);
        if (o.kind == "tree") {
            const h = 120 * s * E.outBack(g), r = 44 * s * E.outBack(sat(g * 1.6 - 0.6));
            c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -h); c.moveTo(0, -h * 0.55); c.lineTo(16 * s, -h * 0.75); c.stroke();
            if (r > 0) {
                c.fillStyle = Reel.ink;
                c.beginPath(); c.arc(0, -h - r * 0.55, r, 0, Math.PI * 2); c.fill(); c.stroke();
                c.beginPath(); c.arc(-r * 0.2, -h - r * 0.6, r * 0.45, 3.4, 4.9); c.stroke();
            }
        } else if (o.kind == "pine") {
            const h = 170 * s * E.outBack(g);
            c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -h); c.stroke();
            for (let i = 0; i < 4; i++) {
                const u = E.outBack(sat(g * 2 - 0.5 - i * 0.12)), y = -h * (0.3 + i * 0.19), wd = (44 - i * 9) * s * u;
                if (u <= 0) continue;
                c.fillStyle = Reel.ink;
                c.beginPath(); c.moveTo(-wd, y); c.lineTo(0, y - 46 * s * u); c.lineTo(wd, y); c.closePath(); c.fill(); c.stroke();
            }
        } else if (o.kind == "house") {
            const u = E.outBack(g), wd = 70 * s, h = 74 * s * u;
            c.fillStyle = Reel.ink;
            c.beginPath(); c.moveTo(-wd, 0); c.lineTo(-wd, -h); c.lineTo(0, -h - 52 * s * u); c.lineTo(wd, -h); c.lineTo(wd, 0); c.closePath();
            c.fill(); c.stroke();
            c.beginPath(); c.moveTo(-wd - 12, -h + 9); c.lineTo(0, -h - 52 * s * u); c.lineTo(wd + 12, -h + 9); c.stroke();
            if (g > 0.6) {
                c.fillStyle = rgba(Reel.gold, 0.95 * night * lit);
                c.fillRect(-wd * 0.5, -h * 0.72, wd * 0.42, h * 0.38);
                c.strokeRect(-wd * 0.5, -h * 0.72, wd * 0.42, h * 0.38);
                c.strokeRect(wd * 0.2, -h * 0.6, wd * 0.36, h * 0.6);
            }
        } else {
            const h = 190 * E.outBack(g), on = night * lit;
            c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -h + 24); c.quadraticCurveTo(0, -h, 26, -h); c.lineTo(40, -h); c.stroke();
            if (g > 0.8) {
                if (on > 0) {
                    const gr = c.createRadialGradient(40, -h + 10, 0, 40, -h + 10, 150);
                    gr.addColorStop(0, rgba(Reel.gold, 0.5 * on)); gr.addColorStop(1, rgba(Reel.gold, 0));
                    c.fillStyle = gr; c.fillRect(-110, -h - 140, 300, 300);
                    // The cone of light on the ground
                    c.fillStyle = rgba(Reel.gold, 0.07 * on);
                    c.beginPath(); c.moveTo(40, -h + 10); c.lineTo(130, 0); c.lineTo(-50, 0); c.closePath(); c.fill();
                }
                c.fillStyle = on > 0 ? mixc(Reel.ink, Reel.gold, on) : Reel.ink;
                c.beginPath(); c.arc(40, -h + 10, 9, 0, Math.PI * 2); c.fill(); c.stroke();
            }
        }
        c.restore();
    };

    /* The stars the night brings: the points the next chapter flies into */
    Reel.stars = [];
    for (let i = 0; i < 150; i++) Reel.stars.push([hash(i * 1.7 + 9) * 1600, 30 + Math.pow(hash(i * 2.9 + 4), 1.3) * 500, 0.6 + hash(i * 4.3) * 1.5, hash(i * 9.1) * 6.28]);
    Reel.drawStars = (c, t, a) => {
        for (const [x, y, r, p] of Reel.stars) {
            const tw = 0.6 + 0.4 * Math.sin(t * (1.2 + r) + p);
            c.fillStyle = rgba(Reel.paper, a * tw * (0.45 + r * 0.25));
            c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
        }
    };

    /* What happens when, for the score: the steps, what grows along the way and the lamps come from the
       functions that draw them */
    const CUES = [
        [0.3, "text", { dur: 0.7, intensity: 0.3, note: "Stand it up," }],
        [1.2, "rise", { dur: 2.6, intensity: 0.6, note: "day: the sky lights up, hills rise" }],
        [1.6, "start", { dur: 1.0, intensity: 0.5, x: 0.57, note: "the walker sets off; the camera lets it come to the left third" }],
        [2.7, "text", { dur: 0.7, intensity: 0.3, note: "and it walks." }],
        [5.8, "text", { dur: 0.8, intensity: 0.3, note: "Through a day," }],
        [6.0, "sunset", { dur: 4.2, intensity: 0.7, x: 0.75, note: "the sky turns red, strongest at 8.0; the sun is down at 9.4" }],
        [6.8, "night", { dur: 3.8, intensity: 0.6, note: "night falls, the stars come out one by one" }],
        [8.6, "text", { dur: 0.7, intensity: 0.3, note: "into a night." }],
        [11.2, "slow", { dur: 1.0, intensity: 0.4, note: "the walker slows down" }],
        [12.2, "stop", { intensity: 0.5, note: "it stops. Stillness" }],
        [12.2, "text", { dur: 0.5, intensity: 0.4, note: "Look up." }],
        [12.4, "gesture", { dur: 0.9, intensity: 0.6, note: "it leans back and raises an arm to the sky" }],
        [14.0, "camera", { dur: 2.3, intensity: 0.7, note: "the camera tilts up: the ground sinks out of the stage (first 2.3 s of the next chapter)" }]
    ];
    {
        // A step each time the distance walked passes a multiple of the length of a step
        let k = 1;
        for (let t = 1.6; t < 12.3; t += 0.001) {
            if (dist(t) >= k * STEP - STEP / 2) { CUES.push([+t.toFixed(3), "step", { intensity: +(0.25 + 0.25 * sat(speed(t) / 150)).toFixed(2), x: +(screenX(t) / 1600).toFixed(2), foot: k % 2 ? "near" : "far" }]); k++; }
        }
        for (const o of THINGS) {
            let grown = false, lit = false;
            for (let t = 0; t < 14; t += 0.01) {
                const d = o.x - worldX(t), sx = +((o.x - Reel.walkCam(t)) / 1600).toFixed(2);
                if (!grown && d < 620) { grown = true; if (t > 0.05) CUES.push([+t.toFixed(2), "grow", { dur: 1.9, intensity: 0.3, x: sx, note: "a " + o.kind + " draws itself ahead of the walker" }]); }
                if (!lit && d < 240 && nightAt(t) > 0.15 && (o.kind == "lamp" || o.kind == "house")) { lit = true; CUES.push([+t.toFixed(2), "light", { dur: 1.2, intensity: o.kind == "lamp" ? 0.6 : 0.35, x: sx, note: o.kind == "lamp" ? "a lamp lights up as the walker comes" : "a window lights up" }]); }
            }
        }
    }

    Reel.scene({
        num: "IV", name: "WALK", dur: 14, post: 2.4,
        mood: "A walk with a pulse: the steps are the rhythm (about 2.6 a second). Bright and open by day, golden and wistful at sunset (peak at 8), hushed and wide at night. It ends on stillness and a question: Look up",
        cues: CUES,
        draw(c, t) {
            // After its end the camera tilts up to the sky: the ground goes down, out of the stage
            if (t >= 14) c.translate(0, 820 * E.inOutCubic(seg(t, 14, 16.4)));
            const cam = Reel.walkCam(t), night = nightAt(t), wx = worldX(t);
            // The sky: a day that warms up, burns out and goes dark
            const day = win(t, 1.2, 10.8, 2.6, 3.4), sunset = win(t, 6.0, 10.2, 2.0, 2.0);
            if (day > 0) {
                const g = c.createLinearGradient(0, 0, 0, GROUND);
                g.addColorStop(0, rgba("#22335f", 0.0));
                g.addColorStop(0.55, mixc("#2c4479", "#5b3a66", sunset, 0.55 * day));
                g.addColorStop(1, mixc("#5f7fb5", "#e0674a", sunset, 0.8 * day));
                c.fillStyle = g; c.fillRect(-10, -10, 1620, GROUND + 10);
            }
            if (night > 0 && t < 14) Reel.drawStars(c, t, night);
            // The sun crosses the sky ahead of the walker and sets
            const su = seg(t, 2.6, 9.4), sa = seg(t, 2.6, 3.8);
            if (sa > 0 && su < 1) {
                const sx = lerp(330, 1260, su), sy = GROUND + 40 - 500 * Math.sin(Math.PI * (0.3 + 0.7 * su));
                c.fillStyle = rgba(Reel.gold, 0.14 * sa); c.beginPath(); c.arc(sx, sy, 150, 0, Math.PI * 2); c.fill();
                c.fillStyle = mixc(Reel.gold, Reel.red, sunset * 0.7, sa); c.beginPath(); c.arc(sx, sy, 58, 0, Math.PI * 2); c.fill();
            }
            // Two lines of hills, far away
            const rise = E.outCubic(seg(t, 1.0, 3.4));
            for (let l = 0; l < 2; l++) {
                const par = 0.18 + l * 0.2, base = GROUND - 20 - (1 - l) * 46;
                c.beginPath();
                c.moveTo(-10, GROUND + 2);
                for (let x = -10; x <= 1620; x += 20) {
                    const u = (x + cam * par) * (0.0021 + l * 0.0012);
                    c.lineTo(x, base - rise * (60 - l * 12) * (0.75 + noise(u + l * 40) * 0.8 + 0.25 * noise(u * 3.1 + 7)));
                }
                c.lineTo(1620, GROUND + 2); c.closePath();
                c.fillStyle = l ? mixc("#263658", Reel.ink, night * 0.7, rise) : mixc("#3a4f80", "#141a2c", night * 0.8, rise);
                c.fill();
                c.strokeStyle = rgba(Reel.paper, (0.22 + l * 0.16) * rise); c.lineWidth = 1.3; c.stroke();
            }

            c.save();
            c.translate(-cam, 0);
            // The ground, and what grows along it as the walker comes
            c.fillStyle = Reel.ink; c.fillRect(Reel.landing.x - 40, GROUND, 4000, 320);
            c.strokeStyle = rgba(Reel.paper, 0.85); c.lineWidth = 2.5;
            c.beginPath(); c.moveTo(Reel.landing.x - 30, GROUND); c.lineTo(cam + 1700, GROUND); c.stroke();
            for (const o of THINGS) {
                if (o.x < cam - 200 || o.x > cam + 1800) continue;
                const g = sat((620 - (o.x - wx)) / 300);
                if (g <= 0) continue;
                thing(c, o, g, night, sat((240 - (o.x - wx)) / 200));
            }
            // Grass and pebbles: what tells the speed
            c.strokeStyle = rgba(Reel.paper, 0.5); c.lineWidth = 1.5;
            for (let i = Math.floor((cam - 40) / 46); i < (cam + 1680) / 46; i++) {
                const gx = i * 46 + hash(i) * 30;
                if (gx < Reel.landing.x + 60 || gx - wx > 660) continue;
                const k = hash(i * 3.7), g = E.outBack(sat((660 - (gx - wx)) / 120));
                c.beginPath();
                if (k < 0.6) { c.moveTo(gx, GROUND); c.lineTo(gx - 3, GROUND - 9 * g * (0.6 + k)); c.moveTo(gx + 4, GROUND); c.lineTo(gx + 7, GROUND - 7 * g); }
                else { c.moveTo(gx, GROUND + 14 + k * 30); c.lineTo(gx + 14 * g, GROUND + 14 + k * 30); }
                c.stroke();
            }
            const head = walker(c, wx, t);
            c.restore();

            mark(c, "IV", "WALK", t, 14);
            caption(c, "Stand it up,", t, 0.3, 2.5);
            caption(c, "and it walks.", t, 2.7, 5.2);
            caption(c, "Through a day,", t, 5.8, 8.2);
            caption(c, "into a night.", t, 8.6, 11.2);
            caption(c, "Look up.", t, 12.2, 14.6);
            return { glow: lerp(0.42, 0.62, night) };
        }
    });
})();
