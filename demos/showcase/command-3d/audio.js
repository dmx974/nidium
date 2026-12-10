/*
 * Helios Command and Meridian Exchange: the sound of both rooms, in one file (Meridian loads it too, after
 * bus.js). Nothing is recorded: the rooms, the flights between the stations, the alerts, the market and the music
 * are computed by the procedural engine of nidium (require("Sound")) from what the bus says (Helios.on(type, fn)).
 *
 * Key: M mutes. Arguments: --no-music, and the ones of Sound: --volume=<0 to 1>, --mute.
 */
"use strict";

(function() {
    const Sound = require("Sound");
    if (!Sound.start({ muteKey: "M" })) return;         // false: a build without audio, or no device
    const music = process.argv.indexOf("--no-music") == -1;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const lim = (v, a, b) => Math.max(a, Math.min(b, +v || 0));
    // where a click is on the screen: -0.8 (left) to 0.8
    const panOf = (x) => lim(((+x || 0) / (window.innerWidth || 1600)) * 2 - 1, -1, 1) * 0.8;
    // at most one every `ms`: what the bus says many times per second
    const every = (ms, fn) => { let last = 0; return (e) => { const now = Date.now(); if (now - last >= ms) { last = now; fn(e); } }; };
    // a different note for each name, always the same one
    const noteOf = (name, scale, base) => {
        let h = 0;
        for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
        return base + scale[h % scale.length];
    };
    const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];

    Sound.bus("music", 0.35);           // a bed under the room

    /*
        The places. Helios: the orbit, the terrain table, the network, and the bridge that sees them all.
        Meridian: the order book, the candles, the sphere of the tickers, the floor.
    */
    const PLACES = {
        earth: ["space", 1, -0.2], terrain: ["wind", 0.5, 0.6], graph: ["data-center", 0.7, -0.6], bridge: ["control-room", 0.8, 0],
        book: ["control-room", 0.8, 0.1], tape: ["room", 1, 0.4], globe: ["data-center", 0.6, -0.6], floor: ["control-room", 0.9, 0]
    };
    let market = false, tension = 0, heat = 0, scoreLevel = -1;

    function place(id, fade) {
        const p = PLACES[id];
        if (p) Sound.ambience(p[0], { level: p[1], fade: fade });
    }

    // the music follows what happens: the alerts in Helios, the moves of the market in Meridian
    function score() {
        if (!music) return;
        const level = market ? 0.2 + 0.6 * heat : 0.25 + 0.6 * tension;
        if (Math.abs(level - scoreLevel) < 0.04) return;
        scoreLevel = level;
        Sound.score(market ? "tension" : "space", level, { fade: 3 });
    }
    setInterval(() => { tension *= 0.9; heat *= 0.88; score(); }, 1000);

    // {{{ What both rooms have

    Helios.on("boot", () => {
        market = !!Helios.market;
        place(market ? "book" : "earth", 3);
        score();
        Sound.hit("riser", { dur: 1.6, note: 45, intensity: 0.3, rev: 0.5 });
        setTimeout(() => Sound.hit("chord", { patch: "pad", notes: market ? [50, 57, 62, 65] : [45, 52, 57, 64], vel: 0.35, dur: 3, rev: 0.7 }), 1500);
    });

    // the camera leaves for another station: the air it goes through, toward the side it goes to
    Helios.on("station:depart", (e) => {
        const dur = lim(e.duration, 0.5, 6) || 2.6, to = PLACES[e.to], pan = to ? to[2] : 0;
        Sound.hit("whoosh", { dur: dur, intensity: 0.55, pan: pan * 0.8, rev: 0.4 });
        Sound.hit("riser", { dur: dur * 0.92, note: 38, intensity: 0.3, pan: pan * 0.4, rev: 0.3 });
        place(e.to, dur);
    });
    Helios.on("station:arrive", (e) => {
        Sound.hit("subdrop", { intensity: 0.45 });
        Sound.hit("chord", { patch: "epiano", notes: [noteOf(e.id, [0, 3, 5, 7], 57), noteOf(e.id, [0, 3, 5, 7], 57) + 7, noteOf(e.id, [0, 3, 5, 7], 57) + 14],
            strum: 0.05, vel: 0.35, dur: 1.4, bus: "ui", rev: 0.6 });
    });

    Helios.on("click", (e) => {
        if (e.target == "station") Sound.ui("click", { pan: panOf(e.x) });
        else if (e.target == "void") Sound.ui("tick", { note: 72, intensity: 0.25, pan: panOf(e.x) });
        else Sound.ui("blip", { note: 84, intensity: 0.35, pan: panOf(e.x) });
    });
    Helios.on("select", (e) => {
        Sound.ui("select");
        Sound.ui("ping", { note: noteOf(e.name, PENTA, 69), intensity: e.user ? 0.4 : 0.22, rev: 0.5 });
    });
    Helios.on("hover", every(70, (e) => Sound.ui("hover", { note: noteOf(e.name, PENTA, 81) })));
    // the wheel: closer is higher
    Helios.on("zoom", every(60, (e) => Sound.ui("tick", { note: lim(100 - (e.distance || 60) * 0.25, 60, 100), intensity: 0.22 })));

    // }}}

    // {{{ Helios Command

    // several alerts can come in the same second: each level is heard once
    const info = every(350, () => Sound.ui("blip", { note: 79, intensity: 0.25, pan: rnd(-0.5, 0.5) }));
    const warn = every(900, () => Sound.ui("alarm", { severity: 0.35 }));
    const critical = every(2000, () => {
        Sound.ui("alarm", { severity: 1 });
        Sound.hit("subdrop", { intensity: 0.8 });
        setTimeout(() => Sound.ui("alarm", { severity: 1 }), 700);
    });
    Helios.on("alert", (e) => {
        if (e.level == "critical") { tension = 1; critical(); }
        else if (e.level == "warn") { tension = Math.min(1, tension + 0.3); warn(); }
        else info();
        score();
    });

    // a data flow starts between two cities: there are many, a few are heard
    const flow = every(260, (e) => Sound.ui("data", { count: 2 + (Math.random() * 3 | 0), pan: rnd(-0.8, 0.8), gain: 0.45 }));
    const anomaly = every(300, () => Sound.ui("zap", { note: rnd(60, 72) | 0, intensity: 0.35, pan: rnd(-0.7, 0.7), rev: 0.4 }));
    Helios.on("link:open", (e) => (e.color == 2 ? anomaly : flow)(e));

    // a unit of the terrain table sees someone: the radio opens, the sonar answers
    Helios.on("contact", every(400, (e) => {
        const pan = rnd(-0.6, 0.6);
        Sound.ui("static", { dur: 0.22, intensity: 0.4, pan: pan });
        Sound.ui("ping", { note: e.hostile ? 62 : 74, intensity: 0.6, pan: pan, rev: 0.6 });
        if (e.hostile) setTimeout(() => Sound.ui("ping", { note: 61, intensity: 0.4, pan: pan, rev: 0.6 }), 260);
    }));

    // a cluster of the network lights up, node after node
    Helios.on("cascade", every(500, (e) => {
        const n = lim(Math.round((e.size || 8) / 6), 4, 10), base = noteOf(e.cluster, [0, 2, 5, 7], 62), pan = rnd(-0.7, 0.7);
        for (let i = 0; i < n; i++) {
            setTimeout(() => Sound.ui("blip", { note: base + PENTA[i % PENTA.length] + 12 * (i / PENTA.length | 0), intensity: e.user ? 0.4 : 0.25,
                pan: pan + (i / n - 0.5) * 0.5, rev: 0.5 }), i * 55);
        }
        if (e.user) Sound.hit("zap", { note: base - 12, intensity: 0.3, pan: pan, rev: 0.4 });
    }));

    // }}}

    // {{{ Meridian Exchange

    // news moves a ticker, or a whole sector: up is a rising third, down a falling one, louder with the impact
    Helios.on("news", every(400, (e) => {
        const up = e.impact >= 0, k = lim(Math.abs(e.impact) / 0.07, 0.15, 1), a = up ? 74 : 77, b = up ? 78 : 73;
        heat = Math.min(1, heat + (e.wide ? 0.6 : 0.35) * k);
        Sound.ui("notify");
        Sound.hit("note", { patch: "bell", note: a, vel: 0.3 + 0.3 * k, bus: "ui", rev: 0.5 });
        setTimeout(() => Sound.hit("note", { patch: "bell", note: b, vel: 0.35 + 0.35 * k, bus: "ui", rev: 0.5 }), 130);
        if (e.wide) Sound.hit(up ? "riser" : "fall", { dur: 1.2, note: up ? 50 : 62, intensity: 0.3 * k + 0.1, rev: 0.4 });
        score();
    }));

    // the large prints: bought on the right and high, sold on the left and low, louder with the size
    Helios.on("trade", every(45, (e) => {
        const buy = e.side == "buy", k = lim(((e.size || 8) - 7) / 20, 0, 1);
        Sound.ui("pop", { pitch: (buy ? 880 : 520) * (1 + 0.12 * Math.random()), intensity: 0.25 + 0.5 * k, pan: buy ? 0.5 : -0.5 });
        if (k > 0.5) Sound.hit("impact", { material: "wood", size: 0.5, intensity: 0.3 + 0.4 * k, pan: buy ? 0.4 : -0.4, bus: "ui" });
        heat = Math.min(1, heat + 0.03 + 0.1 * k);
    }));

    // a wall of orders lands in the book, holds the price, then gives way
    Helios.on("wall", every(120, (e) => {
        const k = lim(((e.size || 10) - 6) / 10, 0, 1), pan = e.side == "ask" ? 0.55 : -0.55;
        Sound.hit("impact", { material: "stone", size: 0.6 + 0.4 * k, intensity: 0.45 + 0.3 * k, pan: pan, rev: 0.35 });
    }));
    Helios.on("wall:break", every(120, (e) => {
        const k = lim(((e.size || 10) - 6) / 10, 0, 1), pan = e.side == "ask" ? 0.55 : -0.55;
        Sound.hit("glass", { intensity: 0.4 + 0.3 * k, pan: pan, rev: 0.4 });
        Sound.hit("impact", { material: "stone", size: 0.8, intensity: 0.5 + 0.3 * k, pan: pan });
        Sound.hit("whoosh", { dur: 0.5, intensity: 0.3, pan: -pan });
        heat = Math.min(1, heat + 0.3);
        score();
    }));

    // the pulse of the market: a candle closes every 1.2 s, higher when it went up
    Helios.on("candle", (e) => {
        Sound.ui("tick", { note: e.up ? 86 : 81, intensity: 0.12 + 0.2 * lim((e.volume || 0) / 60, 0, 1), pan: e.up ? 0.2 : -0.2 });
    });

    Helios.on("focus", (e) => {
        Sound.hit("whoosh", { dur: 0.45, intensity: 0.3 });
        Sound.ui("confirm");
        Sound.hit("note", { patch: "epiano", note: noteOf(e.sym, PENTA, 62), vel: 0.4, dur: 0.8, bus: "ui", rev: 0.5 });
    });

    // }}}
})();
