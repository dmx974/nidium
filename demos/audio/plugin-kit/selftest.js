/*
 * Plugin kit: --selftest. Each piece is used as a user would (simulated mouse and keys, the window stays in the
 * background), and the synthesizer is checked by numbers: the levels it reports, the meters and the VU.
 */
"use strict";

window.on("ready", () => {
    if (process.argv.indexOf("--selftest") == -1) return;
    const $ = (id) => document.getElementById(id);
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const mouse = (...a) => window.simulateMouse(...a);
    let failed = 0;
    const say = (what, ok, text) => {
        if (!ok) failed++;
        console.log("[plugin-kit] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
    };
    const center = (el) => {
        const r = UI.windowRect(el);
        const g = el.geometry ? el.geometry() : null;
        return [Math.round(r.left + (g && g.cx !== undefined ? g.cx : r.width / 2)),
                Math.round(r.top + (g && g.cy !== undefined ? g.cy : r.height / 2))];
    };
    const drag = async (x, y, dx, dy, steps = 6) => {
        mouse("move", x, y);
        mouse("down", x, y, 1);
        await wait(40);
        for (let i = 1; i <= steps; i++) {
            mouse("move", x + Math.round(dx * i / steps), y + Math.round(dy * i / steps), 1);
            await wait(25);
        }
        mouse("up", x + dx, y + dy, 1);
        await wait(60);
    };
    const click = async (x, y) => {
        mouse("move", x, y);
        mouse("down", x, y, 1);
        await wait(60);
        mouse("up", x, y, 1);
        await wait(60);
    };

    (async () => {
        await wait(600);

        // Every piece has a size
        const all = ["noise", "preset", "magnitude", "sat", "tube", "inMeter", "seg", "vu", "cutoff", "keys", "freq",
                     "damping", "outMeter", "clip", "color", "rack", "studio", "glass"];
        const empty = all.filter((id) => {
            const d = $(id).getDimensions();
            return !(d.width > 4 && d.height > 4);
        });
        say("layout", empty.length == 0, empty.length ? "no size: " + empty.join(", ") : all.length + " pieces laid out");

        // A knob: dragged up, finer with Shift, reset by a double click, moved by the wheel
        const k = $("reso");
        let inputs = 0;
        k.on("input", () => inputs++);
        const [kx, ky] = center(k);
        const v0 = k.value;
        await drag(kx, ky, 0, -44);
        const coarse = k.value - v0;
        say("knob drag", coarse > 0.15 && inputs > 2, "0.30 -> " + k.value.toFixed(3) + " for 44 px up, " + inputs + " input events");
        // The keys of the system are ignored for 1 s after simulated mouse events
        await wait(1100);
        window._systemEvent("keydown", 1073742049);
        const v1 = k.value;
        await drag(kx, ky, 0, -44);
        await wait(1100);
        window._systemEvent("keyup", 1073742049);
        const fine = k.value - v1;
        say("knob fine", fine > 0 && fine < coarse / 5, "with Shift: +" + fine.toFixed(4) + " for the same move (+" + coarse.toFixed(3) + " without)");
        mouse("dblclick", kx, ky, 1);
        await wait(80);
        say("knob reset", Math.abs(k.value - k.min) < 1e-9, "double click: " + k.value);
        mouse("wheel", kx, ky, 0, -120);
        await wait(80);
        say("knob wheel", k.value > 0, "wheel up: " + k.value.toFixed(3));

        // A log knob shows its unit
        const c = $("cutoff");
        say("knob text", c.valueText == "2.40 kHz", "cutoff reads \"" + c.valueText + "\"");

        // A fader: a press on its slot moves the cap there
        const f = $("damping");
        const fr = UI.windowRect(f);
        await click(Math.round(fr.left + fr.width / 2), Math.round(fr.top + 14));
        say("fader jump", f.value > 0.85, "a press at the top of the slot: " + f.value.toFixed(3));

        // A button toggles, its LED with it
        const b = $("square");
        let toggles = 0;
        b.on("toggle", () => toggles++);
        const br = UI.windowRect(b);
        await click(Math.round(br.left + br.width / 2), Math.round(br.top + 10));
        say("button", b.checked === true && toggles == 1, "checked " + b.checked + ", " + toggles + " toggle event");

        // The keyboard: a key pressed with the mouse plays, the meters and the VU follow
        const kb = $("keys");
        const notes = [];
        kb.on("noteon", (e) => notes.push(e.note));
        const kr = UI.windowRect(kb);
        const key = kb.keyLayout.keys.find((x) => x.note == 60);
        const px = Math.round(kr.left + key.x + key.w / 2), py = Math.round(kr.top + key.h - 10);
        mouse("move", px, py);
        mouse("down", px, py, 1);
        await wait(700);
        const lv = Kit.levels;
        const peak = Math.max(lv.peak[0], lv.peak[1]);
        say("key", notes[0] == 60, "note " + notes[0] + " on");
        if (Kit.synth) {
            say("sound", peak > 0.02 && lv.rms > 0.005, "peak " + peak.toFixed(3) + ", rms " + lv.rms.toFixed(4) + " after 700 ms, " + lv.blocks + " reports");
            const m = $("outMeter").levels;
            say("meter", m[0] > 0.3, "out meter at " + m.map((x) => x.toFixed(2)).join(" / ") + " of its scale");
            say("vu", $("vu").needle > 0.05, "needle at " + $("vu").needle.toFixed(3));
        } else {
            say("sound", true, "no audio device: skipped");
        }
        // Gliding to the next key
        mouse("move", px + key.w * 2, py, 1);
        await wait(80);
        mouse("up", px + key.w * 2, py, 1);
        await wait(80);
        say("glide", notes.length >= 2 && notes[1] > 60 && kb.held.length == 0, "notes " + notes.join(", ") + ", held after release: " + kb.held.length);

        // The keys of the computer: A is the base note, Z an octave down
        notes.length = 0;
        await wait(1100);
        window._systemEvent("keydown", 97);
        await wait(50);
        window._systemEvent("keyup", 97);
        window._systemEvent("keydown", 122);
        window._systemEvent("keydown", 97);
        await wait(50);
        window._systemEvent("keyup", 97);
        window._systemEvent("keyup", 122);
        await wait(50);
        say("computer keys", notes[0] == 60 && notes[1] == 48 && kb.held.length == 0, "A then Z, A: " + notes.join(", "));
        kb.base = 60;

        // Silence: the meters fall back by themselves
        await wait(2600);
        const rest = $("outMeter").levels;
        say("meter falls", rest[0] < 0.25, "out meter at " + rest.map((x) => x.toFixed(2)).join(" / ") + " 2.6 s after the release");

        // The 7 segments
        $("seg").value = "-12.5";
        say("display", $("seg").value == "-12.5", "7 segments \"" + $("seg").value + "\"");

        // The theme of a panel is the one of what it holds
        say("themes", $("cutoff").th.name == "studio" && $("freq").th.name == "glass" && $("sat").th.name == "black",
            "cutoff " + $("cutoff").th.name + ", freq " + $("freq").th.name + ", sat " + $("sat").th.name);

        {
            // The console: selector, switch, long fader (its cap moves without a repaint of the fader), meter bridge
            const sel = $("mode");
            let opt = null;
            sel.on("input", (e) => { opt = e.option; });
            const sr = UI.windowRect(sel);
            await click(Math.round(sr.left + sr.width - 8), Math.round(sr.top + 10));
            const fwd = sel.option;
            await click(Math.round(sr.left + 8), Math.round(sr.top + 10));
            await click(Math.round(sr.left + 8), Math.round(sr.top + 10));
            say("selector", fwd == "Tape" && sel.option == "Clean" && opt == "Clean", "Warm, right arrow: " + fwd + ", left twice: " + sel.option);

            const sw = $("range");
            const wr = UI.windowRect(sw);
            await click(Math.round(wr.left + 8), Math.round(wr.top + sw.geometry().along - 4));
            const down = sw.index;
            await click(Math.round(wr.left + 8), Math.round(wr.top + 4));
            await click(Math.round(wr.left + 8), Math.round(wr.top + 4));
            say("switch", down == 2 && sw.index == 0, "Mid, press below: " + sw.list[down] + ", above twice: " + sw.list[sw.index]);

            const lf = $("chan");
            const cap = lf._cap;
            const y0 = cap.translateY;
            let paints = 0;
            const paint0 = lf.paint;
            lf.paint = function(...a) { paints++; return paint0.apply(this, a); };
            const lr = UI.windowRect(lf);
            const capY = Math.round(lr.top + y0 + lf.capHeight / 2);
            await drag(Math.round(lr.left + lf.geometry().sx + 10), capY, 0, -40);
            await wait(100);
            const up = lf.value;
            say("long fader", up > -6 && cap.translateY < y0 && paints == 0,
                "-6 dB, 40 px up: " + lf.valueText + ", cap " + y0 + " -> " + cap.translateY + " px, fader repainted " + paints + " times");
            lf.paint = paint0;
            lf.value = -100;
            await wait(50);
            say("fader law", Math.abs(PluginUI.faderToNorm(0) - 0.75) < 1e-9 && Math.abs(PluginUI.faderFromNorm(PluginUI.faderToNorm(-20)) + 20) < 1e-6 &&
                lf.valueText == "-inf" && cap.translateY == lf.length - lf.capHeight,
                "0 dB at " + PluginUI.faderToNorm(0) + ", -20 dB round trip, bottom reads " + lf.valueText);

            const bridge = $("bridge");
            const bl = new Float32Array(64).fill(-200);
            bl[0] = -6; bl[1] = 3; bl[2] = -12; bl[3] = -9;
            bridge.input(bl);
            const px = Array.from(bridge._px.slice(0, 6));
            say("meter bridge", px[0] > px[1] && px[3] > px[0] && bridge.clip(0) && !bridge.clip(1),
                "meter 1 peak L/R " + px[0] + "/" + px[3] + " px, rms " + px[1] + "/" + px[4] + " px, clip " + bridge.clip(0));
            bridge.input(new Float32Array(64).fill(-200));
            await wait(4000);
            let rest = 0;
            for (const v of bridge._px) rest = Math.max(rest, v);
            say("bridge falls", rest == 0, "highest bar 4 s after silence: " + rest + " px");

        }

        console.log("[plugin-kit] selftest done: " + (failed ? failed + " FAILED" : "all ok"));
        setTimeout(() => window.quit(), 200);
    })().catch((e) => {
        console.log("[plugin-kit] selftest FAILED: " + e + "\n" + e.stack);
        setTimeout(() => window.quit(), 200);
    });
});
