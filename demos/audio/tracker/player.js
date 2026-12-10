/*
 * The replayer on the audio thread, and what the interface knows of it.
 *
 * TrackerCore and the formats (engine/*.js) are sent as text to a custom-source node, which mixes the module block
 * by block. The same functions run here, on the main thread, to read the file: the interface shows and edits its
 * own copy of the song, and each change is sent to the audio thread (a cell, a pattern, a sample), which never
 * waits for anything. The audio thread reads no file and builds no sample: it gets the song ready, its samples
 * in parts of 256 kB sent one every few milliseconds, so the work of a block stays the mix.
 *
 * After each block the audio thread reports the rows that started in it (with their frame), the state of each
 * channel and its last samples. The graph is computed ahead of what is heard (dsp.latency): the reports wait in a
 * queue, and the interface reads the one that is heard now, so the cursor, the scopes and the meters move with
 * the sound and not 40 ms before it.
 *
 *     custom-source (the replayer) -> analyser (spectrum, meters) -> target
 */
"use strict";

(function() {

/* {{{ The audio thread: these two functions cross as text and see nothing outside themselves */

function audioSetter(key, value) {
    if (key === "boot") {
        const run = (0, eval);
        const core = run("(" + value.core + ")")(value.sampleRate);
        for (const f of value.formats) run("(" + f + ")")(core);
        this.core = core;
        this.sr = value.sampleRate;
        this.serial = 0;
        this.failed = 0;
        this.arrays = new Map();        // the arrays that are arriving, by key
        // the longest block and the longest batch of messages since they were last asked (peek), in ms
        this.now = typeof performance !== "undefined" && performance.now ? () => performance.now() : () => Date.now();
        this.worstBlock = 0;
        this.worstSet = 0;
        this.ch = new Float32Array(0);
        this.scope = new Float32Array(0);
        this.points = 0;
        this.step = 1;
        return;
    }
    const core = this.core;
    if (key !== "q" || !core) return;
    const t0 = this.now();
    for (const c of value) {
        try {
            const song = core.song;
            switch (c.op) {
                // A song arrives in pieces, so that no block waits for it: "begin" (what plays stops), the arrays
                // of its samples by parts ("part"), then the song itself ("song"), which names them by their key
                case "begin":
                    core.stop();
                    this.arrays.clear();
                    break;
                case "part": {
                    let a = this.arrays.get(c.key);
                    if (!a) this.arrays.set(c.key, a = new Float32Array(c.length));
                    a.set(c.data, c.at);
                    break;
                }
                case "song": {
                    const s = c.song;
                    for (const x of s.samples) if (x) x.data = this.arrays.get(x.data);
                    this.arrays.clear();
                    core.adopt(s);
                    for (const n in c.options) core[n] = c.options[n];
                    const N = s.channels;
                    // 512 frames of each channel, the last ones: 256 points, or 128 when there are many channels
                    this.step = N > 16 ? 6 : 3;
                    this.points = N > 16 ? 128 : 256;
                    this.ch = new Float32Array(N * 4);
                    this.scope = new Float32Array(N * this.points);
                    this.serial = c.serial;
                    this.failed = 0;
                    core.events.length = 0;
                    this.send({ loaded: c.serial, channels: N });
                    break;
                }
                case "play": if (c.serial === this.serial) core.play(c.pos, c.row, c.mode); break;
                case "stop": core.stop(); break;
                case "set": core[c.name] = c.value; break;
                case "mute": if (core.voices[c.ch]) core.voices[c.ch].mute = c.on; break;
                case "cells": if (song && c.serial === this.serial) song.patterns[c.pattern].data.set(c.data, c.at); break;
                case "pattern":
                    if (!song || c.serial !== this.serial) break;
                    while (song.patterns.length <= c.pattern) song.patterns.push({ rows: 64, data: new Uint8Array(64 * song.channels * 5) });
                    song.patterns[c.pattern] = { rows: c.rows, data: c.data };
                    break;
                case "orders": {
                    if (!song || c.serial !== this.serial) break;
                    // the player keeps the list: it's made again, where it was
                    const p = core.player, at = [p.pos, p.row], playing = core.playing, mode = core.mode, mutes = core.voices.map((v) => v.mute);
                    song.orders = c.orders;
                    core.use(song);
                    core.voices.forEach((v, i) => { v.mute = mutes[i]; });
                    if (playing) core.play(Math.min(at[0], c.orders.length - 1), at[1], mode);
                    break;
                }
                case "sample": {
                    if (!song || c.serial !== this.serial) break;
                    const s = song.samples[c.id];
                    if (!s) break;
                    if (c.data) {
                        // its loop changed: the array it's played from was made again by the main thread. The
                        // voices that play it would read the new array with the old position.
                        const d = this.arrays.get(c.data);
                        this.arrays.delete(c.data);
                        if (!d) break;
                        for (const v of core.voices) if (v.sample === s) { v.on = false; v.ghost.on = false; }
                        s.data = d;
                    }
                    for (const n in c.props) s[n] = c.props[n];
                    break;
                }
                case "instrument": {
                    if (!song || c.serial !== this.serial || !song.instruments) break;
                    const ins = song.instruments[c.id];
                    if (ins) for (const n in c.props) ins[n] = c.props[n];
                    break;
                }
                case "peek": {
                    const s = song && c.sample ? song.samples[c.sample] : null;
                    const ins = song && song.instruments && c.instrument ? song.instruments[c.instrument] : null;
                    this.send({
                        envelope: ins ? ins.volume.points.map((p) => [p.x, p.y]) : null,
                        peek: song ? Array.from(song.patterns[c.pattern].data.subarray(c.at, c.at + 5)) : null, orders: song ? song.orders.length : 0,
                        patterns: song ? song.patterns.length : 0, loop: s ? [s.loopType, s.loopStart, s.loopLength, s.wrapAt, s.unit] : null,
                        options: [core.interpolation, core.separation, core.amiga, core.led, core.ramp, core.gain],
                        worstBlock: this.worstBlock, worstSet: Math.max(this.worstSet, this.now() - t0)
                    });
                    this.worstBlock = 0;
                    this.worstSet = -1;
                    break;
                }
                case "jam": if (core.player) core.player.jam(c.ch, c.ins, c.key, c.volume); break;
                case "release": if (core.player) core.player.release(c.ch); break;
            }
        } catch (e) {
            this.send({ error: c.op + ": " + String(e && e.stack || e), serial: c.serial });
        }
    }
}

function audioProcessor(frames) {
    const L = frames.data[0], R = frames.data[1], n = frames.size, core = this.core;
    if (!core || !core.player || this.failed) { L.fill(0); R.fill(0); return; }
    const clock = core.clock, t0 = this.now();
    try {
        core.process(L, R, n);
    } catch (e) {
        L.fill(0); R.fill(0);
        this.failed = 1;
        this.send({ error: "process: " + String(e && e.stack || e), serial: this.serial });
        return;
    }
    const vs = core.voices, N = vs.length, P = this.points, D = this.step, ch = this.ch, scope = this.scope, mask = core.SCOPE - 1;
    for (let c = 0; c < N; c++) {
        const v = vs[c], s = v.sample;
        ch[c * 4] = v.on && !v.mute ? v.vol : 0;
        ch[c * 4 + 1] = v.on ? v.step * this.sr : 0;
        ch[c * 4 + 2] = v.on && s ? s.id : 0;
        ch[c * 4 + 3] = v.on && s ? core.samplePosition(s, v.pos) : -1;
        const ring = v.scope;
        let r = (v.scopeAt - P * D) & mask;
        for (let i = 0, o = c * P; i < P; i++, r = (r + D) & mask) scope[o + i] = ring[r];
    }
    const p = core.player;
    this.send({
        serial: this.serial, time: frames.time, clock: clock, n: n,
        rows: core.events.length ? core.events.splice(0) : null,
        pos: p.pos, row: p.row, speed: p.speed, bpm: p.bpm, playing: core.playing, led: core.ledByModule,
        peakL: core.peakL, peakR: core.peakR, ch: ch, scope: scope
    });
    core.peakL = 0;
    core.peakR = 0;
    const t = this.now() - t0;
    if (t > this.worstBlock) this.worstBlock = t;
}

/* }}} */

// A part of an array sent to the audio thread: 65 536 samples (256 kB), one every PACE milliseconds
const PART = 65536, PACE = 4;
// What a song has that stays on the main thread
const LOCAL = new Set(["format", "name", "seconds", "loops", "rowsPlayed", "timeline", "scanMs", "samples", "instruments"]);

const FORMATS = () => [globalThis.TrackerMOD, globalThis.TrackerXM, globalThis.TrackerS3M].filter((f) => typeof f === "function");

class TrackerAudio {
    constructor(sampleRate, bufferSize) {
        this.sampleRate = sampleRate || 48000;
        // The reader of the main thread: it loads, scans and holds the song the interface edits. It never mixes.
        this.reader = TrackerCore(this.sampleRate);
        for (const f of FORMATS()) f(this.reader);

        this.song = null;
        this.serial = 0;
        this.ready = 0;             // the serial the audio thread has loaded
        this.error = null;
        this.options = { interpolation: 2, ramp: true, separation: 0.6, amiga: 0, led: -1, gain: 1, clip: true, loop: true, pal: true };
        this.mutes = [];

        // What is heard now
        this.playing = false;
        this.pos = 0; this.row = 0; this.pattern = 0; this.speed = 6; this.bpm = 125;
        this.rowTime = 0;           // when this row started, in seconds of the graph
        this.rowLength = 0.12;
        this.ledOn = false;
        this.report = null;         // the report of the block that is heard
        this.reports = 0;
        this.peakL = 0; this.peakR = 0;
        this.onrow = null;          // (pos, row, pattern)
        this.onerror = null;

        this.queue = [];            // reports not heard yet
        this.events = [];           // rows not heard yet: { time, pos, row, pattern, speed, bpm }
        this.offset = null;         // seconds between performance.now() and the time of the graph
        this.dsp = null; this.node = null; this.analyser = null;
        this.pending = [];
        this.flushing = false;
        this.jobs = [];             // arrays on their way to the audio thread, each followed by the message that uses them
        this.held = [];             // what was asked while a song is on its way: sent behind it
        this.loading = false;
        this.pumping = false;
        this.nextKey = 1;

        let dsp = null;
        try {
            dsp = Audio.getContext(bufferSize || 512, 2, this.sampleRate);
        } catch (e) {
            if (typeof Audio !== "undefined") console.log("[tracker] no audio: " + e);
        }
        if (!dsp || typeof dsp.createNode !== "function") return;
        this.dsp = dsp;
        this.sampleRate = dsp.sampleRate;
        const node = this.node = dsp.createNode("custom-source", 0, 2);
        const out = dsp.createNode("target", 2, 0);
        let an = null;
        try { an = dsp.createNode("analyser", 2, 2); } catch (e) { console.log("[tracker] no analyser node: " + e); }
        this.analyser = an;
        for (let i = 0; i < 2; i++) {
            if (an) { dsp.connect(node.output[i], an.input[i]); dsp.connect(an.output[i], out.input[i]); }
            else dsp.connect(node.output[i], out.input[i]);
        }
        node.assignSetter(audioSetter);
        node.assignProcessor(audioProcessor);
        node.addEventListener("message", (ev) => this.message(ev.data));
        node.set("boot", { core: TrackerCore.toString(), formats: FORMATS().map((f) => f.toString()), sampleRate: this.sampleRate });
        node.play();
    }

    send(c) {
        if (!this.node) return;
        // in order: what is asked of a song must not reach the audio thread before the song
        if (this.loading) this.held.push(c);
        else this.post(c);
    }

    post(c) {
        this.pending.push(c);
        if (this.flushing) return;
        this.flushing = true;
        Promise.resolve().then(() => {
            this.flushing = false;
            this.node.set("q", this.pending.splice(0));
        });
    }

    // Sends arrays ([key, Float32Array]) then the message that names them by their key. The arrays cross by
    // parts, one every few milliseconds: the audio thread copies each one between two blocks, and a block
    // never has more than one to take.
    ship(arrays, message, song, sampleId) {
        if (!this.node) return;
        this.jobs.push({ arrays: arrays, index: 0, at: 0, message: message, song: !!song, sampleId: sampleId || 0 });
        if (!this.pumping) { this.pumping = true; this.pump(); }
    }

    pump() {
        let room = PART;
        while (this.jobs.length && room > 0) {
            const j = this.jobs[0];
            if (j.index < j.arrays.length) {
                const key = j.arrays[j.index][0], a = j.arrays[j.index][1], n = Math.min(room, a.length - j.at);
                // a copy: a view would cross with the whole buffer behind it
                this.post({ op: "part", key: key, length: a.length, at: j.at, data: a.slice(j.at, j.at + n) });
                j.at += n;
                room -= n;
                if (j.at >= a.length) { j.index++; j.at = 0; }
                continue;
            }
            this.jobs.shift();
            this.post(j.message);
            if (j.song) {
                this.loading = false;
                for (const c of this.held.splice(0)) this.post(c);
            }
            break;
        }
        if (this.jobs.length) setTimeout(() => this.pump(), PACE);
        else this.pumping = false;
    }

    get busy() { return this.pumping; }

    // The song as it crosses: without what the audio thread has no use for (the file's own copy of each sample,
    // the scan), its samples naming their array by a key. An instrument and the list share their samples.
    wire(song) {
        const arrays = [], seen = new Map();
        const sample = (x) => {
            if (!x) return x;
            let w = seen.get(x);
            if (!w) {
                w = Object.assign({}, x);
                delete w.pcm;
                w.data = this.nextKey++;
                arrays.push([w.data, x.data]);
                seen.set(x, w);
            }
            return w;
        };
        const w = {};
        for (const n in song) if (!LOCAL.has(n)) w[n] = song[n];
        w.samples = song.samples.map(sample);
        if (song.instruments) w.instruments = song.instruments.map((i) => (i ? Object.assign({}, i, { samples: i.samples.map(sample) }) : i));
        return [w, arrays];
    }

    // Reads a module (Uint8Array). Returns the song or throws; the audio thread gets it ready to play.
    load(bytes, name) {
        const reader = this.reader;
        const song = reader.load(bytes);
        song.samples.forEach((s, i) => { if (s) s.id = i; });
        song.name = name || "";
        this.song = song;
        this.rescan();
        this.serial++;
        this.mutes = new Array(song.channels).fill(false);
        this.playing = false;
        this.pos = 0; this.row = 0; this.pattern = song.orders[0]; this.speed = song.speed || 6; this.bpm = song.bpm || 125;
        this.queue.length = 0;
        this.events.length = 0;
        this.report = null;
        this.error = null;
        // what was on its way belongs to the song that is replaced
        this.jobs.length = 0;
        this.loading = true;
        this.post({ op: "begin", serial: this.serial });
        const [w, arrays] = this.wire(song);
        this.ship(arrays, { op: "song", song: w, serial: this.serial, options: this.options }, true);
        return song;
    }

    // The length of the song and the time of each of its rows: the reader plays it without sound
    rescan() {
        const song = this.song, t = performance.now();
        const scan = this.reader.scan(1800);
        song.seconds = scan.seconds;
        song.loops = scan.loops;
        song.rowsPlayed = scan.rows.length;
        song.timeline = new Map();
        for (const e of scan.rows) if (!song.timeline.has(e.pos * 256 + e.row)) song.timeline.set(e.pos * 256 + e.row, e.frame / this.sampleRate);
        song.scanMs = performance.now() - t;
    }

    play(pos, row, mode) {
        if (!this.song) return;
        this.events.length = 0;
        this.send({ op: "play", pos: pos | 0, row: row | 0, mode: mode || "song", serial: this.serial });
    }

    stop() { this.send({ op: "stop" }); }

    set(name, value) {
        this.options[name] = value;
        this.reader[name] = value;
        this.send({ op: "set", name: name, value: value });
    }

    mute(ch, on) {
        this.mutes[ch] = !!on;
        this.send({ op: "mute", ch: ch, on: !!on });
    }

    solo(ch) {
        const alone = this.mutes.every((m, i) => m === (i !== ch));
        for (let i = 0; i < this.mutes.length; i++) this.mute(i, alone ? false : i !== ch);
    }

    // The cells of the interface's pattern that changed: |count| bytes from |at|
    cells(pattern, at, count) {
        const d = this.song.patterns[pattern].data;
        this.send({ op: "cells", pattern: pattern, at: at, data: d.slice(at, at + count), serial: this.serial });
    }

    // A pattern that is new, or whose every row changed
    patternChanged(index) {
        const p = this.song.patterns[index];
        this.send({ op: "pattern", pattern: index, rows: p.rows, data: p.data.slice(), serial: this.serial });
    }

    // The list of positions changed: both players are made again around it
    orders() {
        this.reader.use(this.song);
        this.send({ op: "orders", orders: this.song.orders.slice(), serial: this.serial });
        this.rescan();
    }

    // Asks the audio thread for a cell of its copy of the song (the self test compares it with the interface's)
    peek(pattern, at, sample, instrument) {
        return new Promise((resolve) => { this.onpeek = resolve; this.send({ op: "peek", pattern: pattern, at: at, sample: sample || 0, instrument: instrument || 0 }); });
    }

    // The properties of a sample that changed. |rebuild|: its loop did, the array it's played from is made again.
    sample(id, props, rebuild) {
        const s = this.song.samples[id];
        if (!s) return;
        Object.assign(s, props);
        if (!rebuild) { this.send({ op: "sample", id: id, props: props, serial: this.serial }); return; }
        this.reader.buildSample(s);
        // a handle that is dragged: only the last array that didn't leave yet is worth sending
        this.jobs = this.jobs.filter((j) => j.sampleId !== id || j.index > 0 || j.at > 0);
        const key = this.nextKey++;
        const all = Object.assign({}, props, { length: s.length, loopType: s.loopType, loopStart: s.loopStart, loopLength: s.loopLength, attack: s.attack, unit: s.unit, wrapAt: s.wrapAt });
        this.ship([[key, s.data]], { op: "sample", id: id, props: all, data: key, serial: this.serial }, false, id);
    }

    instrument(id, props) {
        const ins = this.song.instruments && this.song.instruments[id];
        if (!ins) return;
        Object.assign(ins, props);
        this.send({ op: "instrument", id: id, props: props, serial: this.serial });
    }

    jam(ch, ins, key, volume) { this.send({ op: "jam", ch: ch, ins: ins, key: key, volume: volume }); }
    release(ch) { this.send({ op: "release", ch: ch }); }

    /* }}} */

    /* {{{ What is heard */

    message(d) {
        if (d.error) {
            this.error = d.error;
            console.log("[tracker] audio thread: " + d.error);
            if (this.onerror) this.onerror(d.error);
            return;
        }
        if (d.loaded) { this.ready = d.loaded; return; }
        if (d.peek !== undefined) { if (this.onpeek) { const f = this.onpeek; this.onpeek = null; f(d); } return; }
        if (d.serial !== this.serial) return;
        this.reports++;
        // the time of the graph against the clock of the main thread, smoothed: the blocks come by bursts
        const now = performance.now() / 1000, off = now - d.time;
        if (this.offset === null || Math.abs(off - this.offset) > 0.25) this.offset = off;
        else this.offset += (off - this.offset) * 0.02;
        if (d.rows) {
            for (const e of d.rows) {
                e.time = d.time + (e.frame - d.clock) / this.sampleRate;
                this.events.push(e);
            }
        }
        this.queue.push(d);
        if (this.queue.length > 64) this.queue.shift();
    }

    // The time of the graph that is heard now
    heard() {
        if (this.offset === null) return 0;
        return performance.now() / 1000 - this.offset - (this.dsp ? this.dsp.latency : 0);
    }

    // Once per frame: moves to what is heard now. Returns true when the row changed.
    update() {
        const t = this.heard(), q = this.queue;
        let changed = false;
        while (q.length > 1 && q[1].time <= t) q.shift();
        if (q.length && q[0].time <= t) {
            const r = q[0];
            if (r !== this.report) {
                this.report = r;
                this.peakL = Math.max(this.peakL, r.peakL);
                this.peakR = Math.max(this.peakR, r.peakR);
                if (this.playing !== r.playing) { this.playing = r.playing; changed = true; }
                this.ledOn = r.led;
                if (!r.playing && !this.events.length) { this.speed = r.speed; this.bpm = r.bpm; }
            }
        }
        const ev = this.events;
        while (ev.length && ev[0].time <= t) {
            const e = ev.shift();
            this.pos = e.pos; this.row = e.row; this.pattern = e.pattern; this.speed = e.speed; this.bpm = e.bpm;
            this.rowTime = e.time;
            this.rowLength = e.speed * 2.5 / (e.bpm || 125);
            changed = true;
            if (this.onrow) this.onrow(e.pos, e.row, e.pattern);
        }
        return changed;
    }

    // The seconds of the song at the row that is heard (from the scan), or -1
    time() {
        const s = this.song;
        if (!s) return -1;
        const t = s.timeline.get(this.pos * 256 + this.row);
        if (t === undefined) return -1;
        if (!this.playing) return t;
        return t + Math.max(0, Math.min(this.rowLength, this.heard() - this.rowTime));
    }

    /* }}} */
}

// (for tools/check.js, which runs the audio thread's side in node)
TrackerAudio.audioSetter = audioSetter;
globalThis.TrackerAudio = TrackerAudio;

})();
