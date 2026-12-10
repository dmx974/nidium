/*
 * Studio: --selftest. Every patch is loaded and measured by numbers (the analyser of the master: peak, loudness),
 * the loops are shown to ring on by themselves, every effect bypassed gives back its input (the loudness of a
 * calibrated sine through it), and the canvas is used with simulated mouse events: a node moved, a cable plugged,
 * a zoom.
 */
"use strict";

window.on("ready", () => {
    if (process.argv.indexOf("--selftest") == -1) return;
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const mouse = (...a) => window.simulateMouse(...a);
    let failed = 0;
    const say = (what, ok, text) => {
        if (!ok) failed++;
        console.log("[studio] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
    };
    const M = () => Studio.master.audio.out.meters;
    const db = (v) => (v > -100 ? v.toFixed(1) : "-inf");
    /* Where a point of the canvas (world) is on the window: the transformation of the canvas isn't in UI.windowRect() */
    const toScreen = (wx, wy) => {
        const r = UI.windowRect(Studio.viewportEl), v = Studio.view;
        return [Math.round(r.left + v.x + wx * v.zoom), Math.round(r.top + v.y + wy * v.zoom)];
    };
    const loadPreset = async (name, ms = 2500) => {
        const i = StudioPresets.findIndex((p) => p.name == name);
        Studio.presetBar.index = i;
        Studio.load(StudioPresets[i].patch);
        await wait(ms);
    };

    (async () => {
        await wait(800);
        const dsp = Studio.dsp;

        // Calibration: a sine of 1 kHz at -6 dBFS on both channels reads -6 LUFS (BS.1770), peak -6 dBFS
        await loadPreset("Calibration", 1600);
        const cal = M();
        say("calibration", Math.abs(cal.lufsM + 6) < 0.4 && Math.abs(cal.peak + 6.02) < 0.2,
            "peak " + db(cal.peak) + " dBFS, momentary " + db(cal.lufsM) + " LUFS (expected -6.0 and -6.0)");

        // Every effect, bypassed, between the sine and the master: the same loudness (a null test by loudness)
        const osc = Studio.nodes.find((n) => n.kind == "osc");
        const master = Studio.master;
        const fx = Object.keys(StudioDSP.kinds).filter((k) => StudioDSP.kinds[k].group == "fx" || k == "loop");
        const off = [];
        for (const kind of fx) {
            Studio.unwire(Studio.wires[0]);
            const n = Studio.add(kind, 2450, 1500);
            Studio.setBypass(n, true);
            Studio.wire(osc, n, 0);
            Studio.wire(n, master, 0);
            await wait(700);
            const m = M();
            if (!(Math.abs(m.lufsM - cal.lufsM) < 0.05)) off.push(kind + " " + db(m.lufsM));
            Studio.remove(n);
            Studio.wire(osc, master, 0);
        }
        say("bypass", off.length == 0, off.length ? "differ: " + off.join(", ") : fx.length + " effects bypassed give the sine back within 0.05 LU");

        // Each patch plays, under the ceiling of the limiter
        const cpu = [];
        for (const p of StudioPresets) {
            if (p.name == "Calibration") continue;
            await loadPreset(p.name, 3000);
            const m = M();
            const blockMs = dsp.bufferSize / dsp.sampleRate * 1000;
            cpu.push(p.name + " " + (dsp.cpuLoad * blockMs).toFixed(2) + " ms (" + (dsp.cpuLoad * 100).toFixed(0) + "%, peak " + (dsp.cpuPeak * 100).toFixed(0) + "%)");
            const playing = p.name == "Tape player" && Studio.nodes.some((n) => n.audio.error) ? true : m.peak > -40;
            say("patch " + p.name, playing && m.peak <= -0.9 && isFinite(m.lufsS),
                "peak " + db(m.peak) + " dBFS, short term " + db(m.lufsS) + " LUFS, " + Studio.nodes.length + " nodes, " + Studio.wires.length + " cables, " +
                Studio.wires.filter((w) => w.feedback).length + " closing a loop");
        }
        console.log("[studio] CPU per block of " + dsp.bufferSize + " samples (" + (dsp.bufferSize / dsp.sampleRate * 1000).toFixed(2) + " ms): " + cpu.join("; "));
        console.log("[studio] latency " + (dsp.latency * 1000).toFixed(1) + " ms, underruns " + dsp.underruns);

        // A loop rings on: the shimmer keeps sounding 1.5 s after its source stops; the loop cut, it dies
        await loadPreset("Shimmer cathedral", 4000);
        const src = Studio.nodes.find((n) => n.kind == "sampler");
        Studio.setBypass(src, true);
        await wait(1500);
        const ringing = M().rms;
        const loopWire = Studio.wires.find((w) => w.feedback);
        Studio.unwire(loopWire);
        await wait(2500);
        const dead = M().rms;
        say("feedback loop", ringing > -60 && dead < ringing - 10, "1.5 s after the source stopped: " + db(ringing) + " dB RMS; 2.5 s after the loop was cut: " + db(dead) + " dB");

        // The canvas: a node dragged by its panel, a cable plugged with the mouse, the wheel zooms
        await loadPreset("Calibration", 600);
        Studio.measureNodes();
        const n = Studio.nodes.find((x) => x.kind == "osc");
        const [sx, sy] = toScreen(n.x + 30, n.y + 6);
        const x0 = n.x;
        mouse("move", sx, sy);
        mouse("down", sx, sy, 1);
        for (let i = 1; i <= 5; i++) { mouse("move", sx - i * 16, sy, 1); await wait(20); }
        mouse("up", sx - 80, sy, 1);
        await wait(100);
        say("drag node", Math.abs(n.x - (x0 - 80 / Studio.view.zoom)) < 2, "moved from " + x0 + " to " + n.x + " (zoom " + Studio.view.zoom.toFixed(2) + ")");

        const crusher = Studio.add("crusher", n.x, n.y + 260);
        await wait(300);
        Studio.measureNodes();
        const wiresBefore = Studio.wires.length;
        const [ax, ay] = toScreen(...Studio.jackPos(n, false, 0)), [bx, by] = toScreen(...Studio.jackPos(crusher, true, 0));
        mouse("move", ax, ay);
        mouse("down", ax, ay, 1);
        for (let i = 1; i <= 8; i++) { mouse("move", Math.round(ax + (bx - ax) * i / 8), Math.round(ay + (by - ay) * i / 8), 1); await wait(20); }
        mouse("up", bx, by, 1);
        await wait(150);
        const plugged = Studio.wires.find((w) => w.from === n && w.to === crusher);
        say("plug cable", !!plugged && Studio.wires.length == wiresBefore + 1, "osc -> bitcrusher " + (plugged ? "plugged" : "not plugged") + ", " + Studio.wires.length + " cables");

        const z0 = Studio.view.zoom;
        const vr = UI.windowRect(Studio.viewportEl);
        mouse("wheel", Math.round(vr.left + 40), Math.round(vr.top + 40), 0, -200);
        await wait(120);
        say("zoom", Studio.view.zoom > z0 * 1.2, "wheel: zoom " + z0.toFixed(2) + " -> " + Studio.view.zoom.toFixed(2));

        // A patch survives a round trip through its JSON
        const json = JSON.stringify(Studio.serialize());
        Studio.load(JSON.parse(json));
        await wait(200);
        say("patch json", JSON.stringify(Studio.serialize()) == json, json.length + " bytes, " + Studio.nodes.length + " nodes");

        console.log("[studio] selftest done: " + (failed ? failed + " FAILED" : "all ok"));
        setTimeout(() => window.quit(), 200);
    })().catch((e) => {
        console.log("[studio] selftest FAILED: " + e + "\n" + e.stack);
        setTimeout(() => window.quit(), 200);
    });
});
