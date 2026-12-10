/*
    Piano: the instrument as the application sees it. The model (core.js) runs on the audio thread, in a
    custom source node; what it plays goes through the reverb and the analyser of nidium (native nodes):

        PianoCore (custom-source)  ->  fdn-reverb  ->  analyser  ->  target

    The main thread sends commands (keys, pedals, parameters, the performance) and gets a report 30 times per
    second while something sounds: how much each key moves, the level, what a block costs. A MIDI input is
    connected to the node itself: its messages reach the model on the audio thread, at their sample.

        Piano.start()                       -> true if there is a sound card
        Piano.noteOn(key, velocity), noteOff(key), pedal(0..1), sostenuto(0|1), soft(0|1), panic()
        Piano.set(name, value)              a parameter of the model (see P in core.js)
        Piano.play(rows), Piano.stop()      the sequencer
        Piano.onready, Piano.onreport(report), Piano.onmidi(event)
*/
(function() {
    "use strict";

    const Piano = globalThis.Piano = {
        available: false, ready: false, error: null,
        dsp: null, node: null, reverb: null, analyser: null,
        info: null,                 // what the audio thread said when the model was built
        report: null,               // its last report
        reports: 0,
        latency: 0,                 // seconds from a command to the loudspeaker
        underrunsAtStart: 0,
        onready: null, onreport: null, onmidi: null,
        midiInput: null
    };

    /* {{{ What runs on the audio thread: these two functions are sent as text, they see nothing of this file */
    function audioSetter(key, value, scope) {
        if (key === "boot") {
            try {
                const precise = typeof performance === "object" && performance && typeof performance.now === "function";
                const clock = precise ? () => performance.now() : Date.now;
                const t0 = clock();
                const make = (0, eval)("(" + value.source + ")");
                const piano = make(value.sampleRate, { clock });
                const t1 = clock();
                const warmed = value.warm ? piano.warm() : 0;
                scope.__piano = piano;
                scope.__pianoEvery = value.every;
                scope.__pianoCount = 0;
                scope.__pianoIdle = 0;
                scope.__pianoLevels = new Float32Array(88);
                this.send({ ready: true, latency: piano.latency, design: t1 - t0, warm: clock() - t1, warmed, clock: precise ? "performance.now" : "Date.now", temperaments: piano.temperaments });
            } catch (e) {
                this.send({ error: "piano: " + e + "\n" + (e && e.stack) });
            }
        } else if (key === "q") {
            const piano = scope.__piano;
            if (!piano) return;
            try {
                for (let i = 0; i < value.length; i++) piano.cmd(value[i]);
            } catch (e) {
                this.send({ error: "piano: " + e + "\n" + (e && e.stack) });
            }
        }
    }

    function audioProcessor(frames, scope) {
        const piano = scope.__piano;
        if (!piano) return;
        const l = frames.data[0], r = frames.data[1] || l, n = Math.min(frames.size, l.length);
        const midi = frames.midi;
        if (midi && midi.length) {
            for (let i = 0; i < midi.length; i++) {
                const d = midi[i].data;
                piano.midi(d[0] | 0, d[1] | 0, d[2] | 0, midi[i].offset | 0);
            }
        }
        piano.process(l, r, n);
        scope.__pianoCount += n;
        if (scope.__pianoCount >= scope.__pianoEvery) {
            scope.__pianoCount = 0;
            const m = piano.meter(scope.__pianoLevels);
            // (at rest, one report in eight: the main thread has nothing to draw)
            const busy = m.voices > 0 || m.resonators > 0 || m.playing || m.peakL > 1e-5 || m.peakR > 1e-5;
            if (busy) scope.__pianoIdle = 0;
            if (busy || scope.__pianoIdle++ < 2 || scope.__pianoIdle % 8 === 0) {
                m.levels = scope.__pianoLevels;
                m.busy = busy;
                this.send(m);
            }
        }
    }
    /* }}} */

    let pending = [];
    const flush = () => {
        if (!pending.length || !Piano.node) { pending = []; return; }
        const list = pending;
        pending = [];
        Piano.node.set("q", list);
    };
    const post = (c) => {
        if (!Piano.available) return;
        if (!pending.length) Promise.resolve().then(flush);
        pending.push(c);
    };

    /* Builds the graph and the model. options: sampleRate (48000), bufferSize (256), reports (per second, 30) */
    Piano.start = function(options) {
        options = options || {};
        if (Piano.available) return true;
        try {
            if (typeof Audio === "undefined" || typeof PianoCore !== "function") throw new Error("no audio in this build");
            const dsp = Audio.getContext(options.bufferSize || 256, 2, options.sampleRate || 48000);
            if (!dsp) throw new Error("no audio output");
            const node = dsp.createNode("custom-source", 0, 2);
            const reverb = dsp.createNode("fdn-reverb", 2, 2);
            const analyser = dsp.createNode("analyser", 2, 2);
            const out = dsp.createNode("target", 2, 0);
            for (let c = 0; c < 2; c++) {
                dsp.connect(node.output[c], reverb.input[c]);
                dsp.connect(reverb.output[c], analyser.input[c]);
                dsp.connect(analyser.output[c], out.input[c]);
            }
            node.addEventListener("message", (ev) => {
                const d = ev.data;
                if (!d) return;
                if (d.ready) {
                    Piano.ready = true;
                    Piano.info = d;
                    // The output, and the limiter of the model that looks ahead
                    Piano.latency = (typeof dsp.latency === "number" ? dsp.latency : 0) + d.latency / dsp.sampleRate;
                    Piano.underrunsAtStart = dsp.underruns | 0;
                    if (Piano.onready) Piano.onready(d);
                } else if (d.error) {
                    Piano.error = d.error;
                    console.log(d.error);
                } else {
                    Piano.report = d;
                    Piano.reports++;
                    if (Piano.onreport) Piano.onreport(d);
                }
            });
            node.assignSetter(audioSetter);
            node.assignProcessor(audioProcessor);
            node.set("boot", {
                source: String(PianoCore), sampleRate: dsp.sampleRate, warm: options.warm !== false,
                every: Math.round(dsp.sampleRate / (options.reports || 30))
            });
            node.play();
            Piano.dsp = dsp; Piano.node = node; Piano.reverb = reverb; Piano.analyser = analyser;
            Piano.available = true;
        } catch (e) {
            Piano.error = String(e);
            console.log("[piano] no sound: " + e);
            return false;
        }
        return true;
    };

    Piano.noteOn = (key, velocity) => post({ op: "on", key, vel: velocity });
    Piano.noteOff = (key) => post({ op: "off", key });
    Piano.hold = (key) => post({ op: "hold", key });
    Piano.pedal = (value) => post({ op: "pedal", value });
    Piano.sostenuto = (value) => post({ op: "sost", value });
    Piano.soft = (value) => post({ op: "soft", value });
    Piano.panic = () => post({ op: "panic" });
    Piano.set = (name, value) => post({ op: "set", name, value });
    Piano.play = (rows, delay) => { post({ op: "score", rows }); post({ op: "play", delay: delay || 0.05 }); };
    Piano.stop = () => post({ op: "stop" });

    /* The clicks the output made since the model was ready (the graph was late for a block) */
    Piano.underruns = () => Piano.dsp ? (Piano.dsp.underruns | 0) - Piano.underrunsAtStart : 0;

    /* {{{ MIDI */
    Piano.midiInputs = () => {
        try { return typeof MIDI === "object" && MIDI ? MIDI.inputs() : []; } catch (e) { return []; }
    };
    /* Opens an input (an id, a name or "virtual") and gives its messages to the model. Returns it, or null */
    Piano.openMidi = (id) => {
        Piano.closeMidi();
        if (typeof MIDI !== "object" || !MIDI || !Piano.node) return null;
        let input = null;
        try { input = MIDI.open(id); } catch (e) { input = null; }
        if (!input) return null;
        input.connect(Piano.node);
        input.addEventListener("message", (ev) => { if (Piano.onmidi) Piano.onmidi(ev); });
        Piano.midiInput = input;
        return input;
    };
    Piano.closeMidi = () => {
        if (Piano.midiInput) { try { Piano.midiInput.close(); } catch (e) {} }
        Piano.midiInput = null;
    };
    /* }}} */
})();
