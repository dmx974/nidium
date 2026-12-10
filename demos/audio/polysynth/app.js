/*
 * Polysynth: the panel (demos/audio/lib/plugin-ui.js) and the audio thread around synth-core.js.
 *
 * The DSP is `PolySynth` (synth-core.js), one function with no dependency whose text is sent to a custom source node;
 * the audio thread runs it block by block and reports its level, its voices, the step of the sequencer and the time
 * it took per block (the CPU LED). The main thread only keeps a second copy of the synth, never run, to know what a
 * preset sets (the knobs follow it).
 */
"use strict";

window.on("ready", () => {
    const $ = (id) => document.getElementById(id);
    const info = PolySynth(48000);                  // never processes: the parameters, the presets, the values a preset sets
    const SCALE = {};                               // the knobs of times are in milliseconds, the synth in seconds
    for (const n of ["fA", "fD", "fR", "aA", "aD", "aR", "lfoDelay", "glide"]) SCALE[n] = 1000;
    const BUTTONS = new Set(["ens", "sync", "arpOn", "arpLatch", "seqOn"]);
    const Poly = globalThis.Poly = { dsp: null, node: null, cpu: 0, cpuAvg: 0, cpuWorst: 0, latency: 0, peak: 0, voices: 0, step: -1, messages: 0, error: null, preset: 0 };

    /* {{{ The audio thread */
    let dsp = null, node = null, ens = null, an = null;
    const spec = new Float32Array(2048), scopeBuf = new Float32Array(1024);
    let tick = 0;
    try {
        dsp = Audio.getContext(256, 2, 48000);
    } catch (e) {
        console.log("[polysynth] no audio: " + e);
    }
    const queue = [];
    let pending = false;
    const send = (c) => {
        if (!node) return;
        queue.push(c);
        if (pending) return;
        pending = true;
        Promise.resolve().then(() => { pending = false; node.set("q", queue.splice(0)); });
    };
    if (dsp && typeof dsp.createNode !== "function") { console.log("[polysynth] the audio context has no createNode (" + typeof dsp + ")"); dsp = null; }
    if (dsp) {
        node = dsp.createNode("custom-source", 0, 2);
        const out = dsp.createNode("target", 2, 0);
        // the chorus is one of two: the one of the synth (classic, on the audio thread in JS) or the native ensemble after it
        ens = dsp.createNode("ensemble", 2, 2);
        ens.set({ voices: 3, depth: 0.5, delay: 12, spread: 1, feedback: 0, mix: 0 });
        dsp.connect(node.output[0], ens.input[0]);
        dsp.connect(node.output[1], ens.input[1]);
        an = dsp.createNode("analyser", 2, 2);
        dsp.connect(ens.output[0], an.input[0]);
        dsp.connect(ens.output[1], an.input[1]);
        dsp.connect(an.output[0], out.input[0]);
        dsp.connect(an.output[1], out.input[1]);
        node.assignSetter(function(key, value) {
            if (key === "boot") {
                const make = (0, eval)("(" + value.source + ")");
                this.synth = make(value.sampleRate);
                this.sr = value.sampleRate;
                this.acc = 0; this.err = 0;
            } else if (key === "q" && this.synth) {
                for (const c of value) this.synth.cmd(c);
            }
        });
        node.assignProcessor(function(frames) {
            const L = frames.data[0], R = frames.data[1], n = frames.size, s = this.synth;
            if (!s) { L.fill(0); R.fill(0); return; }
            try {
                // the MIDI messages of the block play at their sample: the block is rendered in pieces between them
                const mid = frames.midi;
                if (mid && mid.length) {
                    let pos = 0;
                    for (const m of mid) {
                        const off = Math.min(n, Math.max(pos, m.offset | 0));
                        if (off > pos) { s.process(L.subarray(pos, off), R.subarray(pos, off), off - pos); pos = off; }
                        s.cmd({ op: "midi", d: m.data });
                    }
                    if (pos < n) s.process(L.subarray(pos), R.subarray(pos), n - pos);
                } else {
                    s.process(L, R, n);
                }
            } catch (e) {
                L.fill(0); R.fill(0);
                if (!this.err) { this.err = 1; this.send({ error: String(e && e.stack || e) }); }
            }
            this.acc += n;
            if (this.acc >= this.sr / 60) {
                const m = s.meter();
                this.send({ m });
                this.acc = 0;
            }
        });
        node.addEventListener("message", (ev) => {
            const d = ev.data;
            if (d.error) { Poly.error = d.error; console.log("[polysynth] audio thread error: " + d.error); return; }
            const m = d.m;
            Poly.messages++;
            // the load of the whole graph per block and the latency are the context's own (the synth is the only node)
            Poly.cpu = dsp.cpuLoad; Poly.cpuWorst = dsp.cpuPeak; Poly.peak = m.peak; Poly.voices = m.voices; Poly.step = m.step;
            Poly.latency = dsp.latency * 1000;
            ui.meter.input(m.peak, m.peak);
            // the scope and the spectrum, 30 times per second, from the analyser after the effects
            if ((tick++ & 1) === 0) {
                an.getSpectrum(spec, -1, 0.8);
                an.getScope(scopeBuf, 0, true);
                $("spectrum").input(spec, dsp.sampleRate);
                $("scope").input(scopeBuf);
                Poly.specMax = -200;
                for (let i = 0; i < spec.length; i++) if (spec[i] > Poly.specMax) Poly.specMax = spec[i];
            }
            ui.voices.value = String(m.voices);
            ui.latency.value = Poly.latency.toFixed(1).padStart(4, "0");
            // the CPU LED : dsp.cpuLoad, full at a quarter of the time budget of a block
            Poly.cpuAvg += ((Poly.cpu || 0) - Poly.cpuAvg) * 0.3;
            ui.cpuLed.level = Math.min(1, Poly.cpuAvg * 4);
            ui.cpuNum.value = String(Math.min(99, Math.round(Poly.cpuAvg * 100))).padStart(2, "0");
            if (m.step !== litStep) {
                if (litStep >= 0) $("sl" + litStep).level = 0;
                if (m.step >= 0) $("sl" + m.step).level = 1;
                litStep = m.step;
            }
        });
    }
    let litStep = -1;
    /* }}} */


    /* {{{ The panel */
    const ui = { meter: $("meter"), voices: $("voices"), cpuLed: $("cpuLed"), midiLed: $("midiLed"), latency: $("latency"), cpuNum: $("cpuNum"), preset: $("preset"), keys: $("keys") };
    const setUI = (name, v) => {
        const el = $(name);
        if (!el) return;
        if (BUTTONS.has(name)) el.checked = v > 0.5;
        else el.value = v * (SCALE[name] || 1);
    };
    const missing = info.names.filter((n) => !$(n));
    if (missing.length) console.log("[polysynth] no control for: " + missing.join(", "));
    // chorus: classic (the synth's own) or ensemble (native node). The knobs say how much and how fast in both.
    const chorusNow = { amount: 0, rate: 0.6 };
    const applyChorus = () => {
        const useEns = $("ens").checked;
        send({ op: "set", p: { chorus: useEns ? 0 : chorusNow.amount } });
        if (ens) ens.set({ mix: useEns ? chorusNow.amount : 0, rate: chorusNow.rate });
    };
    for (const name of info.names) {
        const el = $(name);
        if (!el) continue;
        if (name === "chorus" || name === "chorusRate") {
            el.on("input", (e) => { if (name === "chorus") chorusNow.amount = e.value; else chorusNow.rate = e.value; applyChorus(); });
            continue;
        }
        if (BUTTONS.has(name)) el.on("toggle", (e) => send({ op: "set", p: { [name]: e.on ? 1 : 0 } }));
        else el.on("input", (e) => send({ op: "set", p: { [name]: e.value / (SCALE[name] || 1) } }));
    }
    for (let i = 0; i < 16; i++) {
        $("sn" + i).on("input", (e) => send({ op: "step", i, n: Math.round(e.value) }));
        $("sg" + i).on("toggle", (e) => send({ op: "step", i, gate: e.on ? 1 : 0 }));
        $("sa" + i).on("toggle", (e) => send({ op: "step", i, acc: e.on ? 1 : 0 }));
        $("st" + i).on("toggle", (e) => send({ op: "step", i, tie: e.on ? 1 : 0 }));
    }
    $("ens").on("toggle", applyChorus);
    $("bend").on("input", (e) => send({ op: "bend", v: e.value }));
    $("mod").on("input", (e) => send({ op: "mod", v: e.value }));
    ui.keys.on("noteon", (e) => send({ op: "on", note: e.note, vel: e.velocity }));
    ui.keys.on("noteoff", (e) => send({ op: "off", note: e.note }));

    // a preset : the synth loads it, the knobs show what it set (read from the copy of the synth that never runs)
    const loadPreset = (n) => {
        n = (n + info.presets.length) % info.presets.length;
        Poly.preset = n;
        info.cmd({ op: "preset", n, instant: true });
        for (const name of info.names) setUI(name, info.get(name));
        const st = info.steps();
        for (let i = 0; i < 16; i++) {
            $("sn" + i).value = st[i][0]; $("sg" + i).checked = !!st[i][1]; $("st" + i).checked = !!st[i][2]; $("sa" + i).checked = !!st[i][3];
        }
        ui.preset.value = String(n + 1).padStart(2, "0") + " " + info.presets[n].name;
        send({ op: "preset", n });
        chorusNow.amount = info.get("chorus"); chorusNow.rate = info.get("chorusRate");
        applyChorus();
    };
    $("prev").on("toggle", (e) => { if (e.on) loadPreset(Poly.preset - 1); });
    $("next").on("toggle", (e) => { if (e.on) loadPreset(Poly.preset + 1); });
    Poly.loadPreset = loadPreset;
    if (node) {
        node.set("boot", { source: String(PolySynth), sampleRate: dsp.sampleRate });
        node.play();
        Poly.dsp = dsp; Poly.node = node; Poly.ens = ens;
    }
    loadPreset(1);

    /* {{{ MIDI: every input the system has, and a virtual one. The messages go to the synth at their sample (frames.midi);
       the main thread only reads them to show them (the keys, the wheels, the MIDI LED). */
    Poly.midiNames = [];
    Poly.midiMessages = 0;
    let midiFade = 0;
    const midiSeen = (ev) => {
        Poly.midiMessages++;
        ui.midiLed.level = 1;
        clearTimeout(midiFade);
        midiFade = setTimeout(() => { ui.midiLed.level = 0; }, 120);
        const d = ev.data, cmd = ev.command, note = d[1], vel = d[2];
        if (cmd === 0x90 && vel > 0) ui.keys.show(note, true);
        else if (cmd === 0x80 || cmd === 0x90) ui.keys.show(note, false);
        else if (cmd === 0xE0) $("bend").value = Math.max(-1, Math.min(1, ((vel << 7 | note) - 8192) / 8192));
        else if (cmd === 0xB0 && note === 1) $("mod").value = vel / 127;
        else if (cmd === 0xB0 && (note === 123 || note === 120)) ui.keys.allOff();
    };
    if (node && typeof MIDI !== "undefined") {
        const attach = (input, name) => {
            if (!input) return;
            input.connect(node);
            input.addEventListener("message", midiSeen);
            Poly.midiNames.push(name);
        };
        try {
            for (const i of MIDI.inputs()) attach(MIDI.open(i.id), i.name);
            Poly.virtual = MIDI.open("virtual");
            attach(Poly.virtual, "virtual");
        } catch (e) {
            console.log("[polysynth] no MIDI: " + e);
        }
    }
    /* }}} */
    /* }}} */

    /* {{{ A smaller window shows the whole panel smaller (it is laid out at 1440x880 at least, then scaled) */
    const page = $("page"), MINW = 1440, MINH = 880;
    let seenW = 0, seenH = 0;
    const fit = () => {
        const W = window.innerWidth, H = window.innerHeight;
        if (!(W > 0) || (W === seenW && H === seenH)) return;
        seenW = W; seenH = H;
        const k = Math.min(1, W / MINW, H / MINH);
        page.style.width = W / k;
        page.style.height = H / k;
        page.scale = k;
        page.originX = 0; page.originY = 0;
    };
    fit();
    setInterval(fit, 200);
    window.on("resize", fit);
    /* }}} */

    if (process.argv.indexOf("--selftest") != -1) runSelftest();

    /* {{{ --selftest : the panel used as a user would (simulated mouse), the audio thread checked by what it reports */
    async function runSelftest() {
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        const mouse = (...a) => window.simulateMouse(...a);
        let failed = 0;
        const say = (what, ok, text) => {
            if (!ok) failed++;
            console.log("[polysynth] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
        };
        const center = (el) => {
            const r = UI.windowRect(el);
            const g = el.geometry ? el.geometry() : null;
            return [Math.round(r.left + (g && g.cx !== undefined ? g.cx : r.width / 2)), Math.round(r.top + (g && g.cy !== undefined ? g.cy : r.height / 2))];
        };
        await wait(1200);
        say("audio", !!node, node ? "context " + dsp.sampleRate + " Hz, block 256, latency " + (dsp.latency !== undefined ? dsp.latency : "?") : "no audio context");
        say("controls", missing.length === 0, "missing: " + (missing.join(", ") || "none"));
        // the next button, by mouse
        const before = Poly.preset;
        let [x, y] = center($("next"));
        mouse("move", x, y); mouse("down", x, y, 1); await wait(60); mouse("up", x, y, 1); await wait(120);
        say("next preset", Poly.preset === before + 1 && /^03 /.test(ui.preset.value || ""), "display " + JSON.stringify(ui.preset.value));
        loadPreset(0);
        // a knob, dragged
        const k = $("cutoff"), v0 = k.value;
        [x, y] = center(k);
        mouse("move", x, y); mouse("down", x, y, 1); await wait(40);
        for (let i = 1; i <= 6; i++) { mouse("move", x, y - i * 8, 1); await wait(25); }
        mouse("up", x, y - 48, 1); await wait(100);
        say("cutoff knob", k.value > v0, v0.toFixed(0) + " Hz -> " + k.value.toFixed(0) + " Hz");
        // the chorus switch: classic (the synth's) or ensemble (native node, mix follows the Chorus knob)
        loadPreset(2);
        await wait(150);
        const classicMix = ens.get("mix"), amount = $("chorus").value;
        [x, y] = center($("ens"));
        mouse("move", x, y); mouse("down", x, y, 1); await wait(60); mouse("up", x, y, 1); await wait(200);
        const ensMix = ens.get("mix");
        say("ensemble switch", classicMix < 0.01 && Math.abs(ensMix - amount) < 0.02 && $("ens").checked, "mix " + classicMix.toFixed(2) + " (classic) -> " + ensMix.toFixed(2) + " (ensemble, chorus knob " + amount.toFixed(2) + ")");
        mouse("move", x, y); mouse("down", x, y, 1); await wait(60); mouse("up", x, y, 1); await wait(200);
        say("ensemble off", ens.get("mix") < 0.01 && !$("ens").checked, "mix " + ens.get("mix").toFixed(2));
        // MIDI, through the virtual input: a note with its velocity, the wheels, all notes off
        const vi = Poly.virtual;
        say("midi input", !!vi, "inputs: " + (Poly.midiNames.join(", ") || "none"));
        if (vi) {
            loadPreset(0);
            await wait(200);
            vi.inject([0x90, 60, 100]); await wait(500);
            const heard = Poly.voices, pk = Poly.peak;
            say("midi note", heard >= 1 && pk > 0.01 && Poly.midiMessages >= 1, heard + " voice, peak " + pk.toFixed(3) + ", " + Poly.midiMessages + " message(s) seen by the panel");
            vi.inject([0xE0, 0x7F, 0x7F]); vi.inject([0xB0, 1, 127]); await wait(300);
            say("midi wheels", $("bend").value > 0.99 && $("mod").value > 0.99, "bend " + $("bend").value.toFixed(2) + ", mod " + $("mod").value.toFixed(2));
            vi.inject([0xE0, 0x00, 0x40]); vi.inject([0xB0, 1, 0]); vi.inject([0xB0, 123, 0]); await wait(1500);
            say("midi all notes off", Poly.voices === 0, Poly.voices + " voices after the release");
        }
        // 8 voices on the keyboard
        loadPreset(9);
        for (const n of [36, 43, 48, 52, 55, 60, 64, 67]) ui.keys.noteOn(n);
        await wait(1500);
        const m0 = Poly.messages;
        let cpuSum = 0, cpuN = 0;
        for (let i = 0; i < 40; i++) { await wait(50); cpuSum += Poly.cpu; cpuN++; }
        say("sound", Poly.peak > 0.02, "peak " + Poly.peak.toFixed(3) + ", " + Poly.voices + " voices");
        say("analyser", Poly.specMax > -80, "loudest bin " + Poly.specMax.toFixed(1) + " dB with 8 voices playing");
        say("reports", Poly.messages - m0 > 60, (Poly.messages - m0) + " reports in 2 s");
        const cpu = cpuSum / cpuN;
        say("cpu", cpu > 0 && cpu < 0.5, "dsp.cpuLoad " + (100 * cpu).toFixed(1) + " % of a block (peak " + (100 * dsp.cpuPeak).toFixed(1) + " %)");
        say("latency", Poly.latency > 1 && Poly.latency < 100 && /^\d\d\.\d$/.test(String(ui.latency.value)), Poly.latency.toFixed(1) + " ms, shown " + ui.latency.value);
        say("cpu led", $("cpuLed").level > 0, "led " + $("cpuLed").level.toFixed(2) + ", readout " + $("cpuNum").value);
        say("underruns", !dsp || !dsp.underruns, "underruns " + (dsp ? dsp.underruns : "n/a"));
        ui.keys.allOff();
        // the sequencer runs by itself
        loadPreset(15);
        ui.keys.noteOn(48);
        const seen = new Set();
        for (let i = 0; i < 80; i++) { await wait(50); if (Poly.step >= 0) seen.add(Poly.step); }
        ui.keys.allOff();
        say("sequencer", seen.size >= 6, seen.size + " different steps lit in 4 s");
        say("audio errors", !Poly.error, Poly.error || "none");
        console.log(failed ? "[polysynth] selftest " + failed + " FAILED" : "[polysynth] selftest all passed");
        window.quit();
    }
    /* }}} */
});
