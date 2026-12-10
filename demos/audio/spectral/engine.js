/*
 * Spectral: the instrument as the application sees it. The engine (core.js) runs on the audio thread, inside a
 * custom source node; this is its remote control: commands go to it in one message per script, and it reports
 * about 94 times a second what it plays (the spectrum, the partials of the last voice, its level, what it costs).
 *
 *   Spectral.boot()                              // the audio context (256 frames at 48 kHz) and the node
 *   Spectral.noteOn(57, 0.8); Spectral.noteOff(57);
 *   Spectral.param("morph", 1, 4);               // a parameter, to a value, in 4 seconds
 *   Spectral.cmd({ op: "edit", index: 3, gain: -12 });   // any command of the engine, see core.js
 *   Spectral.on("report", (r) => ...)            // also "note", "param", "sound", "boot", "error"
 *
 * Everything the application does goes through these functions, and each one emits an event: what listens (the
 * panel, the view, the tests) never has to be told twice.
 */
"use strict";

const Spectral = (() => {
    const listeners = {};
    const S = {
        dsp: null, node: null, core: null, sampleRate: 48000, block: 256, hop: 128, ready: false, live: false, error: null, perf: false,
        // The parameters as they were last set from here, and the keys that are down
        values: {}, held: new Set(),
        // The last report, when it came, and how many did
        report: null, reportAt: 0, reports: 0,
        // The audio thread: the mean and the longest time of a block (microseconds) over the last second.
        // perf: its clock is performance.now() (else Date.now(), which counts milliseconds: only the mean tells something)
        cpu: 0, cpuMax: 0, sound: null,

        on(name, fn) { (listeners[name] || (listeners[name] = [])).push(fn); return S; },
        emit(name, data) { const l = listeners[name]; if (l) for (const fn of l) fn(data); },

        /*
         * options: { hop, voices, partials } for the engine, { block, sampleRate } for the context,
         * { offline: true } to run the engine here, driven by a timer (what happens without an audio device)
         */
        boot(options) {
            options = options || {};
            S.block = options.block || 256;
            S.hop = options.hop || 128;
            const defaults = SpectralCore(8000, { hop: 16, voices: 1, partials: 16 }).params;
            for (const name in defaults) S.values[name] = defaults[name][0];
            let dsp = null;
            if (!options.offline) {
                try { dsp = Audio.getContext(S.block, 2, options.sampleRate || 48000); } catch (e) { console.log("[spectral] no audio: " + e); }
            }
            const engineOptions = { hop: S.hop, voices: options.voices || 8, partials: options.partials || 2048 };
            if (dsp) {
                S.dsp = dsp;
                S.sampleRate = dsp.sampleRate || options.sampleRate || 48000;
                const node = S.node = dsp.createNode("custom-source", 0, 2), out = dsp.createNode("target", 2, 0);
                dsp.connect(node.output[0], out.input[0]);
                dsp.connect(node.output[1], out.input[1]);
                // (these two functions are copied to the audio thread as text: they see nothing of this file)
                node.assignSetter(function(key, value) {
                    if (key == "boot") {
                        const self = this, perf = typeof performance !== "undefined" && typeof performance.now === "function";
                        const engine = (0, eval)("(" + value.source + ")")(value.sampleRate, value.options);
                        engine.clock = perf ? () => performance.now() : () => Date.now();
                        this.engine = engine;
                        this.failed = false;
                        engine.onReport((r) => {
                            self.send({ row: r.row, parts: r.parts.subarray(0, r.count * 2), count: r.count, note: r.note, pos: r.pos, time: r.time, peakL: r.peakL, peakR: r.peakR,
                                reduction: r.reduction, voices: r.voices, partials: r.partials, cpu: r.cpu, cpuMax: r.cpuMax, perf });
                        });
                    } else if (key == "q" && this.engine) {
                        for (let i = 0; i < value.length; i++) this.engine.cmd(value[i]);
                    }
                });
                node.assignProcessor(function(frames) {
                    const l = frames.data[0], r = frames.data[1];
                    if (!this.engine || this.failed) { l.fill(0); r.fill(0); return; }
                    try {
                        this.engine.process(l, r, frames.size);
                    } catch (e) {
                        l.fill(0); r.fill(0);
                        this.failed = true;
                        this.send({ error: String(e && e.stack || e) });
                    }
                });
                node.addEventListener("message", (ev) => onReport(ev.data));
                node.set("boot", { source: String(SpectralCore), sampleRate: S.sampleRate, options: engineOptions });
                node.play();
                S.live = true;
            } else {
                // No device: the engine runs here, a block at a time, so the instrument still shows what it would play
                const core = S.core = SpectralCore(S.sampleRate, engineOptions), l = new Float32Array(S.block), r = new Float32Array(S.block);
                core.clock = () => performance.now();
                core.onReport((rep) => onReport({ row: rep.row.slice(), parts: rep.parts.slice(0, rep.count * 2), count: rep.count, note: rep.note, pos: rep.pos, time: rep.time, peakL: rep.peakL, peakR: rep.peakR,
                    reduction: rep.reduction, voices: rep.voices, partials: rep.partials, cpu: rep.cpu, cpuMax: rep.cpuMax, perf: true }));
                let owed = 0, last = performance.now();
                setInterval(() => {
                    const now = performance.now();
                    owed = Math.min(owed + (now - last) * S.sampleRate / 1000, S.block * 12);
                    last = now;
                    for (; owed >= S.block; owed -= S.block) core.process(l, r, S.block);
                }, 8);
            }
            S.ready = true;
            S.emit("boot", { live: S.live, sampleRate: S.sampleRate });
            return S;
        },

        // A command of the engine (core.js). They leave together, once the script that sent them is done
        cmd(c) {
            if (!S.ready) return;
            if (S.core) { S.core.cmd(c); return; }
            queue.push(c);
            if (pending) return;
            pending = true;
            Promise.resolve().then(flush);
        },
        // time: the seconds the change takes (its own smoothing when it's not given); at: when (see time())
        param(name, value, time, at) {
            if (!(name in S.values)) return;
            S.values[name] = value;
            const c = { op: "param", name, value };
            if (time !== undefined) c.time = time;
            if (at !== undefined) c.at = at;
            S.cmd(c);
            S.emit("param", { name, value, time: time || 0, at });
        },
        noteOn(note, vel, at) {
            S.held.add(note);
            S.cmd(at === undefined ? { op: "on", note, vel: vel === undefined ? 0.8 : vel } : { op: "on", note, vel, at });
            S.emit("note", { on: true, note, vel: vel === undefined ? 0.8 : vel, at });
        },
        noteOff(note, at) {
            S.held.delete(note);
            S.cmd(at === undefined ? { op: "off", note } : { op: "off", note, at });
            S.emit("note", { on: false, note, at });
        },
        allOff() {
            S.held.clear();
            S.cmd({ op: "off", note: -1 });
            S.emit("note", { on: false, note: -1 });
        },
        // An analysed sound (SpectralAnalysis.analyze()): the engine gets it, source 3 reads it
        setSound(analysis, name) {
            S.sound = { name: name || "", frames: analysis.frames, bins: analysis.bins, seconds: analysis.seconds, ms: analysis.ms };
            S.cmd(analysis);
            S.emit("sound", S.sound);
        },
        // The clock of the engine now, in seconds: what `at` is compared to
        time() {
            if (S.core) return S.core.now();
            return S.report ? S.report.time + (performance.now() - S.reportAt) / 1000 : 0;
        },
        // What a key pressed now takes to be heard, in milliseconds: the output of nidium, a block, half a frame of the engine
        latency() {
            // (dsp.latency is in seconds: what the graph keeps ready for the output, and the output of the system)
            const out = S.dsp && S.dsp.latency ? S.dsp.latency * 1000 : 0;
            return { output: out, engine: S.hop * 2 / S.sampleRate * 1000, total: out + S.hop * 2 / S.sampleRate * 1000 };
        }
    };

    const queue = [];
    let pending = false, sum = 0, count = 0, longest = 0;
    function flush() {
        pending = false;
        if (queue.length && S.node) S.node.set("q", queue.splice(0));
    }
    function onReport(r) {
        if (r.error) {
            S.error = r.error;
            console.log("[spectral] audio thread error: " + r.error);
            S.emit("error", r.error);
            return;
        }
        r.time /= S.sampleRate;
        S.report = r;
        S.reportAt = performance.now();
        S.reports++;
        S.perf = r.perf;
        // The engine gives milliseconds per block, by a clock that may only count milliseconds: the mean of a second
        sum += r.cpu; count++; longest = Math.max(longest, r.cpuMax);
        if (count >= 94) { S.cpu = sum / count * 1000; S.cpuMax = longest * 1000; sum = 0; count = 0; longest = 0; }
        S.emit("report", r);
    }
    return S;
})();
