/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Sound : procedural sound for the applications. Nothing is loaded : every sound is computed on the audio
    thread (voices, textures, effects, a mixer and a limiter), so a sound follows what the application does, by
    its parameters. The engine is native (AV/SoundEngine.cpp, the "sound-engine" node) : it gives the samples of
    SoundCore.js, which is the reference, and what plays without it or with Sound.native = false.

        const Sound = require("Sound");

        Sound.hit("impact", { intensity: 0.8, material: "metal", x: 3, y: 0, z: -2 });    // one shot
        Sound.ui("click");                                                                // the same, on the ui bus

        const engine = Sound.loop("engine", { type: "v8", rpm: 900 });                    // lasts until stop()
        engine.set({ rpm: 4200, load: 0.8, x: car.x, y: car.y, z: car.z });               // every frame if needed
        engine.stop(0.5);

        Sound.ambience("city-night");            // the place : loops and random events, cross faded
        Sound.score("tension", 0.6);             // generated music, the level (0 to 1) brings layers in
        Sound.listener({ x, y, z, fx, fy, fz }); // where the sounds with a position are heard from

    Every call is safe at any time : before start() (which the first call does), in a build without audio and
    when no device opens, they do nothing (Sound.available tells). The commands of a script are sent together
    when it ends, then run in order at the start of the next audio block.

    Names : Sound.names (hits, loops, ambiences, scores, patches, materials), filled once the engine runs.
    Positions are in the units of the application : Sound.listener({ unit: metersPerUnit }) scales them.
    A sound without position takes pan (-1 to 1). All take gain, rev (reverb send), bus ("sfx", "ui",
    "music", "amb").

    The arguments of the application --volume=<0 to 1> and --mute scale the volume of everything, whatever the
    application sets (nidium app.nml --volume=0.2) : for tests, and for whoever runs it next to someone.

    Timeline, for a sequence that is always the same :
        Sound.timeline([{ t: 1.5, c: { op: "hit", name: "boom" } }, ...]);
        Sound.sync(time);            // every frame : the cues play at their time, to the sample
*/

const Sound = module.exports = {};

let dsp = null, node = null, target = null;
let state = 0;                  // 0 not started, 1 running, -1 unavailable
let queue = [], scheduled = false, loopSeq = 1;
const listeners = [];
let volume = 1, muted = false, scale = 1, outputLatency = 0;
let native = false;             // which engine plays, once started

// --volume=0.2 and --mute, for any application
(function() {
    const argv = typeof process !== "undefined" && process.argv ? process.argv : [];
    for (let i = 0; i < argv.length; i++) {
        const a = String(argv[i]);
        if (a === "--mute") scale = 0;
        else if (a.startsWith("--volume=")) {
            const v = parseFloat(a.slice(9));
            if (v >= 0) scale = Math.min(scale, Math.min(1, v));
        }
    }
})();

Sound.available = false;
Sound.ready = false;            // the engine answered from the audio thread
Sound.names = { hits: [], loops: [], ambiences: [], scores: [], patches: [], materials: [] };
Sound.meter = null;             // the last report of the engine, see SoundCore meter()
Sound.error = null;
Sound.sampleRate = 0;
Sound.bufferSize = 0;
Sound.latency = 0;
/* The native engine plays, set before start(). false (or NIDIUM_JS_SOUND=1) : SoundCore.js does */
Sound.native = typeof SoundEngine !== "undefined" && !(typeof process !== "undefined" && process.env && process.env.NIDIUM_JS_SOUND);
/* SoundCore.js runs at half of the rate of the output, set before start(): by default where the JS isn't compiled */
Sound.half = require("OS").platform === "ios" || !!(typeof process !== "undefined" && process.env && process.env.NIDIUM_NO_JIT);

/* {{{ What runs SoundCore.js on the audio thread : these two functions are sent as text, they can't use anything from here */

function audioSetter(key, value, scope) {
    if (key === "boot") {
        try {
            const make = (0, eval)("(" + value.source + ")");
            const engine = make(value.sampleRate, value.options);
            engine.clock = Date.now;
            scope.__sound = engine;
            /* What is made of a block, after the last three samples of the one before */
            scope.__soundHalf = value.half ? { l: new Float32Array(value.half / 2 + 3), r: new Float32Array(value.half / 2 + 3) } : null;
            scope.__soundMeter = value.meter | 0;
            scope.__soundCount = 0;
            this.send({ ready: true, names: engine.names(), latency: engine.latency });
        } catch (e) {
            this.send({ error: "Sound : " + e + "\n" + (e && e.stack) });
        }
    } else if (key === "q") {
        const engine = scope.__sound;
        if (!engine) return;
        try {
            for (let i = 0; i < value.length; i++) engine.cmd(value[i]);
        } catch (e) {
            this.send({ error: "Sound : " + e + "\n" + (e && e.stack) });
        }
    } else if (key === "meter") {
        scope.__soundMeter = value | 0;
    }
}

function audioProcessor(frames, scope) {
    const engine = scope.__sound;
    if (!engine) return;
    try {
        const l = frames.data[0], r = frames.data[1] || l;
        const n = Math.min(frames.size, l.length);
        if (scope.__soundHalf) {
            /* The engine makes one sample in two, the ones between are read on the curve of the four around */
            const h = scope.__soundHalf, m = n >> 1, a = h.l, b = h.r;
            engine.process(a, b, m, 3);
            for (let i = 0, o = 0; i < m; i++, o += 2) {
                l[o] = a[i + 1]; l[o + 1] = 0.5625 * (a[i + 1] + a[i + 2]) - 0.0625 * (a[i] + a[i + 3]);
                r[o] = b[i + 1]; r[o + 1] = 0.5625 * (b[i + 1] + b[i + 2]) - 0.0625 * (b[i] + b[i + 3]);
            }
            for (let i = 0; i < 3; i++) { a[i] = a[m + i]; b[i] = b[m + i]; }
        } else {
            engine.process(l, r, n, 0);
        }
        if (scope.__soundMeter > 0) {
            scope.__soundCount += n;
            if (scope.__soundCount >= scope.__soundMeter) {
                scope.__soundCount = 0;
                this.send({ meter: engine.meter() });
            }
        }
    } catch (e) {
        // once : a broken engine would say it at every block
        scope.__sound = null;
        this.send({ error: "Sound : " + e + "\n" + (e && e.stack) });
    }
}

/* }}} */

function flush() {
    scheduled = false;
    if (state !== 1 || !queue.length) return;
    const q = queue;
    queue = [];
    try {
        if (native) node.send(q);
        else node.set("q", q);
    } catch (e) {
        Sound.error = String(e);
    }
}

function send(c) {
    if (state === 0) Sound.start();
    if (state !== 1) return;
    queue.push(c);
    if (!scheduled) {
        scheduled = true;
        Promise.resolve().then(flush);
    }
}

/*
    Opens the audio output and starts the engine. options :
        volume (1), voices (40), seed, meter (reports per second, 20; 0 for none),
        muteKey (a letter or a key code : the key that mutes and unmutes, none by default),
        bufferSize and sampleRate (those of the device by default)
    Returns false when there is no audio.
*/
Sound.start = function(options) {
    if (state !== 0) return state === 1;
    options = options || {};
    state = -1;
    if (typeof Audio === "undefined" || !Audio.getContext) return false;
    try {
        dsp = options.bufferSize || options.sampleRate ? Audio.getContext(options.bufferSize | 0, 2, options.sampleRate | 0) : Audio.getContext();
        if (!dsp) return false;
        native = Sound.native = !!Sound.native && typeof SoundEngine !== "undefined";
        node = dsp.createNode(native ? "sound-engine" : "custom-source", 0, 2);
        target = dsp.createNode("target", 2, 0);
        dsp.connect(node.output[0], target.input[0]);
        dsp.connect(node.output[1], target.input[1]);

        Sound.sampleRate = dsp.sampleRate;
        Sound.bufferSize = dsp.bufferSize;
        /* Without a compiler for the JS (iOS) SoundCore.js takes half of a core, all the time: at half of the rate, half of that */
        const share = !native && Sound.half && dsp.sampleRate >= 44100 && dsp.bufferSize % 2 === 0 ? 2 : 1;
        const perSecond = options.meter === undefined ? 20 : options.meter;

        node.addEventListener("message", (ev) => {
            const d = ev.data;
            if (!d) return;
            if (d.meter) {
                Sound.meter = d.meter;
                // a copy : a listener can remove itself
                const l = listeners.slice();
                for (let i = 0; i < l.length; i++) l[i](d.meter);
            } else if (d.ready) {
                Sound.ready = true;
                Sound.names = d.names;
                // seconds, from a command to the loudspeaker : the output, and the limiter that looks ahead
                Sound.latency = outputLatency = (typeof dsp.latency === "number" ? dsp.latency : 0) + d.latency * share / dsp.sampleRate;
                if (Sound.onready) Sound.onready();
            } else if (d.error) {
                Sound.error = d.error;
                console.log(d.error);
            }
        });
        const meter = perSecond > 0 ? Math.round(dsp.sampleRate / perSecond) : 0;
        if (native) {
            node.start({ voices: options.voices, seed: options.seed, meter: meter });
        } else {
            node.assignSetter(audioSetter);
            node.assignProcessor(audioProcessor);
            node.set("boot", {
                source: String(require("SoundCore")), sampleRate: dsp.sampleRate / share, half: share === 2 ? dsp.bufferSize : 0,
                options: { voices: options.voices, seed: options.seed }, meter: meter
            });
        }
        state = 1;
        Sound.available = true;
        Sound.volume(typeof options.volume === "number" ? options.volume : volume);
        node.play();
        if (options.muteKey) Sound.muteKey(options.muteKey);
    } catch (e) {
        Sound.error = String(e);
        state = -1;
        Sound.available = false;
        return false;
    }
    return true;
};

/* Stops every sound and the processing. start() can't be called again : the context has one engine */
Sound.suspend = function() { if (state === 1) { flush(); node.pause(); } };
Sound.resume = function() { if (state === 1) node.play(); };

/* {{{ Sounds */

/* A one shot sound. p : what the hit takes (intensity, material, size, note, dur...), and gain, pan, x y z, rev, bus */
Sound.hit = function(name, p) { send({ op: "hit", name: name, p: p || {} }); };

/* The same on the bus of the interface, which the effects don't duck */
Sound.ui = function(name, p) {
    p = p || {};
    p.bus = "ui";
    send({ op: "hit", name: name, p: p });
};

/*
    A sound that lasts. Returns a handle : set(p) changes its parameters (smoothed, so it can be called at
    each frame), stop(fade) ends it.
*/
Sound.loop = function(name, p) {
    const id = "l" + (loopSeq++);
    let alive = true;
    send({ op: "loop", id: id, name: name, p: p || {} });
    return {
        id: id, name: name,
        set(q) { if (alive) send({ op: "set", id: id, p: q }); return this; },
        stop(fade) { if (alive) { alive = false; send({ op: "stop", id: id, fade: fade }); } },
        get playing() { return alive; }
    };
};

/* A note of a patch : note is a MIDI number. p : vel, dur (seconds), ov (overrides of the patch), pan... */
Sound.note = function(patch, note, p) {
    p = p || {};
    send({ op: "note", patch: patch, note: note, vel: p.vel, dur: p.dur, ov: p.ov, p: p });
};

/* Replaces the ambience (null : none). p : level, fade (seconds) */
Sound.ambience = function(name, p) { send({ op: "amb", name: name || null, p: p || {} }); };

/* Starts a score (null : stops), or sets the level of the one that plays */
Sound.score = function(name, level, p) { send({ op: "score", name: name || null, level: level, p: p }); };

/* x y z, forward (fx fy fz), up (ux uy uz); unit, ref, rolloff, doppler */
Sound.listener = function(p) { send({ op: "listener", p: p }); };

/* A new patch, or another definition for one of the engine. See PATCH in SoundCore.js */
Sound.patch = function(name, def) { send({ op: "patch", name: name, def: def }); };

/* }}} */

/* {{{ Mix */

/* 0 to 1, applied after the limiter : the mix is the same at any volume */
Sound.volume = function(v) {
    volume = Math.max(0, Math.min(1, +v || 0));
    send({ op: "master", gain: muted ? 0 : volume * scale });
};
Sound.bus = function(name, gain) { send({ op: "bus", name: name, gain: Math.max(0, +gain) }); };
Sound.mute = function(on) { muted = on !== false; Sound.volume(volume); };
Object.defineProperty(Sound, "muted", { get: () => muted, enumerable: true });

/* The key (a letter or a key code) that mutes and unmutes : Sound.muteKey("M"), or the muteKey option of start() */
let muteKeyCode = 0;
Sound.muteKey = function(key) {
    const listen = muteKeyCode === 0;
    muteKeyCode = typeof key === "string" ? key.toUpperCase().charCodeAt(0) : key | 0;
    if (!listen || !muteKeyCode || typeof window === "undefined" || !window.on) return;
    window.on("keydown", (e) => {
        if (e.keyCode === muteKeyCode && !e.repeat && !e.ctrlKey && !e.altKey) Sound.mute(!muted);
    });
};
/* "reverb" (time, size, damp, mix), "delay" (time, fb, tone, mix), "chorus", "master" (threshold, ratio, ceiling...) */
Sound.fx = function(name, p) { send({ op: "fx", name: name, p: p }); };
Sound.stopAll = function(fade) { send({ op: "stopAll", fade: fade }); };
/* The same seed gives the same random choices (which note, when) from then on */
Sound.seed = function(n) { send({ op: "seed", seed: n | 0 }); };

/*
    fn(meter) at each report : { peak, rms, bands[16], voices, loops, blockMs, blockMaxMs, ... }.
    Returns a function that removes it.
*/
Sound.onmeter = function(fn) {
    listeners.push(fn);
    return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
};

/* }}} */

/* {{{ Timeline */

/* cues : [{ t: seconds, c: command }]. A command is what the functions above send, e.g. { op: "hit", name, p } */
Sound.timeline = function(cues) { send({ op: "cues", list: cues }); };

/*
    The time of the application, at each frame. The cues play from there at the rate of the audio clock; a
    difference over the tolerance (0.12 s : a seek, a jump) moves the timeline : what lasted at the new time
    (loops, ambience, held notes) starts again. playing false pauses : everything fades until the next sync().
    A cue is heard at its time : the timeline runs ahead of t by the latency of the output.
*/
Sound.sync = function(t, playing, tolerance) {
    send({ op: "sync", t: t + outputLatency, playing: playing !== false, tolerance: tolerance });
};

/* Helpers to write cues */
Sound.cue = {
    hit: (t, name, p) => ({ t: t, c: { op: "hit", name: name, p: p || {} } }),
    note: (t, patch, note, p) => ({ t: t, c: { op: "note", patch: patch, note: note, vel: p && p.vel, dur: p && p.dur, ov: p && p.ov, p: p || { bus: "music" } } }),
    score: (t, name, level) => ({ t: t, c: { op: "score", name: name, level: level } }),
    ambience: (t, name, p) => ({ t: t, c: { op: "amb", name: name, p: p || {} } }),
    loop: (t, id, name, p) => ({ t: t, c: { op: "loop", id: id, name: name, p: p || {} } }),
    set: (t, id, p) => ({ t: t, c: { op: "set", id: id, p: p } }),
    stop: (t, id, fade) => ({ t: t, c: { op: "stop", id: id, fade: fade } })
};

/* }}} */
