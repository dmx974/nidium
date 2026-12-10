/*
 * Plugin kit: the pieces of demos/audio/lib/plugin-ui.js wired to a small polyphonic synthesizer (a custom source
 * node). The keyboard (mouse, or the keys A W S E D F T G Y H U J K O L P of the computer) plays it, the knobs of the
 * "Poly synth" panel shape it, the meters, the VU and the tube show what it plays.
 */
"use strict";

const Kit = globalThis.Kit = { dsp: null, synth: null, levels: { peak: [0, 0], rms: 0, blocks: 0 } };

window.on("ready", () => {
    const $ = (id) => document.getElementById(id);

    /* {{{ The synthesizer, on the audio thread */
    let dsp = null, synth = null;
    try {
        dsp = Audio.getContext(256, 2, 48000);
    } catch (e) {
        console.log("[plugin-kit] no audio: " + e);
    }
    if (dsp) {
        synth = dsp.createNode("custom-source", 0, 2);
        const out = dsp.createNode("target", 2, 0);
        dsp.connect(synth.output[0], out.input[0]);
        dsp.connect(synth.output[1], out.input[1]);
        synth.set({ sr: dsp.sampleRate });
        synth.assignInit(function() {
            const N = 8;
            this.v = [];
            for (let i = 0; i < N; i++) {
                this.v.push({ note: -1, gate: 0, env: 0, stage: 0, vel: 0, ph: 0, ph2: 0, ph3: 0, lp: 0, bp: 0, age: 0, fenv: 0 });
            }
            this.p = { cutoff: 2400, reso: 0.3, envamt: 0.5, attack: 4, decay: 380, sustain: 0.4, release: 420,
                       volume: -8, saw: 1, square: 0, sub: 1, drive: 0.3, pan: 0 };
            this.clock = 0;
            this.pk = [0, 0];
            this.sq = 0;
            this.n = 0;
            this.ring = new Float32Array(2048);
            this.ri = 0;
            this.reports = 0;
        });
        synth.assignSetter(function(key, value) {
            if (key == "note") {
                const [note, vel] = value;
                const vs = this.v;
                if (vel > 0) {
                    /* A free voice, else the oldest */
                    let best = 0, bestAge = -1;
                    for (let i = 0; i < vs.length; i++) {
                        const a = vs[i].note < 0 ? 1e12 : (vs[i].gate ? vs[i].age : vs[i].age + 1e9);
                        if (a > bestAge) { bestAge = a; best = i; }
                    }
                    const v = vs[best];
                    v.note = note; v.gate = 1; v.stage = 0; v.vel = vel; v.age = 0; v.fenv = 0;
                } else {
                    for (let i = 0; i < vs.length; i++) {
                        if (vs[i].note == note && vs[i].gate) { vs[i].gate = 0; vs[i].stage = 3; }
                    }
                }
            } else if (key == "param") {
                this.p[value[0]] = value[1];
            }
        });
        synth.assignProcessor(function(frames) {
            const sr = this.get("sr");
            const L = frames.data[0], R = frames.data[1], n = frames.size;
            const p = this.p;
            const gain = Math.pow(10, p.volume / 20) * 0.22;
            const a = 1 / Math.max(1, p.attack * 0.001 * sr), d = Math.exp(-1 / Math.max(1, p.decay * 0.001 * sr * 0.3));
            const r = Math.exp(-1 / Math.max(1, p.release * 0.001 * sr * 0.3));
            const drive = 1 + p.drive * 6, dn = 1 / Math.tanh(drive);
            const panL = Math.cos((p.pan + 1) * Math.PI / 4), panR = Math.sin((p.pan + 1) * Math.PI / 4);
            const q = 1 - Math.min(0.97, p.reso * 0.97);
            for (let i = 0; i < n; i++) {
                L[i] = 0;
            }
            const vs = this.v;
            for (let vi = 0; vi < vs.length; vi++) {
                const v = vs[vi];
                if (v.note < 0) continue;
                const f = 440 * Math.pow(2, (v.note - 69) / 12) / sr;
                for (let i = 0; i < n; i++) {
                    /* Envelope */
                    if (v.stage == 0) { v.env += a; if (v.env >= 1) { v.env = 1; v.stage = 1; } }
                    else if (v.stage == 1) { v.env = p.sustain + (v.env - p.sustain) * d; }
                    else if (v.stage == 3) { v.env *= r; if (v.env < 1e-4) { v.env = 0; v.note = -1; break; } }
                    v.fenv += (v.env - v.fenv) * 0.002;
                    /* Oscillators */
                    v.ph += f; if (v.ph >= 1) v.ph -= 1;
                    v.ph2 += f * 1.004; if (v.ph2 >= 1) v.ph2 -= 1;
                    v.ph3 += f * 0.5; if (v.ph3 >= 1) v.ph3 -= 1;
                    let s = 0;
                    if (p.saw) s += (v.ph * 2 - 1) * 0.5 + (v.ph2 * 2 - 1) * 0.5;
                    if (p.square) s += v.ph < 0.5 ? 0.6 : -0.6;
                    if (p.sub) s += Math.sin(v.ph3 * 2 * Math.PI) * 0.7;
                    /* A state variable low pass, its cutoff opened by the envelope */
                    const fc = Math.min(0.45, p.cutoff * (1 + p.envamt * 4 * v.env) / sr);
                    const F = 2 * Math.sin(Math.PI * fc);
                    const hp = s - v.lp - q * v.bp;
                    v.bp += F * hp;
                    v.lp += F * v.bp;
                    L[i] += v.lp * v.env * v.vel;
                }
                v.age += n;
            }
            let pkL = this.pk[0], pkR = this.pk[1], sq = this.sq;
            for (let i = 0; i < n; i++) {
                const s = Math.tanh(L[i] * gain * drive) * dn;
                const l = s * panL * 1.414, rr = s * panR * 1.414;
                L[i] = l;
                R[i] = rr;
                const al = l < 0 ? -l : l, ar = rr < 0 ? -rr : rr;
                if (al > pkL) pkL = al;
                if (ar > pkR) pkR = ar;
                sq += (l * l + rr * rr) * 0.5;
                this.ring[this.ri] = (l + rr) * 0.5;
                this.ri = (this.ri + 1) & 2047;
            }
            this.pk[0] = pkL; this.pk[1] = pkR; this.sq = sq; this.n += n;
            /* About 60 reports per second */
            if (this.n >= sr / 60) {
                /* The last 2048 samples, 15 times per second, for the scope and the spectrum */
                const wave = (this.reports++ & 3) == 0 ? this.ring : null;
                this.send({ pk: [pkL, pkR], rms: Math.sqrt(sq / this.n), wave, wi: this.ri });
                this.pk[0] = 0; this.pk[1] = 0; this.sq = 0; this.n = 0;
            }
        });
        synth.addEventListener("message", (ev) => {
            const m = ev.data;
            const lv = Kit.levels;
            lv.peak = m.pk;
            lv.rms = m.rms;
            lv.blocks++;
            $("inMeter").input(m.pk[0], m.pk[1]);
            $("outMeter").input(m.pk[0], m.pk[1]);
            $("vu").input(m.rms);
            $("tube").glow = 0.25 + Math.min(0.75, m.rms * 6);
            $("clip").level = m.pk[0] > 0.98 || m.pk[1] > 0.98 ? 1 : 0;
            feedBridge(m.pk, m.rms);
            if (m.wave) showWave(m.wave, m.wi);
        });
        synth.play();
        Kit.dsp = dsp;
        Kit.synth = synth;
    }
    /* }}} */

    /* {{{ Scope and spectrum, from the last samples */
    const ordered = new Float32Array(2048);
    const scope = new Float32Array(256);
    const re = new Float32Array(2048), im = new Float32Array(2048), mags = new Float32Array(1025);
    const hann = new Float32Array(2048).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 2047));
    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                let t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const ur = re[i + k], ui = im[i + k];
                    const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                    const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                    re[i + k] = ur + vr; im[i + k] = ui + vi;
                    re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
                    const nr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = nr;
                }
            }
        }
    }
    function showWave(ring, wi) {
        for (let i = 0; i < 2048; i++) ordered[i] = ring[(wi + i) & 2047];
        /* The scope starts on a rising zero crossing */
        let start = 1024;
        for (let i = 1024; i < 2048 - 256; i++) {
            if (ordered[i - 1] < 0 && ordered[i] >= 0) { start = i; break; }
        }
        for (let i = 0; i < 256; i++) scope[i] = ordered[start + i];
        $("scope").input(scope);
        for (let i = 0; i < 2048; i++) { re[i] = ordered[i] * hann[i]; im[i] = 0; }
        fft(re, im);
        for (let i = 0; i <= 1024; i++) {
            const m = Math.hypot(re[i], im[i]) / 512;
            mags[i] = m > 1e-9 ? 20 * Math.log10(m) : -180;
        }
        $("spectrum").input(mags, dsp.sampleRate);
    }
    /* }}} */

    /* }}} */
    /* {{{ The console: a bridge of 16 meters, each the synth through another gain (one typed array a frame) */
    const bridgeLevels = new Float32Array(16 * 4);
    const db = (x) => x > 1e-9 ? 20 * Math.log10(x) : -200;
    const feedBridge = (pk, rms) => {
        for (let m = 0; m < 16; m++) {
            const g = -m * 2.2 + (m % 3) * 3;
            bridgeLevels[m * 4] = db(pk[0]) + g;
            bridgeLevels[m * 4 + 1] = db(pk[1]) + g - (m % 2) * 2;
            bridgeLevels[m * 4 + 2] = db(rms) + g;
            bridgeLevels[m * 4 + 3] = db(rms) + g - (m % 2) * 2;
        }
        $("bridge").input(bridgeLevels);
    };
    /* The master fader and the volume knob are the same parameter */
    $("master").on("input", (e) => { if (Math.abs($("volume").value - e.value) > 0.01) $("volume").setValue(Math.max(-40, e.value)); });
    $("volume").on("input", (e) => { if (Math.abs($("master").value - e.value) > 0.01) $("master").value = e.value; });
    /* }}} */

    /* {{{ The controls */
    $("xy").on("input", (e) => {
        $("cutoff").setValue(PluginUI.fromNorm(e.x, 40, 16000, "log"));
        $("reso").setValue(e.y * 0.95);
    });
    const bar = $("presets");
    bar.presets = ["Warm Tape 1", "Dusty Vinyl", "Broken VHS", "Night Radio"];
    bar.on("preset", (e) => { $("noise").value = [0.2, 0.6, 0.45, 0.1][e.index]; $("wobble").value = [0.45, 0.2, 0.8, 0.3][e.index]; });
    $("noise").on("input", () => { bar.dirty = true; });
    const param = (name, value) => synth && synth.set("param", [name, value]);
    for (const id of ["cutoff", "envamt", "attack", "decay", "sustain", "release", "volume", "pan"]) {
        const k = $(id);
        param(id, k.value);
        k.on("input", (e) => param(id, e.value));
    }
    const reso = $("reso");
    param("reso", reso.value);
    reso.on("input", (e) => param("reso", e.value));
    const drive = $("drive");
    param("drive", drive.value);
    drive.on("input", (e) => {
        param("drive", e.value);
        $("sat").value = e.value;
    });
    $("sat").on("input", (e) => {
        drive.value = e.value;
        param("drive", e.value);
    });
    for (const id of ["saw", "square", "sub"]) {
        param(id, $(id).checked ? 1 : 0);
        $(id).on("toggle", (e) => param(id, e.on ? 1 : 0));
    }
    const keys = $("keys");
    keys.on("noteon", (e) => synth && synth.set("note", [e.note, e.velocity]));
    keys.on("noteoff", (e) => synth && synth.set("note", [e.note, 0]));

    /* The value of the knob that moves, on the 7 segments and the LCD */
    let shown = 0;
    const show = (text) => {
        $("seg").value = text;
        clearTimeout(shown);
        shown = setTimeout(() => { $("seg").value = "04.05"; }, 1500);
    };
    for (const k of [$("sat"), $("pentode"), $("cutoff"), $("volume")]) {
        k.on("input", () => show(k.min < 0 ? (k.value >= 0 ? " " : "") + k.value.toFixed(1) : k.norm.toFixed(2)));
    }
    /* The live modulation of the cream knobs: a slow LFO, only while a note is held */
    let lfo = 0;
    const animate = () => {
        lfo = 0;
        if (!keys.held.length) {
            $("noise").live = NaN;
            $("drive").live = NaN;
            return;
        }
        const t = performance.now() / 1000;
        $("noise").live = Math.max(0, Math.min(1, $("noise").norm + $("noise").mod * (0.5 + 0.5 * Math.sin(t * 2.1))));
        $("drive").live = Math.max(0, Math.min(1, $("drive").norm + $("drive").mod * (0.5 + 0.5 * Math.sin(t * 1.3))));
        lfo = requestAnimationFrame(animate);
    };
    keys.on("noteon", () => { if (!lfo) lfo = requestAnimationFrame(animate); });
    /* }}} */
});
