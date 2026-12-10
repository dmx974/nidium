/*
 * Piano: the panel. Wires the controls, the keyboards (on screen, of the computer, MIDI) and the pedals to the
 * model on the audio thread (engine.js), and shows what it reports: the strings that move, the level, the cost.
 *
 * The keys of the computer, laid out as in a tracker:
 *     Z S X D C V G B H N J M , L . ; /     an octave and a third from C
 *     Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P     the same an octave above
 *     [ and ]: the octave, - and =: how hard they strike
 *     Space: the right pedal, Shift: the left one (una corda), Ctrl: the middle one (sostenuto)
 *     Enter: the performance, Escape: everything off
 *
 * Arguments: --perform plays the piece at once, --preset=<n>, --size=<w>x<h>, --selftest [--full] (selftest.js).
 */
(function() {
    "use strict";

    const App = globalThis.PianoApp = { ready: false, played: 0, midiMessages: 0, midiNames: [], virtual: null };
    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const noteName = (midi) => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

    /* What the knobs set: a parameter of the model, or of the reverb of nidium */
    const KNOBS = {
        hardness: ["core", "hardness"], action: ["core", "noise"],
        detune: ["core", "unison"], sympathy: ["core", "sympathetic"], duplex: ["core", "duplex"], sustain: ["core", "decay"],
        a4: ["core", "a4"], stretch: ["core", "stretch"],
        lid: ["core", "lid"], distance: ["core", "mic"], width: ["core", "width"],
        reverb: ["reverb", "mix"], time: ["reverb", "decay"], size: ["reverb", "size"],
        volume: ["volume"]
    };
    const PRESETS = [
        { name: "Concert hall", hardness: 0.5, action: 1, detune: 1, sympathy: 1, duplex: 1, sustain: 1, a4: 440, stretch: 1, temperament: 0, lid: 1, distance: 0.45, width: 1, audience: false, reverb: 0.2, time: 2.4, size: 0.8, curve: 0 },
        { name: "Close and dry", hardness: 0.55, action: 1.4, detune: 1, sympathy: 1, duplex: 1.2, sustain: 1, a4: 440, stretch: 1, temperament: 0, lid: 1, distance: 0.04, width: 1.25, audience: false, reverb: 0.03, time: 0.8, size: 0.3, curve: 0 },
        { name: "Felt", hardness: 0.14, action: 1.8, detune: 0.8, sympathy: 0.8, duplex: 0.4, sustain: 0.8, a4: 440, stretch: 1, temperament: 0, lid: 0.25, distance: 0.12, width: 0.9, audience: false, reverb: 0.12, time: 1.6, size: 0.5, curve: 1 },
        { name: "Bright studio", hardness: 0.8, action: 0.9, detune: 0.7, sympathy: 1, duplex: 1.6, sustain: 1.1, a4: 441, stretch: 1.1, temperament: 0, lid: 1, distance: 0.2, width: 1.1, audience: false, reverb: 0.1, time: 1.2, size: 0.45, curve: 0 },
        { name: "Half lid, late", hardness: 0.4, action: 1.1, detune: 1.2, sympathy: 1.2, duplex: 0.9, sustain: 1.15, a4: 440, stretch: 1, temperament: 0, lid: 0.45, distance: 0.28, width: 1, audience: false, reverb: 0.15, time: 1.9, size: 0.6, curve: 0 },
        { name: "Saloon", hardness: 0.72, action: 1.5, detune: 3, sympathy: 0.9, duplex: 1, sustain: 0.8, a4: 437, stretch: 0.8, temperament: 0, lid: 0.7, distance: 0.3, width: 0.8, audience: false, reverb: 0.07, time: 1, size: 0.35, curve: 2 },
        { name: "Meantone chapel", hardness: 0.45, action: 0.8, detune: 0.6, sympathy: 1.3, duplex: 1, sustain: 1.2, a4: 415, stretch: 0.2, temperament: 4, lid: 1, distance: 0.75, width: 1, audience: true, reverb: 0.34, time: 4.6, size: 1, curve: 0 },
        { name: "From the audience", hardness: 0.58, action: 0.7, detune: 1, sympathy: 1, duplex: 1, sustain: 1, a4: 442, stretch: 1, temperament: 0, lid: 1, distance: 0.85, width: 1, audience: true, reverb: 0.26, time: 2.8, size: 0.9, curve: 0 }
    ];
    const CURVE_NAMES = ["Linear", "Light touch", "Firm touch", "Fixed"];
    App.presets = PRESETS;

    // (nidium gives the punctuation keys as their character: 46 for ".", 59 for ";", 47 for "/", 91 and 93 for the brackets)
    const LOWER = { 90: 0, 83: 1, 88: 2, 68: 3, 67: 4, 86: 5, 71: 6, 66: 7, 72: 8, 78: 9, 74: 10, 77: 11, 188: 12, 76: 13, 190: 14, 46: 14, 186: 15, 59: 15, 191: 16, 47: 16 };
    const UPPER = { 81: 12, 50: 13, 87: 14, 51: 15, 69: 16, 82: 17, 53: 18, 84: 19, 54: 20, 89: 21, 55: 22, 85: 23, 73: 24, 57: 25, 79: 26, 48: 27, 80: 28 };

    window.on("ready", () => {
        const $ = (id) => document.getElementById(id);
        const arg = (name) => { const a = process.argv.find((x) => x.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : null; };
        const ui = {
            page: $("page"), keys: $("keys"), harp: $("harp"), strings: $("strings"), pedals: $("pedals"), keybed: $("keybed"),
            preset: $("preset"), perform: $("perform"), lcd: $("lcd"), voices: $("voices"), cpu: $("cpu"), latency: $("latency"),
            meter: $("meter"), midiLed: $("midiLed"), curve: $("curve"), temperament: $("temperament"), audience: $("audience")
        };
        App.ui = ui;
        const perf = globalThis.PianoPerformance;

        Piano.start({});
        const core = (name, value) => Piano.set(name, value);

        /* {{{ The controls */
        const applyKnob = (id, value) => {
            const to = KNOBS[id];
            if (to[0] === "core") core(to[1], value);
            else if (to[0] === "reverb") { if (Piano.reverb) Piano.reverb.set(to[1], value); }
            else if (to[0] === "volume") core("volume", 0.8 * Math.pow(10, value / 20));
        };
        for (const id in KNOBS) {
            const k = $(id);
            applyKnob(id, k.value);
            k.on("input", (e) => {
                applyKnob(id, e.value);
                if (id === "lid") ui.strings.lid = e.value;
                if (id === "distance") ui.strings.mic = e.value;
            });
        }
        if (Piano.reverb) Piano.reverb.set({ damping: 5200, predelay: 12, diffusion: 0.75, modulation: 0.25, width: 1 });
        ui.strings.lid = $("lid").value; ui.strings.mic = $("distance").value;

        ui.temperament.options = ["Equal", "Werckmeister III", "Kirnberger III", "Vallotti", "Meantone 1/4", "Pythagorean", "Just (C)"];
        ui.temperament.on("select", (e) => core("temperament", e.index));
        ui.curve.on("select", (e) => { core("curve", e.index); ui.curve.label = CURVE_NAMES[e.index]; });
        ui.curve.label = CURVE_NAMES[0];
        ui.audience.on("toggle", (e) => { core("perspective", e.on ? 1 : 0); ui.strings.audience = e.on; UI.blur(); });

        const loadPreset = (n) => {
            const p = PRESETS[(n % PRESETS.length + PRESETS.length) % PRESETS.length];
            for (const id in KNOBS) if (p[id] !== undefined) { $(id).value = p[id]; applyKnob(id, p[id]); }
            ui.temperament.index = p.temperament; core("temperament", p.temperament);
            ui.curve.curve = p.curve; ui.curve.label = CURVE_NAMES[p.curve]; core("curve", p.curve);
            ui.audience.checked = p.audience; core("perspective", p.audience ? 1 : 0);
            ui.strings.audience = p.audience; ui.strings.lid = p.lid; ui.strings.mic = p.distance;
            App.preset = PRESETS.indexOf(p);
        };
        App.loadPreset = loadPreset;
        ui.preset.options = PRESETS.map((p) => p.name);
        ui.preset.on("select", (e) => loadPreset(e.index));
        /* }}} */

        /* {{{ Keys and pedals */
        let lcdTimer = 0;
        const say = (text, ms) => {
            ui.lcd.value = text;
            clearTimeout(lcdTimer);
            if (ms) lcdTimer = setTimeout(() => { ui.lcd.value = idleText(); }, ms);
        };
        const idleText = () => App.playing ? perf.title : "Ready";
        // A key goes down or up on the screen: the lit key, its damper and its hammer
        const showKey = (midi, on, velocity) => {
            ui.strings.key(midi - 21, on, velocity || 0);
            if (on) { ui.curve.last = velocity; App.played++; }
        };
        ui.keys.on("noteon", (e) => {
            Piano.noteOn(e.note - 21, e.velocity);
            showKey(e.note, true, e.velocity);
            say(noteName(e.note) + "  " + Math.round(e.velocity * 127), 1500);
        });
        ui.keys.on("noteoff", (e) => { Piano.noteOff(e.note - 21); showKey(e.note, false); });

        const setPedal = (name, value, fromUser) => {
            if (name === "sustain") { if (fromUser) Piano.pedal(value); ui.strings.pedal = value; }
            else if (name === "sostenuto") { if (fromUser) Piano.sostenuto(value > 0.5 ? 1 : 0); }
            else if (fromUser) Piano.soft(value > 0.5 ? 1 : 0);
            ui.pedals.show(name, value);
        };
        App.setPedal = setPedal;
        ui.pedals.on("pedal", (e) => setPedal(e.name, e.value, true));

        // The keys of the computer
        const typed = new Map();
        let octave = 48, strike = 0.7;
        App.typing = () => ({ octave, strike });
        window.on("keydown", (e) => {
            const code = e.keyCode;
            if (code === 16 || code === 17) {
                if (!typed.has(code)) { typed.set(code, -1); setPedal(code === 16 ? "soft" : "sostenuto", 1, true); }
                return;
            }
            // ("[" comes as 91, the code of the Windows key, which has a location)
            const down = code === 219 || (code === 91 && !e.location), up = code === 221 || code === 93;
            if (down || up) { octave = Math.max(24, Math.min(84, octave + (down ? -12 : 12))); return say("Octave " + noteName(octave), 1500); }
            if (e.altKey || e.metaKey) return;
            if (code === 32) { if (!typed.has(32)) { typed.set(32, -1); setPedal("sustain", 1, true); } return; }
            if (code === 13) return togglePerformance();
            if (code === 27) return allOff();
            if (code === 189 || code === 187) { strike = Math.max(0.1, Math.min(1, Math.round((strike + (code === 189 ? -0.1 : 0.1)) * 10) / 10)); return say("Strike " + Math.round(strike * 127), 1500); }
            const semi = LOWER[code] !== undefined ? LOWER[code] : UPPER[code];
            if (semi === undefined || typed.has(code)) return;
            const note = octave + semi;
            if (note < 21 || note > 108) return;
            typed.set(code, note);
            ui.keys.noteOn(note, strike);
        });
        window.on("keyup", (e) => {
            const code = e.keyCode;
            if (code === 16 || code === 17) { typed.delete(code); return setPedal(code === 16 ? "soft" : "sostenuto", 0, true); }
            if (code === 32) { typed.delete(32); return setPedal("sustain", 0, true); }
            const note = typed.get(code);
            if (note === undefined) return;
            typed.delete(code);
            ui.keys.noteOff(note);
        });

        const shown = new Set();            // the keys lit by the performance or by MIDI
        const unshow = () => { for (const n of shown) { ui.keys.show(n, false); ui.strings.key(n - 21, false); } shown.clear(); };
        const allOff = () => {
            if (App.playing) stopPerformance();
            Piano.panic();
            ui.keys.allOff(); unshow(); typed.clear(); ui.strings.allUp();
            for (const p of ["sustain", "sostenuto", "soft"]) setPedal(p, 0, false);
            say("All off", 1200);
        };
        App.allOff = allOff;
        /* }}} */

        /* {{{ MIDI: every input of the system, and a virtual one. The messages reach the model on the audio thread, at
           their sample; here they only light what they play */
        let midiFade = 0;
        Piano.onmidi = (ev) => {
            App.midiMessages++;
            ui.midiLed.level = 1;
            clearTimeout(midiFade);
            midiFade = setTimeout(() => { ui.midiLed.level = 0; }, 120);
            const d = ev.data, cmd = d[0] & 0xf0, a = d[1], b = d[2];
            if (cmd === 0x90 && b > 0) { if (a >= 21 && a <= 108) { shown.add(a); ui.keys.show(a, true, b / 127); showKey(a, true, b / 127); } }
            else if (cmd === 0x80 || cmd === 0x90) { shown.delete(a); ui.keys.show(a, false); showKey(a, false); }
            else if (cmd === 0xb0) {
                if (a === 64) setPedal("sustain", b / 127, false);
                else if (a === 66) setPedal("sostenuto", b >= 64 ? 1 : 0, false);
                else if (a === 67) setPedal("soft", b >= 64 ? 1 : 0, false);
                else if (a === 120 || a === 123) { unshow(); ui.strings.allUp(); }
            }
        };
        if (Piano.available && typeof MIDI !== "undefined") {
            try {
                for (const i of MIDI.inputs()) { const input = MIDI.open(i.id); if (input) { input.connect(Piano.node); input.addEventListener("message", Piano.onmidi); App.midiNames.push(i.name); } }
                App.virtual = MIDI.open("virtual");
                if (App.virtual) { App.virtual.connect(Piano.node); App.virtual.addEventListener("message", Piano.onmidi); }
            } catch (e) {
                console.log("[piano] no MIDI: " + e);
            }
        }
        /* }}} */

        /* {{{ The performance: the sequencer of the model plays it, its reports say which row it reached */
        let row = 0;
        const follow = (to) => {
            const rows = perf.rows;
            for (; row < to && row < perf.count; row++) {
                const op = rows[row * 4 + 1], a = rows[row * 4 + 2], b = rows[row * 4 + 3];
                if (op === 1) { shown.add(a + 21); ui.keys.show(a + 21, true, b); showKey(a + 21, true, b); }
                else if (op === 2) { shown.delete(a + 21); ui.keys.show(a + 21, false); showKey(a + 21, false); }
                else if (op === 3) setPedal("sustain", a, false);
                else if (op === 4) setPedal("sostenuto", a, false);
                else if (op === 5) setPedal("soft", a, false);
            }
        };
        const startPerformance = () => {
            if (!Piano.available || App.playing) return;
            allOff();
            row = 0;
            App.playing = true; App.started = false;
            ui.perform.checked = true;
            Piano.play(perf.rows, 0.25);
            say(perf.title);
        };
        const stopPerformance = () => {
            if (!App.playing) return;
            App.playing = false;
            ui.perform.checked = false;
            Piano.stop();
            unshow(); ui.strings.allUp();
            for (const p of ["sustain", "sostenuto", "soft"]) setPedal(p, 0, false);
            say("Ready");
        };
        const togglePerformance = () => App.playing ? stopPerformance() : startPerformance();
        App.startPerformance = startPerformance; App.stopPerformance = stopPerformance;
        ui.perform.on("toggle", (e) => { if (e.on !== !!App.playing) togglePerformance(); UI.blur(); });
        /* }}} */

        /* {{{ What the audio thread reports */
        const blockMs = () => Piano.dsp ? Piano.dsp.bufferSize / Piano.dsp.sampleRate * 1000 : 5.33;
        App.cost = { sum: 0, n: 0, max: 0 };            // of the model, in ms per block, since it was last cleared
        Piano.onready = (info) => {
            App.ready = true;
            ui.latency.value = (Piano.latency * 1000).toFixed(1);
            console.log("[piano] ready: " + Piano.dsp.sampleRate + " Hz, blocks of " + Piano.dsp.bufferSize + " samples (" + blockMs().toFixed(2) + " ms), built in " +
                info.design.toFixed(0) + " ms, warmed up in " + info.warm.toFixed(0) + " ms (" + info.warmed + " blocks), latency " + (Piano.latency * 1000).toFixed(1) +
                " ms, clock of the audio thread: " + info.clock + ", MIDI inputs: " + (App.midiNames.length ? App.midiNames.join(", ") : "none") + (App.virtual ? " (and a virtual one)" : ""));
            say("Ready");
            if (process.argv.indexOf("--perform") !== -1) setTimeout(startPerformance, 400);
        };
        Piano.onreport = (m) => {
            ui.strings.input(m.levels);
            ui.voices.value = String(m.voices).padStart(2, " ");
            if (m.cpuMax > App.cost.max) App.cost.max = m.cpuMax;
            if (m.cpu > 0) { App.cost.sum += m.cpu; App.cost.n++; }
            // (the whole graph, as nidium measures it: the model, the reverb, the analyser)
            const load = Piano.dsp && typeof Piano.dsp.cpuLoad === "number" ? Piano.dsp.cpuLoad : m.cpu / blockMs();
            ui.cpu.value = String(Math.min(999, Math.round(load * 100))).padStart(3, " ");
            const an = Piano.analyser ? Piano.analyser.meters : null;
            if (an && typeof an.peakL === "number") ui.meter.setDb(an.peakL, an.peakR); else ui.meter.input(m.peakL, m.peakR);
            const others = m.resonators;
            ui.strings.status = m.voices || others ? (m.voices + (m.voices === 1 ? " key" : " keys") + (others ? "  ·  " + others + " in sympathy" : "")) : "";
            if (App.playing) {
                if (m.playing) { App.started = true; follow(m.row); ui.lcd.value = perf.title + "  " + Math.max(0, m.seconds).toFixed(0).padStart(2, "0") + "s"; }
                else if (App.started) { follow(perf.count); stopPerformance(); }
            }
        };
        /* }}} */

        /* {{{ The window: laid out for 1440x900 at least (a smaller one shows it smaller); the keyboard takes the width */
        const MINW = 1440, MINH = 880, PAD = 18, CHEEK = 34;
        let seenW = 0, seenH = 0;
        const fit = () => {
            const W = window.innerWidth, H = window.innerHeight;
            if (!(W > 0) || (W === seenW && H === seenH)) return;
            seenW = W; seenH = H;
            const k = Math.min(1, W / MINW, H / MINH), pw = W / k, ph = H / k;
            ui.page.style.width = pw; ui.page.style.height = ph;
            ui.page.scale = k; ui.page.originX = 0; ui.page.originY = 0;
            const inner = pw - 2 * PAD, kw = Math.max(12, Math.floor((inner - 2 * CHEEK) / 52));
            ui.keys.keyWidth = kw;
            ui.keys.keyHeight = Math.round(Math.max(96, Math.min(150, ph * 0.145)));
            ui.keybed.cheek = Math.floor((inner - 52 * kw) / 2);
            const left = (inner - 52 * kw) / 2;
            for (const el of [ui.harp, ui.strings]) { el.keysLeft = left; el.keysWidth = 52 * kw; }
            App.layout = { scale: k, keyWidth: kw, width: pw, height: ph };
        };
        fit();
        window.on("resize", fit);
        document.canvas.on("resize", fit);
        const size = arg("size");
        if (size && window.setSize) { const [w, h] = size.split("x").map(Number); if (w > 0 && h > 0) setTimeout(() => { window.setSize(w, h); fit(); }, 300); }
        /* }}} */

        loadPreset(+(arg("preset") || 0));
        ui.preset.index = App.preset;
        if (!Piano.available) say("No audio output");
    });
})();
