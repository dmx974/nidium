/*
 * Spectral: the application. The panel (knobs of plugin-ui.js) and the keyboard drive the engine through
 * Spectral (engine.js); the view (view.js) shows what the audio thread reports; the mouse on the view grabs
 * partials, or draws a spectrum.
 *
 *   --offline          the engine runs on the main thread (what happens without an audio device)
 *   --no-perform       don't play the performance at start
 *   --preset=<n>       start with a preset
 *   --view=yaw,pitch,distance    the camera
 *   --stats            a line per second: frames, audio thread, reports
 *   --js-analysis      the transforms of the analysis in JS, not on the GPU
 *   --block=256        the block of the audio context (128)
 *   --midi=<n|name>    the MIDI input (the first one), --no-midi, --midi-delay=<ms> (what nidium waits before a key plays)
 *   --file=<wav>       a WAV file of the directory of the demo, as a fourth sound to resynthesise
 *   --notes=45,52,57   keys held from the start; --draw: the drawing mode; --edit=4:-18:0,9:10:60: partials edited
 *   --selftest         see selftest.js
 */
"use strict";

const SpectralApp = {
    listeners: {},
    on(name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn); },
    emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); },
    // The knobs: id, the parameter of the engine is the same name; what the knob shows is the value times this
    SCALE: { attack: 1000, release: 1000 },
    KNOBS: ["srcA", "srcB", "morph", "vowel", "formant", "vibrato", "partials", "unison", "detune", "spread", "inharm", "tilt", "decay", "position", "speed", "blur", "smear",
        "attack", "release", "space", "size", "gain"],
    // What a preset changes, from the defaults of the engine (sound: the one that is analysed)
    PRESETS: [
        ["Voice to bell", { srcA: 0, srcB: 1, morph: 0, space: 0.3, size: 3.2 }],
        ["Glass choir", { srcA: 0, srcB: 2, morph: 0.3, unison: 4, detune: 14, spread: 1, vowel: 3, attack: 0.35, release: 1.6, space: 0.5, size: 5 }],
        ["Struck metal", { srcA: 1, srcB: 0, morph: 0, partials: 384, inharm: 0.8, decay: 2.2, attack: 0.001, release: 2.5, space: 0.4, size: 4 }],
        ["Frozen phrase", { srcA: 3, srcB: 0, morph: 0, sound: 0, partials: 1023, freeze: 1, position: 0.31, blur: 3, smear: 0.6, vibrato: 0, space: 0.45, size: 5 }],
        ["Slow motion", { srcA: 3, srcB: 0, morph: 0, sound: 0, partials: 1023, speed: 0.25, vibrato: 0, space: 0.3 }],
        ["Drawn spectrum", { srcA: 2, srcB: 0, morph: 0, partials: 256, unison: 2, detune: 9, attack: 0.08, release: 0.8 }],
        ["Smeared drums", { srcA: 3, srcB: 1, morph: 0, sound: 2, partials: 1023, speed: 0.5, blur: 10, smear: 0.85, vibrato: 0, space: 0.35 }],
        // (256 harmonics, each one 8 times: under A1 all of them can be heard)
        ["Swarm of 2048", { srcA: 2, srcB: 0, morph: 0, partials: 2048, unison: 8, detune: 26, spread: 1, attack: 0.6, release: 2.5, space: 0.4, size: 6 }]
    ]
};

window.addEventListener("ready", () => {
    const App = SpectralApp, V = SpectralView, $ = (id) => document.getElementById(id), root = document.canvas;
    const arg = (name, def) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : def; };
    const has = (name) => process.argv.indexOf("--" + name) != -1;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const stage = $("stage"), info = $("info"), hint = $("hint");
    const ui = { keys: $("keys"), meter: $("meter"), presets: $("presets"), perform: $("perform"), hold: $("hold"), draw: $("draw"), clear: $("clear"), freeze: $("freeze"), sound: $("sound"),
        voices: $("rVoices"), parts: $("rParts"), cpu: $("rCpu"), lat: $("rLat"), fps: $("rFps") };
    for (const id of App.KNOBS) ui[id] = $(id);
    // The knobs that choose show names
    const named = (k, names) => { k.format = (v) => names[clamp(Math.round(v), 0, names.length - 1)]; };
    named(ui.srcA, ["VOICE", "BELL", "DRAWN", "SOUND"]); named(ui.srcB, ["VOICE", "BELL", "DRAWN", "SOUND"]); named(ui.sound, ["PHRASE", "BELL", "DRUMS", "FILE"]);
    ui.vowel.format = (v) => { const i = clamp(Math.floor(v + 0.02), 0, 4), u = v - i; return u < 0.05 ? "AEIOU"[i] : "AEIOU"[i] + "\u2192" + "AEIOU"[Math.min(4, i + 1)]; };

    /* ------------------------------------------------------------------------------------------- The view */
    let W = 800, H = 400;
    const canvas = new Canvas(W, H);
    Object.assign(canvas, { position: "relative", left: 0, top: 0 });
    stage.add(canvas);
    canvas.sendToBack();
    const gl = canvas.getContext("webgl2", { antialias: true, pixelRatio: window.devicePixelRatio || 1 });
    if (!gl) { console.log("[spectral] WebGL 2 is needed"); hint.textContent = "WebGL 2 is needed"; return; }
    const view = new SpectralView(gl);
    if (view.failed) { console.log("[spectral] the view could not be set up"); return; }
    const cam = arg("view", "").split(",").map(Number);
    if (cam.length >= 3) Object.assign(view.goal, { yaw: cam[0], pitch: cam[1], dist: cam[2] }), Object.assign(view.cam, view.goal);

    /* ------------------------------------------------------------------------------------------- The engine */
    Spectral.boot({ offline: has("offline"), block: parseInt(arg("block", "0")) || undefined, midi: has("no-midi") ? false : arg("midi", "") ? (/^\d+$/.test(arg("midi", "")) ? +arg("midi", "") : arg("midi", "")) : has("selftest") ? "virtual" : undefined,
        midiDelay: arg("midi-delay", "") ? parseFloat(arg("midi-delay", "")) / 1000 : undefined });
    view.rowRate = Spectral.sampleRate / (Spectral.hop * Math.max(1, Math.round(512 / Spectral.hop)));
    const rows = [];
    let lastReport = 0, latest = null;
    Spectral.on("report", (r) => {
        rows.push(r.row);
        if (rows.length > 64) rows.shift();
        latest = r;
        lastReport = performance.now();
        ui.meter.input(r.peakL, r.peakR);
        wake();
    });
    console.log("[spectral] " + (Spectral.live ? "audio thread, " + Spectral.block + " frames at " + Spectral.sampleRate + " Hz, latency " + Spectral.latency().total.toFixed(1) + " ms (output " +
        Spectral.latency().output.toFixed(1) + ")" + (Spectral.output ? ", output " + JSON.stringify(Spectral.output) : "") + (Spectral.midi ? ", MIDI input: " + Spectral.midiName : "") :
        "no audio device: the engine runs on the main thread"));

    // The sounds that can be resynthesised: computed and analysed when they are first asked for
    const sounds = {}, names = SpectralAnalysis.names.slice();
    // --file=<a WAV in the directory of the demo>: a fourth one (its first 20 seconds, both channels as one)
    let file = null;
    if (arg("file", "")) {
        try {
            file = SpectralAnalysis.wav(File.readSync(arg("file", "")));
            if (!file) console.log("[spectral] " + arg("file", "") + " is not a WAV file of 8 to 32 bits");
        } catch (e) { console.log("[spectral] " + arg("file", "") + " can't be read (an application only reads the files of its directory): " + e); }
        if (file) { names.push("file"); if (file.pcm.length > file.rate * 20) file.pcm = file.pcm.subarray(0, file.rate * 20); ui.sound.max = 3; }
    }
    function sound(index) {
        const name = names[clamp(Math.round(index), 0, names.length - 1)];
        if (!sounds[name]) {
            const rate = name == "file" ? file.rate : Spectral.sampleRate;
            const t0 = performance.now(), pcm = name == "file" ? file.pcm : SpectralAnalysis.sound(name, rate), t1 = performance.now();
            // (its transforms are computed by the GPU, see gpu.js; --js-analysis keeps them in JS)
            let gpu = false;
            // (a frame every 256 samples, every 512 for more than 6 seconds: 26 bytes per partial of each frame go to the audio thread)
            sounds[name] = SpectralAnalysis.analyze(pcm, rate, { hop: pcm.length > rate * 6 ? 512 : 256, stft: has("js-analysis") ? null : (p, rate, n, hop) => { const st = SpectralGPU.stft(gl, p, rate, n, hop); gpu = !!st; return st; } });
            console.log("[spectral] " + name + ": " + (pcm.length / rate).toFixed(1) + " s " + (name == "file" ? "at " + rate + " Hz read in " : "made in ") + (t1 - t0).toFixed(0) + " ms, analysed in " + sounds[name].ms.toFixed(0) + " ms (" +
                sounds[name].frames + " frames of " + sounds[name].bins + " partials, the transforms in " + sounds[name].msStft.toFixed(0) + " ms " + (gpu ? "on the GPU" : "in JS") + ")");
        }
        if (!Spectral.sound || Spectral.sound.name != name) Spectral.setSound(sounds[name], name);
        if (Math.round(ui.sound.value) != names.indexOf(name)) ui.sound.value = names.indexOf(name);
        return sounds[name];
    }

    /* ------------------------------------------------------------------------------------------- The panel */
    const ramps = {};
    let fromPanel = false;
    for (const id of App.KNOBS) {
        const k = ui[id], scale = App.SCALE[id] || 1;
        k.on("input", (e) => { fromPanel = true; Spectral.param(id, e.value / scale); fromPanel = false; App.emit("touch", { id }); });
    }
    ui.freeze.on("toggle", (e) => { fromPanel = true; Spectral.param("freeze", e.on ? 1 : 0); fromPanel = false; App.emit("touch", { id: "freeze" }); });
    ui.sound.on("input", (e) => { sound(e.value); App.emit("touch", { id: "sound" }); });
    // What is set from elsewhere (a preset, the performance) is shown by the knobs: at once, or along the time it takes
    Spectral.on("param", (e) => {
        if ((e.name == "srcA" || e.name == "srcB") && Math.round(e.value) == 3 && !Spectral.sound) sound(ui.sound.value);
        if (e.name == "unison" || e.name == "srcA" || e.name == "srcB" || e.name == "morph") view.group = group();
        if (fromPanel) return;
        if (e.name == "freeze") { ui.freeze.checked = e.value > 0.5; return; }
        const k = ui[e.name], scale = App.SCALE[e.name] || 1;
        if (!k) return;
        const wait = e.at !== undefined ? Math.max(0, (e.at - Spectral.time()) * 1000) : 0;
        if (e.time > 0.05 || wait > 30) ramps[e.name] = { from: NaN, to: e.value * scale, t0: performance.now() + wait, ms: Math.max(1, e.time * 1000) };
        else { delete ramps[e.name]; k.value = e.value * scale; }
        wake();
    });
    // The partials that are one for the user: the copies of a unison (a sound has one partial per bin)
    function group() {
        const v = Spectral.values, alone = (Math.round(v.srcA) == 3 && v.morph <= 0) || (Math.round(v.srcB) == 3 && v.morph >= 1);
        return alone ? 1 : clamp(Math.round(v.unison), 1, 8);
    }

    function preset(i) {
        const [name, values] = App.PRESETS[i], defaults = SpectralCore(8000, { hop: 16, voices: 1, partials: 16 }).params;
        clearEdits();
        if (values.sound !== undefined || values.srcA == 3 || values.srcB == 3) sound(values.sound || 0);
        for (const p in defaults) if (p != "gain" && p != "bend") Spectral.param(p, p in values ? values[p] : defaults[p][0], 0);
        ui.presets.index = i;
        App.presetIndex = i;
        App.emit("preset", { index: i, name });
    }
    ui.presets.presets = App.PRESETS.map((p) => p[0]);
    ui.presets.on("preset", (e) => { preset(e.index); App.emit("touch", { id: "presets" }); });

    // The keyboard. Hold: a key stays down until it's pressed again
    let fromKeys = false;
    ui.keys.on("noteon", (e) => {
        fromKeys = true;
        if (ui.hold.checked && Spectral.held.has(e.note)) { Spectral.noteOff(e.note); latched.delete(e.note); ui.keys.show(e.note, false); }
        else { Spectral.noteOn(e.note, e.velocity); if (ui.hold.checked) latched.add(e.note); }
        fromKeys = false;
        App.emit("touch", { id: "keys" });
    });
    ui.keys.on("noteoff", (e) => {
        if (ui.hold.checked) { if (latched.has(e.note)) ui.keys.show(e.note, true); return; }
        fromKeys = true; Spectral.noteOff(e.note); fromKeys = false;
    });
    const latched = new Set();
    ui.hold.on("toggle", (e) => { if (!e.on) { for (const n of latched) { Spectral.noteOff(n); ui.keys.show(n, false); } latched.clear(); } });
    Spectral.on("note", (e) => {
        if (fromKeys) return;
        if (e.midi && e.on) App.emit("touch", { what: "midi" });
        if (e.note < 0) { for (let n = 0; n < 128; n++) ui.keys.show(n, false); return; }
        const wait = e.at !== undefined ? Math.max(0, (e.at - Spectral.time()) * 1000) : 0;
        if (wait > 15) setTimeout(() => ui.keys.show(e.note, e.on, e.vel), wait); else ui.keys.show(e.note, e.on, e.vel);
    });

    /* ------------------------------------------------------------------------------------------- Partials and drawing */
    // What the user did to each partial: a gain in dB and a detune in cents
    const editGain = new Float32Array(2048), editTune = new Float32Array(2048), curve = new Float32Array(V.CURVE);
    function clearEdits() {
        if (view.edited.some((e) => e)) { editGain.fill(0); editTune.fill(0); view.edited.fill(0); view.beamsDirty = true; Spectral.cmd({ op: "edits" }); }
        App.emit("edit", { index: -1 });
    }
    function edit(index, gain, tune) {
        const U = group(), first = Math.floor(index / U) * U;
        gain = clamp(gain, -60, 24); tune = clamp(tune, -1200, 1200);
        for (let k = first; k < first + U && k < 2048; k++) {
            editGain[k] = gain; editTune[k] = tune;
            view.edited[k] = Math.abs(gain) > 0.05 || Math.abs(tune) > 0.5 ? 1 : 0;
            Spectral.cmd({ op: "edit", index: k, gain, tune });
        }
        view.beamsDirty = true;
        App.emit("edit", { index: first, gain, tune });
    }
    // The spectrum to start from when one is drawn: three hills on a slope
    function defaultCurve() {
        for (let i = 0; i < V.CURVE; i++) {
            const x = i / (V.CURVE - 1), hill = (c, w) => Math.exp(-((x - c) * (x - c)) / (w * w));
            const db = -14 - 46 * x + 16 * hill(0.36, 0.05) + 20 * hill(0.56, 0.035) + 14 * hill(0.72, 0.03);
            curve[i] = Math.pow(10, db / 20);
        }
    }
    let curveDirty = false;
    function setCurve(data) {
        if (data) curve.set(data);
        Spectral.cmd({ op: "curve", data: curve });
        view.setCurve(curve);
        curveDirty = false;
        App.emit("curve", {});
    }
    // A stroke of the mouse on the plane: the levels between the last point and this one
    function stroke(d, x, y) {
        const p = view.onPlane(x, y);
        if (!p) return;
        const i = clamp((p[0] - V.X0) / V.XW, 0, 1) * (V.CURVE - 1), level = p[1] <= 0.004 ? 1e-7 : Math.pow(10, V.dbOfY(Math.min(V.HY, p[1])) / 20);
        const from = d.last ? d.last : [i, level], a = Math.round(Math.min(from[0], i)), b = Math.round(Math.max(from[0], i));
        for (let k = a; k <= b; k++) {
            const u = b == a ? 1 : (k - from[0]) / (i - from[0]);
            curve[k] = from[1] + (level - from[1]) * clamp(u, 0, 1);
        }
        d.last = [i, level];
        curveDirty = true;
        view.setCurve(curve);
    }
    ui.draw.on("toggle", (e) => {
        if (e.on) {
            // What is drawn has to be heard: it becomes the source the morph is nearer to
            const v = Spectral.values;
            if (Math.round(v.srcA) != 2 && Math.round(v.srcB) != 2) Spectral.param(v.morph < 0.5 ? "srcA" : "srcB", 2, 0);
            view.setCurve(curve);
        } else if (Math.round(Spectral.values.srcA) != 2 && Math.round(Spectral.values.srcB) != 2) view.setCurve(null);
        hint.textContent = e.on ? "Draw the spectrum on the plane: a level for each frequency, from 20 Hz to 20 kHz. It is what the harmonics of each key follow."
            : "Grab the head of a partial and pull it: up and down is its level, sideways its pitch. Drag the scene to turn it, the wheel zooms.";
        wake();
    });
    ui.clear.on("toggle", (e) => { if (e.on) { clearEdits(); defaultCurve(); setCurve(); wake(); } });
    Spectral.on("param", (e) => {
        if (e.name != "srcA" && e.name != "srcB") return;
        const shown = Math.round(Spectral.values.srcA) == 2 || Math.round(Spectral.values.srcB) == 2 || ui.draw.checked;
        if (shown != !!view.curve) view.setCurve(shown ? curve : null);
    });

    function describe(k) {
        if (k < 0 || k >= view.count) return "";
        const f = view.parts[k * 2], a = view.parts[k * 2 + 1], U = group();
        let s = "partial " + (Math.floor(k / U) + 1) + (U > 1 ? " (" + U + " in unison)" : "") + "    " + (f < 1000 ? f.toFixed(1) + " Hz" : (f / 1000).toFixed(3) + " kHz") + "    " + (a > 1e-6 ? (20 * Math.log10(a)).toFixed(1) : "-inf") + " dB";
        if (view.edited[k]) s += "    edited " + (editGain[k] >= 0 ? "+" : "") + editGain[k].toFixed(1) + " dB, " + (editTune[k] >= 0 ? "+" : "") + editTune[k].toFixed(0) + " cents (double click: undo)";
        return s;
    }
    let drag = null, infoText = "";
    const setInfo = (s) => { if (s != infoText) { infoText = s; info.textContent = s; } };
    // The place of the mouse on the view, or null when it's somewhere else
    function local(e) {
        const d = stage.getDimensions();
        const x = e.x - d.aleft, y = e.y - d.atop;
        return x >= 0 && y >= 0 && x < W && y < H ? [x, y] : null;
    }
    const onStage = (c) => { for (let n = 0; c && n < 8; n++, c = c.getParent()) if (c === stage) return true; return false; };
    root.addEventListener("mousedown", (e) => {
        if (!onStage(e.target) || e.which != 1) return;
        const p = local(e);
        if (!p) return;
        wake();
        App.emit("touch", { id: "view" });
        if (ui.draw.checked) { drag = { mode: "draw", last: null }; stroke(drag, p[0], p[1]); return; }
        const k = view.pick(p[0], p[1]);
        if (k >= 0) {
            const on = view.onPlane(p[0], p[1]);
            drag = { mode: "partial", index: k, x: p[0], y0: on ? on[1] : 0, x0: on ? on[0] : 0, gain: editGain[k], tune: editTune[k], wide: false };
            view.grabbed = k; view.beamsDirty = true;
            setInfo(describe(k));
        } else drag = { mode: "orbit", x: e.x, y: e.y };
    });
    root.addEventListener("mousemove", (e) => {
        const d = stage.getDimensions(), x = e.x - d.aleft, y = e.y - d.atop;
        if (!drag) {
            // The partial under the mouse lights up
            const k = !ui.draw.checked && x >= 0 && y >= 0 && x < W && y < H && onStage(e.target) ? view.pick(x, y) : -1;
            if (k != view.hover) { view.hover = k; view.beamsDirty = true; setInfo(describe(k)); wake(); }
            return;
        }
        wake();
        if (drag.mode == "orbit") { view.orbit(e.x - drag.x, e.y - drag.y); drag.x = e.x; drag.y = e.y; }
        else if (drag.mode == "draw") stroke(drag, x, y);
        else {
            const on = view.onPlane(x, y);
            if (!on) return;
            // Up and down is the level. Sideways is the pitch, once the mouse went 12 pixels aside
            if (Math.abs(x - drag.x) > 12) drag.wide = true;
            const gain = drag.gain + (V.dbOfY(clamp(on[1], 0, V.HY)) - V.dbOfY(clamp(drag.y0, 0, V.HY)));
            const tune = drag.wide ? drag.tune + 1200 * Math.log2(V.freqOf(on[0]) / V.freqOf(drag.x0)) : drag.tune;
            edit(drag.index, gain, tune);
            setInfo(describe(drag.index));
        }
    });
    root.addEventListener("mouseup", () => {
        if (!drag) return;
        if (drag.mode == "draw" && curveDirty) setCurve();
        if (drag.mode == "partial") { view.grabbed = -1; view.beamsDirty = true; }
        drag = null;
        wake();
    });
    root.addEventListener("dblclick", (e) => {
        const p = onStage(e.target) ? local(e) : null, k = p && !ui.draw.checked ? view.pick(p[0], p[1]) : -1;
        if (k >= 0 && view.edited[k]) { edit(k, 0, 0); setInfo(describe(k)); wake(); }
    });
    window.addEventListener("wheel", (e) => {
        const p = local(e);
        if (!p) return;
        view.zoom(clamp(e.yrel || 0, -256, 256));
        wake();
    });
    root.on("resize", () => wake());

    /* ------------------------------------------------------------------------------------------- Frames */
    let running = false, frames = 0, second = performance.now(), fps = 0, longest = 0, lastFrame = 0, shownStats = "";
    function frame() {
        if (!running) return;
        const now = performance.now();
        if (lastFrame) longest = Math.max(longest, now - lastFrame);
        lastFrame = now;
        const d = stage.getDimensions(), w = Math.round(d.width), h = Math.round(d.height);
        if (w > 0 && h > 0 && (w != W || h != H)) { W = w; H = h; canvas.width = W; canvas.height = H; App.emit("resize", { w: W, h: H }); }
        view.resize(W, H);
        // The knobs that follow a change made over a time
        let busy = false;
        for (const name in ramps) {
            const r = ramps[name], k = ui[name];
            if (now < r.t0) { busy = true; continue; }
            if (!(r.from === r.from)) r.from = k.value;
            const u = Math.min(1, (now - r.t0) / r.ms);
            k.value = r.from + (r.to - r.from) * u;
            if (u >= 1) delete ramps[name]; else busy = true;
        }
        // (the position knob shows where the last voice is in the sound)
        if (latest) {
            ui.position.live = latest.pos >= 0 ? latest.pos : NaN;
            for (let i = 0; i < rows.length; i++) view.pushRow(rows[i]);
            rows.length = 0;
            view.setParts(latest.parts, latest.count);
            if (drag && drag.mode == "partial") setInfo(describe(drag.index)); else if (view.hover >= 0) setInfo(describe(view.hover));
            latest = null;
        }
        if (curveDirty && drag && drag.mode == "draw") setCurve();
        const moving = view.update(now);
        view.render();
        frames++;
        if (now - second >= 1000) {
            fps = frames * 1000 / (now - second);
            const r = Spectral.report, budget = Spectral.block / Spectral.sampleRate * 1e6;
            ui.voices.value = String(r ? r.voices : 0);
            ui.parts.value = String(r ? r.partials : 0);
            ui.cpu.value = Spectral.reports ? Spectral.cpu.toFixed(0) + " us " + (Spectral.cpu / budget * 100).toFixed(1) + "%" : "-";
            ui.lat.value = Spectral.live ? Spectral.latency().total.toFixed(0) + " ms" : "-";
            ui.fps.value = fps.toFixed(0) + " fps";
            App.fps = fps;
            App.emit("second", { fps, longest, cpu: Spectral.cpu, cpuMax: Spectral.cpuMax });
            if (has("stats")) console.log("[spectral] " + fps.toFixed(1) + " fps, longest frame " + longest.toFixed(1) + " ms, audio thread " + Spectral.cpu.toFixed(0) + " us per block (longest " + Spectral.cpuMax.toFixed(0) +
                ", clock " + (Spectral.perf ? "performance.now" : "Date.now") + "), " + (r ? r.voices + " voices, " + r.partials + " partials" : "no report") + ", " + Spectral.reports + " reports" + (Spectral.dsp && Spectral.dsp.underruns !== undefined ? ", " + Spectral.dsp.underruns + " underruns" : ""));
            frames = 0; second = now; longest = 0;
        }
        // At rest: nothing was reported for half a second (the engine stops 5 s after the last sound), nothing moves
        if (!moving && !busy && !drag && now - lastReport > 500 && now - woke > 500) {
            running = false; lastFrame = 0;
            ui.fps.value = "at rest";
            App.emit("rest", {});
            return;
        }
        requestAnimationFrame(frame);
    }
    let woke = 0;
    function wake() {
        woke = performance.now();
        if (running) return;
        running = true; frames = 0; second = woke; longest = 0;
        requestAnimationFrame(frame);
    }

    Object.assign(App, { view, ui, canvas, stage, wake, preset, sound, edit, clearEdits, setCurve, curve, editGain, editTune, group, describe, size: () => [W, H], running: () => running, fps: 0 });
    defaultCurve();
    setCurve();
    view.setCurve(null);
    preset(clamp(parseInt(arg("preset", "0")) || 0, 0, App.PRESETS.length - 1));
    wake();
    // The phrase is analysed now: the performance needs it, and the audio thread gets it (25 MB) before it plays
    setTimeout(() => sound(0), 150);
    // --notes=45,52,57: keys held from the start (for pictures)
    if (arg("notes", "")) setTimeout(() => { ui.hold.checked = true; arg("notes", "").split(",").forEach((n) => { Spectral.noteOn(+n, 0.8); latched.add(+n); }); }, 400);
    if (has("draw")) setTimeout(() => ui.draw.set_(true), 500);
    // --edit=4:-18:0,9:10:60: partials edited from the start (number, dB, cents), the last one as under the mouse
    if (arg("edit", "")) setTimeout(() => arg("edit", "").split(",").forEach((e) => { const [k, g, t] = e.split(":").map(Number), i = (k - 1) * group(); edit(i, g, t || 0); view.hover = i; view.beamsDirty = true; setInfo(describe(i)); }), 1500);
    App.emit("boot", {});
});
