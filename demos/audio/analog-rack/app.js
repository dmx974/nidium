/*
 * Analog Rack: the application. The DSP (dsp.js) runs on the audio thread in one custom node; the same code runs
 * here for the displays (transfer curves, harmonics, EQ curve). The controls are the plugin kit's
 * (demos/audio/lib/plugin-ui.js), the displays are views.js's.
 *
 *   clock (custom-source, silence: it keeps the graph running) ─┐
 *   file  (source, a file of the user)                          ├─> rack (custom: tube M/S, colour, master,
 *                                                               ┘    A/B at matched loudness) ─> target
 *
 * Arguments: --file=<path> plays a file, --preset=<name>, --size=WxH, --selftest (the offline checks, then the live ones on the
 * audio thread, prints ok/FAIL lines and quits), --hold (with --selftest: stays open after), --volume=, --mute.
 */
"use strict";

const Elements = require("Elements");

const argv = typeof process !== "undefined" && process.argv ? Array.from(process.argv) : [];
const arg = (name, def) => { const a = argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : def; };
const flag = (name) => argv.indexOf("--" + name) != -1;

const SR = 48000, BLOCK = 512;
const METER_EVERY = 1536;          // samples between two reports of the audio thread (32 ms)

/* {{{ Audio */
const dsp = Audio.getContext(BLOCK, 2, SR);
const ui = AnalogRackDSP(dsp.sampleRate);           // the mirror: curves, responses, and the values of the params
const Rack = globalThis.Rack = { ui, meter: null, spectrum: null, scope: null, sampleRate: dsp.sampleRate, ready: false, latency: 0, error: null };

const clockNode = dsp.createNode("custom-source", 0, 2);
const fileNode = dsp.createNode("source", 0, 2);
const frontNode = dsp.createNode("custom", 2, 6);    // out: wet L R, dry L R (delayed by its latency), space send L R
const backNode = dsp.createNode("custom", 4, 2);     // in: wet L R (through the native nodes), dry L R
const target = dsp.createNode("target", 2, 0);
const tryNode = (type, i, o) => { try { return dsp.createNode(type, i, o); } catch (e) { return null; } };
/* The native nodes (C++, opus-audio's): the analyser after the rack (it measures what leaves it independently of
   the JS meters), and the master's EQ, multiband and the space's convolver. The true peak limiter stays in JS (the
   native one has no true peak detection), in the back half. */
const analyser = tryNode("analyser", 2, 2);
const N = {
    eq: tryNode("eq", 2, 2),
    lin: tryNode("convolver", 2, 2),      // the linear phase EQ: the FIR of the JS design, centered (FIR / 2 of latency)
    space: tryNode("convolver", 2, 2),    // the space's impulses (room, plate, hall, spring)
    // LR4 crossovers: low = LP x1 then the allpass of x2 (the phase of the other split), mid = HP x1, LP x2, high = HP x1, HP x2
    xlo: tryNode("filter", 2, 2), xap: tryNode("filter", 2, 2), xhi: tryNode("filter", 2, 2), xmid: tryNode("filter", 2, 2), xtop: tryNode("filter", 2, 2),
    comp: [tryNode("compressor", 2, 2), tryNode("compressor", 2, 2), tryNode("compressor", 2, 2)]
};
const NATIVE = !!(N.eq && N.lin && N.space && N.xlo && N.xap && N.xhi && N.xmid && N.xtop && N.comp.every((c) => c));
if (NATIVE) {
    // the switches: the direct way (no bands) and each band, summed into the back
    N.direct = tryNode("gain", 2, 2);
    N.band = [tryNode("gain", 2, 2), tryNode("gain", 2, 2), tryNode("gain", 2, 2)];
}
/*
    The graph is built once and never rewired: what changes the chain are the bypasses of the nodes and the gains of
    the ways, behind the gate of the back (a fade of 10 ms). Where an output feeds several nodes, its first reader is
    a node that is never processed (a "tap"): the engine shares the frame of an output with its first reader, which
    processes it in place, and the other readers then read what that one made of it instead of the output.
*/
const taps = [];
function fanOut(from, readers) {
    const tap = dsp.createNode("analyser", 2, 2);         // no way to the target: never processed
    taps.push(tap);
    for (let c = 0; c < 2; c++) dsp.connect(from.output[c], tap.input[c]);
    for (const r of readers) for (let c = 0; c < 2; c++) dsp.connect(from.output[c], r.input[c]);
}
const probeNode = flag("selftest") && NATIVE ? dsp.createNode("custom", 4, 2) : null;    // see nullTest()
for (let c = 0; c < 2; c++) {
    dsp.connect(clockNode.output[c], frontNode.input[c]);
    dsp.connect(fileNode.output[c], frontNode.input[c]);
    dsp.connect(frontNode.output[2 + c], backNode.input[2 + c]);
}
if (NATIVE) {
    // front (wet) and the space -> EQ -> linear EQ -> direct, or the 3 bands -> back
    if (probeNode) {
        const tap = dsp.createNode("analyser", 2, 2); taps.push(tap);
        for (let c = 0; c < 2; c++) { dsp.connect(frontNode.output[c], tap.input[c]); dsp.connect(frontNode.output[c], N.eq.input[c]); dsp.connect(frontNode.output[c], probeNode.input[2 + c]); }
    } else for (let c = 0; c < 2; c++) dsp.connect(frontNode.output[c], N.eq.input[c]);
    for (let c = 0; c < 2; c++) {
        dsp.connect(frontNode.output[4 + c], N.space.input[c]);
        dsp.connect(N.space.output[c], N.eq.input[c]);
        dsp.connect(N.eq.output[c], N.lin.input[c]);
    }
    fanOut(N.lin, [N.direct, N.xlo, N.xhi]);
    fanOut(N.xhi, [N.xmid, N.xtop]);
    for (let c = 0; c < 2; c++) {
        dsp.connect(N.xlo.output[c], N.xap.input[c]);
        dsp.connect(N.xap.output[c], N.comp[0].input[c]);
        dsp.connect(N.xmid.output[c], N.comp[1].input[c]);
        dsp.connect(N.xtop.output[c], N.comp[2].input[c]);
        for (let b = 0; b < 3; b++) dsp.connect(N.comp[b].output[c], N.band[b].input[c]);
    }
    for (const g of [N.direct, ...N.band]) {
        if (probeNode) fanOut(g, [backNode, probeNode]);
        else for (let c = 0; c < 2; c++) dsp.connect(g.output[c], backNode.input[c]);
    }
} else for (let c = 0; c < 2; c++) dsp.connect(frontNode.output[c], backNode.input[c]);
for (let c = 0; c < 2; c++) {
    if (analyser) {
        dsp.connect(backNode.output[c], analyser.input[c]);
        dsp.connect(analyser.output[c], target.input[c]);
    } else dsp.connect(backNode.output[c], target.input[c]);
    if (probeNode) dsp.connect(probeNode.output[c], target.input[c]);
}
clockNode.assignProcessor(function(frames) {
    for (let c = 0; c < frames.data.length; c++) frames.data[c].fill(0);
});

/* The two halves run each their instance of the DSP, with the same params */
const rackSetter = function(key, value, scope) {
    if (key === "boot") {
        try {
            const make = (0, eval)("(" + value.source + ")");
            this.__rack = make(value.sampleRate, value.options);
            this.__every = value.every; this.__n = 0; this.__k = 0; this.__send = !!value.send;
            this.__scope = new Float32Array(4096);
            this.send({ ready: true, perf: typeof performance !== "undefined" && !!performance.now });
        } catch (e) {
            this.send({ error: "boot: " + e + "\n" + (e && e.stack) });
        }
    } else if (key === "p") {
        const r = this.__rack;
        if (r) for (let i = 0; i < value.length; i += 2) r.set(value[i], value[i + 1]);
    } else if (key === "watch") {
        this.__watch = value;           // params reported with the meters (the selftest)
    } else if (key === "resetLoudness") {
        if (this.__rack) this.__rack.resetLoudness();
    }
};
frontNode.assignSetter(rackSetter);
backNode.assignSetter(rackSetter);
frontNode.assignProcessor(function(frames, scope) {
    const r = this.__rack;
    if (!r) return;
    try {
        const d = frames.data, n = Math.min(frames.size, d[0].length);
        if (this.__send) r.processFront(d[0], d[1], n, d[2], d[3], d[4], d[5]);
        else { r.processFront(d[0], d[1], n, d[2], d[3], null, null); d[4].fill(0); d[5].fill(0); }
        this.__n += n;
        if (this.__n >= this.__every) { this.__n = 0; this.send({ front: r.meter() }); }
    } catch (e) {
        this.__rack = null;
        this.send({ error: "front: " + e + "\n" + (e && e.stack) });
    }
});
backNode.assignProcessor(function(frames, scope) {
    const r = this.__rack;
    if (!r) return;
    try {
        const d = frames.data, n = Math.min(frames.size, d[0].length);
        r.processBack(d[0], d[1], d[2], d[3], n);
        this.__n += n;
        if (this.__n >= this.__every) {
            this.__n = 0;
            const m = r.meter();
            if (this.__watch) { const w = []; for (let i = 0; i < this.__watch.length; i++) w.push(r.get(this.__watch[i])); m.watch = w; }
            // the samples for the spectrum and the scope, every other report
            if ((++this.__k & 1) == 0) this.send({ meter: m, scope: r.scope(this.__scope) });
            else this.send({ meter: m });
        }
    } catch (e) {
        this.__rack = null;
        this.send({ error: "back: " + e + "\n" + (e && e.stack) });
    }
});
function rackSet(key, value) { frontNode.set(key, value); backNode.set(key, value); }

/* {{{ The native master: its params follow the rack's, the wires follow the switches */
const MEQ_NATIVE_TYPES = [1, 7, 6, 6, 6, 8];       // highpass, lowshelf, bell x3, highshelf (the JS hp, ls, peak, hs)
let engine = NATIVE && arg("engine", "native") != "js" ? "native" : "js";
/* A param of a native filter or EQ, sent again once its glide (20 ms) is over: the filters compute their
   coefficients at the start of a step of 16 samples, the last step of a glide with the value before its end, and
   don't compute them again after it (they'd keep 1.7 % of the move undone). A glide from the value to itself ends right. */
const settle = new Map();
let settleTimer = 0;
function nset(node, name, value) {
    node.set(name, value);
    if (node === N.eq || node.__filter) {
        settle.set(node.__key + name, [node, name, value]);
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => { for (const [n, k, v] of settle.values()) n.set(k, v); settle.clear(); }, 60);
    }
}
if (NATIVE) { let i = 0; for (const n of [N.eq, N.xlo, N.xap, N.xhi, N.xmid, N.xtop]) { n.__key = "n" + (i++) + ":"; n.__filter = n !== N.eq; } }
function nativeParam(key) {
    if (!NATIVE) return;
    const P = ui.P;
    let m;
    if ((m = /^meq\.(\d)\.(on|freq|gain|q)$/.exec(key))) {
        nset(N.eq, "b" + m[1] + "." + m[2], P[key]);
        if (P["meq.linear"] > 0.5) linearSoon();
    } else if (key == "mb.x1" || key == "mb.x2") {
        const x1 = P["mb.x1"], x2 = Math.max(P["mb.x2"], x1 * 1.5);
        nset(N.xlo, "freq", x1); nset(N.xhi, "freq", x1); nset(N.xap, "freq", x2); nset(N.xmid, "freq", x2); nset(N.xtop, "freq", x2);
    } else if ((m = /^mb\.(\d)\.(thr|ratio|att|rel|gain)$/.exec(key))) {
        N.comp[+m[1]].set({ thr: "threshold", ratio: "ratio", att: "attack", rel: "release", gain: "makeup" }[m[2]], P[key]);
    } else if (key == "mb.mix") {
        for (const c of N.comp) c.set("mix", P[key]);
    } else if (/^space\.(type|decay|focus|stereo)$/.test(key)) {
        impulseSoon();
    }
    if (/^(master\.on|meq\.on|meq\.linear|mb\.on|mb\.\d\.solo|space\.type|master\.js)$/.test(key)) rewireSoon();
}
function nativeInit() {
    if (!NATIVE) return;
    const eq = { output: 0 };
    for (let b = 0; b < 8; b++) eq["b" + b + ".on"] = 0;
    for (let b = 0; b < 6; b++) eq["b" + b + ".type"] = MEQ_NATIVE_TYPES[b];
    N.eq.set(eq);
    N.xlo.set({ type: 0, slope: 2, q: 0.7071 }); N.xhi.set({ type: 1, slope: 2, q: 0.7071 });
    N.xap.set({ type: 5, slope: 1, q: 0.7071 });
    N.xmid.set({ type: 0, slope: 2, q: 0.7071 }); N.xtop.set({ type: 1, slope: 2, q: 0.7071 });
    for (const c of N.comp) c.set({ knee: 6, lookahead: 0, sidechain: 0 });
    for (const key in ui.params) if (/^(meq\.|mb\.)/.test(key)) nativeParam(key);
}
// The FIR of the linear phase EQ, designed here by the same code (the mirror), given to the convolver
let linTimer = 0;
function linearSoon() {
    if (linTimer) return;
    linTimer = setTimeout(() => { linTimer = 0; const h = ui.linearFIR(); N.lin.setImpulse([h, h]); }, 50);
}
// The impulse of the space, when its type or shape changes (a hall takes ~10 ms to make, the spring ~50)
let irTimer = 0, irType = -1;
function impulseSoon() {
    if (irTimer || ui.P["space.type"] < 1) return;
    irTimer = setTimeout(impulseNow, 120);
}
/* The switches of the chain: what the params ask, applied behind the gate of the back when the sound changes */
function chainState() {
    const P = ui.P, on = NATIVE && engine == "native" && P["master.on"] > 0.5;
    const eqOn = on && P["meq.on"] > 0.5, lin = eqOn && P["meq.linear"] > 0.5, mb = on && P["mb.on"] > 0.5;
    const solo = [0, 1, 2].filter((b) => P["mb." + b + ".solo"] > 0.5);
    return {
        eq: eqOn && !lin ? 0 : 1, lin: lin ? 0 : 1, mb: mb ? 0 : 1, direct: mb ? 0 : 1,
        bands: [0, 1, 2].map((b) => mb && (!solo.length || solo.indexOf(b) != -1) ? 1 : 0),
        space: P["space.type"] >= 1 ? 0 : 1, ext: lin ? ui.linearLatency : 0
    };
}
let chain = null;
function applyChain(st) {
    if (!NATIVE) return;
    N.eq.set("bypass", st.eq); N.lin.set("bypass", st.lin); N.space.set("bypass", st.space);
    for (const c of N.comp) c.set("bypass", st.mb);
    N.direct.set("gain", st.direct);
    for (let b = 0; b < 3; b++) N.band[b].set("gain", st.bands[b]);
    chain = st;
}
let rewireTimer = 0, rewired = false;
function rewireSoon() {
    if (rewireTimer || !rewired) return;
    rewireTimer = setTimeout(() => {
        const st = chainState(), cur = JSON.stringify(chain);
        if (JSON.stringify(st) == cur) { rewireTimer = 0; return; }
        if (JSON.stringify(Object.assign({}, st, { space: chain.space })) == cur) {
            // the space alone: its convolver is a send, no fade
            if (st.space == 0) impulseNow();
            applyChain(st); rewireTimer = 0; return;
        }
        backNode.set("p", ["gate", 0]);
        setTimeout(() => {
            rewireTimer = 0;
            const st2 = chainState();
            if (st2.space == 0 && irType != Math.round(ui.P["space.type"])) impulseNow();
            if (st2.lin == 0) { clearTimeout(linTimer); linTimer = 0; const h = ui.linearFIR(); N.lin.setImpulse([h, h]); }
            applyChain(st2);
            ui.P["ext.latency"] = st2.ext;
            backNode.set("p", ["ext.latency", st2.ext, "gate", 1]);
        }, 30);
    }, 0);
}
function impulseNow() {
    clearTimeout(irTimer); irTimer = 0;
    const t0 = performance.now();
    N.space.setImpulse(ui.impulse());
    irType = Math.round(ui.P["space.type"]);
    Rack.irTime = performance.now() - t0;
}
function rewireNow() {
    const st = chainState();
    if (NATIVE) {
        if (st.space == 0) impulseNow();
        const h = ui.linearFIR(); N.lin.setImpulse([h, h]);
    }
    applyChain(st);
    ui.P["ext.latency"] = st.ext;
    backNode.set("p", ["ext.latency", st.ext]);
    rewired = true;
}
function setEngine(e) {
    engine = NATIVE ? e : "js";
    setParam("master.js", engine == "js" ? 1 : 0);
    if (controls._engine) controls._engine.checked = engine == "native";
}
/* }}} */

/* Params: the mirror at once, the audio thread at the next microtask (one message for all that changed) */
let pending = [];
function sendParams() {
    if (!pending.length) return;
    const p = pending;
    pending = [];
    rackSet("p", p);
}
const HOST_KEYS = { "ext.latency": 1, "gate": 1, "master.js": 1 };      // set by the app, not by presets
function setParam(key, value, fromControl) {
    ui.set(key, value);
    // the mirror never plays: apply what waits for a fade at once
    ui.P[key] = +value;
    if (!pending.length) Promise.resolve().then(sendParams);
    pending.push(key, +value);
    nativeParam(key);
    if (!fromControl) syncControl(key);
    paintViews();
}

/* Volume of the whole application (--volume=0..1, --mute), on top of the output gain */
let appVolume = 1;
if (flag("mute")) appVolume = 0;
else if (arg("volume", null) !== null) appVolume = Math.max(0, Math.min(1, parseFloat(arg("volume", "1")) || 0));
try { dsp.volume = appVolume; } catch (e) { /* older builds */ }
/* }}} */

/* {{{ Presets: the values that differ from the defaults */
const PRESETS = {
    init: {},
    "warm bus": {
        "tube.m.pentode": 4, "tube.m.triode": 3.5, "tube.s.pentode": 2, "tube.s.triode": 2, "tube.m.air": 2, "tube.s.air": 4, "tube.density": 0.3,
        "noise.on": 0, "wobble.amount": 0.12, "distort.on": 0, "digital.on": 0, "space.on": 0, "magnetic.amount": 0.1,
        "lim.gain": 4
    },
    "tape dream": {
        "tube.m.pentode": 3, "tube.m.triode": 5, "tube.calib": 0, "noise.type": 1, "noise.amount": 0.35, "wobble.amount": 0.55, "wobble.flux": 0.5,
        "distort.type": 1, "distort.amount": 0.45, "space.amount": 0.3, "space.decay": 0.55, "magnetic.amount": 0.5, "magnetic.dropouts": 0.5,
        "magnetic.flux": 0.4, "eq.tone": -0.3, "lim.gain": 3
    },
    crushed: {
        "tube.m.pentode": 8, "tube.m.triode": 7, "tube.s.pentode": 6, "tube.s.triode": 6, "tube.m.bias": 0.5,
        "noise.amount": 0.5, "digital.on": 1, "digital.amount": 0.6, "digital.balance": 0.35, "digital.smooth": 0, "distort.amount": 0.6,
        "space.amount": 0.1, "wobble.amount": 0.2, "eq.lowcut": 90, "eq.highcut": 9000, "lim.gain": 6
    },
    "loud master": {
        "tube.m.pentode": 2.5, "tube.m.triode": 2, "tube.s.pentode": 1.5, "tube.s.triode": 1.5, "tube.s.air": 3, "tube.width": 1.2, "tube.mono": 120,
        "colour.on": 0, "meq.1.gain": 2, "meq.3.gain": -1.5, "meq.5.gain": 2.5, "meq.0.on": 1,
        "mb.0.thr": -22, "mb.1.thr": -20, "mb.2.thr": -24, "lim.gain": 9
    }
};
/* }}} */

/* {{{ Building the panels */
const controls = {};      // param -> element
const views = {};

function box(dir, style) {
    const e = Elements.Create("section", {});
    Object.assign(e.style, { flexDirection: dir, alignItems: "center", gap: 8 }, style || {});
    return e;
}
const rowOf = (style) => box("row", style);
const colOf = (style) => box("column", style);
function panel(props, style) {
    const p = PluginUI.create("panel", props);
    Object.assign(p.style, { flexDirection: "row", gap: 10 }, style || {});
    return p;
}
function label(text, o) {
    return PluginUI.create("rack-label", Object.assign({ caption: text }, o || {}));
}

/*
    A knob bound to a param: o = { label, size, taper, unit, decimals, step, bipolar, names (stepped choices), format,
    min, max (else the range of the param) }
*/
function knob(parent, key, o) {
    const p = ui.params[key];
    const k = PluginUI.create("knob", {
        label: o.label, size: o.size || 40, min: o.min !== undefined ? o.min : p[1], max: o.max !== undefined ? o.max : p[2],
        value: ui.P[key], defaultValue: p[0], taper: o.taper || "lin", unit: o.unit || "", step: o.names ? 1 : (o.step || 0),
        decimals: o.decimals !== undefined ? o.decimals : -1, bipolar: !!o.bipolar, readout: !!o.readout
    });
    if (o.accent) k.accent = o.accent;
    if (o.names) k.format = (v) => o.names[Math.round(v)] || String(v);
    else if (o.format) k.format = o.format;
    k.on("input", (e) => setParam(key, e.value, true));
    controls[key] = k;
    parent.add(k);
    return k;
}
function toggle(parent, key, o) {
    const b = PluginUI.create("button", { label: o.label, shape: o.shape || "led", size: o.size || 18, checked: ui.P[key] > 0.5 });
    if (o.color) b.color = o.color;
    b.on("toggle", (e) => setParam(key, e.on ? 1 : 0, true));
    controls[key] = b;
    parent.add(b);
    return b;
}
function syncControl(key) {
    const c = controls[key];
    if (!c) return;
    const v = ui.get(key);
    if ("options" in c && "index" in c) c.index = Math.round(v);
    else if ("checked" in c && !("min" in c)) c.checked = v > 0.5;
    else c.value = v;
}
function grow(el, g, style) {
    el.style.flexGrow = g;
    el.style.alignSelf = "stretch";
    Object.assign(el.style, style || {});
    return el;
}

const root = document.getElementById("root");

/* ---- Top bar: source, transport, A/B, presets, numbers */
const topBar = panel({ look: "flat", theme: "black" }, { alignItems: "center", height: 66, flexShrink: 0, paddingLeft: 14, paddingRight: 14 });
root.add(topBar);
{
    const brand = colOf({ alignItems: "flex-start", gap: 0 });
    brand.add(label("ANALOG RACK", { size: 17, spacing: 3, color: "#f2efe8" }));
    brand.add(label("tube  /  colour  /  master", { size: 10, strong: false, color: "#7d828c" }));
    topBar.add(brand);
    topBar.add(grow(rowOf(), 0, { width: 18 }));

    const src = rowOf({ gap: 6 });
    const loopBtn = PluginUI.create("button", { label: "LOOP", shape: "key", size: 26, checked: true });
    const fileBtn = PluginUI.create("button", { label: "FILE", shape: "key", size: 26, checked: false });
    const openBtn = PluginUI.create("button", { label: "OPEN", shape: "key", size: 26, momentary: true });
    const playBtn = PluginUI.create("button", { label: "PLAY", shape: "key", size: 26, checked: true, color: "#3ddc7a" });
    const name = PluginUI.create("display", { mode: "lcd", chars: 22, size: 13, value: "built-in loop, 90 BPM" });
    controls._loop = loopBtn; controls._file = fileBtn; controls._play = playBtn; controls._name = name;
    loopBtn.on("toggle", (e) => useSource(e.on ? "loop" : "file"));
    fileBtn.on("toggle", (e) => useSource(e.on ? "file" : "loop"));
    openBtn.on("toggle", (e) => { if (e.on) openFile(); });
    playBtn.on("toggle", (e) => setPlaying(e.on));
    for (const b of [loopBtn, fileBtn, openBtn]) src.add(b);
    src.add(name);
    src.add(playBtn);
    topBar.add(src);
    topBar.add(grow(rowOf(), 1));

    const ab = rowOf({ gap: 8 });
    const bypass = PluginUI.create("button", { label: "A / B", shape: "key", size: 30, checked: false, color: "#ffb347" });
    bypass.on("toggle", (e) => setParam("bypass", e.on ? 1 : 0, true));
    controls.bypass = bypass;
    ab.add(bypass);
    toggle(ab, "match", { label: "MATCH" });
    knob(ab, "out.gain", { label: "OUTPUT", size: 34, unit: "dB", decimals: 1, bipolar: true });
    topBar.add(ab);
    topBar.add(grow(rowOf(), 1));

    const presets = rowOf({ gap: 4 });
    for (const name of Object.keys(PRESETS)) {
        const b = PluginUI.create("button", { label: name.toUpperCase(), shape: "key", size: 24, momentary: true });
        b.on("toggle", (e) => { if (e.on) applyPreset(name); });
        presets.add(b);
    }
    topBar.add(presets);
    topBar.add(grow(rowOf(), 1));

    const nums = rowOf({ gap: 10 });
    const n1 = colOf({ gap: 2 }), n2 = colOf({ gap: 2 }), n3 = colOf({ gap: 2 });
    views.lufs = PluginUI.create("display", { digits: 5, size: 22, value: "-----" });
    views.cpu = PluginUI.create("display", { digits: 4, size: 14, value: "----" });
    views.lat = PluginUI.create("display", { digits: 5, size: 14, value: "-----" });
    n1.add(views.lufs); n1.add(label("LUFS SHORT", { size: 9, color: "#7d828c" }));
    n2.add(views.cpu); n2.add(label("CPU %", { size: 9, color: "#7d828c" }));
    n3.add(views.lat); n3.add(label("LATENCY MS", { size: 9, color: "#7d828c" }));
    nums.add(n1); nums.add(n2); nums.add(n3);
    topBar.add(nums);
}

/* ---- Tube M/S */
const AMBER = "#ffae42", ICE = "#7cc8ff";
const tubeUnit = panel({ look: "rack", screws: true, theme: "black", title: "Tube  M/S" }, { flexGrow: 1.25, alignItems: "stretch", minHeight: 300 });
root.add(tubeUnit);
function tubeChannel(c, color) {
    const q = "tube." + c + ".";
    const col = colOf({ gap: 6, justifyContent: "center" });
    const head = rowOf({ gap: 10 });
    head.add(label(c == "m" ? "MID" : "SIDE", { size: 13, spacing: 2, color }));
    toggle(head, q + "on", { label: "ON", color });
    toggle(head, q + "alt", { label: "ALT" });
    toggle(head, q + "solo", { label: "SOLO" });
    col.add(head);
    const big = rowOf({ gap: 14 });
    knob(big, q + "pentode", { label: "PENTODE", size: 58, decimals: 1, accent: color, readout: true });
    knob(big, q + "triode", { label: "TRIODE", size: 58, decimals: 1, accent: color, readout: true });
    col.add(big);
    const small = rowOf({ gap: 6 });
    knob(small, q + "bias", { label: "BIAS", size: 34, bipolar: true, decimals: 2 });
    knob(small, q + "sat", { label: "FOCUS", size: 34, decimals: 1 });
    knob(small, q + "freq", { label: "FREQ", size: 34, taper: "log", unit: "Hz" });
    knob(small, q + "q", { label: "WIDTH", size: 34, decimals: 2 });
    col.add(small);
    const small2 = rowOf({ gap: 6 });
    knob(small2, q + "air", { label: "AIR", size: 34, decimals: 1 });
    knob(small2, q + "out", { label: "OUT", size: 34, unit: "dB", decimals: 1, bipolar: true });
    col.add(small2);
    return col;
}
{
    tubeUnit.add(tubeChannel("m", AMBER));
    const center = colOf({ flexGrow: 1, alignItems: "stretch", gap: 8 });
    const tubes = rowOf({ justifyContent: "center", gap: 18 });
    views.tubes = [];
    const tubeNames = ["M PENTODE", "M TRIODE", "S PENTODE", "S TRIODE"];
    for (let i = 0; i < 4; i++) {
        const c = colOf({ gap: 2 });
        const tb = PluginUI.create("tube", { size: 100, glow: 0.1, color: i < 2 ? AMBER : ICE });
        views.tubes.push(tb);
        c.add(tb);
        c.add(label(tubeNames[i], { size: 8, color: "#8a8f99" }));
        tubes.add(c);
    }
    center.add(tubes);
    const disp = rowOf({ flexGrow: 1, alignItems: "stretch", gap: 8 });
    views.curve = grow(PluginUI.create("rack-curve", { color: AMBER, color2: ICE }), 1, { minHeight: 120 });
    views.harm = grow(PluginUI.create("rack-harmonics", { color: AMBER, color2: ICE }), 1.2, { minHeight: 120 });
    disp.add(views.curve); disp.add(views.harm);
    center.add(disp);
    tubeUnit.add(center);
    tubeUnit.add(tubeChannel("s", ICE));

    const glob = colOf({ gap: 6, justifyContent: "center" });
    const g1 = rowOf({ gap: 8 });
    toggle(g1, "tube.on", { label: "TUBES" });
    toggle(g1, "tube.ms", { label: "M/S" });
    toggle(g1, "tube.link", { label: "LINK" });
    glob.add(g1);
    const g2 = rowOf({ gap: 6 });
    knob(g2, "tube.os", { label: "OVERSAMPLE", size: 34, names: ["1x", "2x", "4x", "8x"] });
    knob(g2, "tube.calib", { label: "CALIB", size: 34, names: ["DARK", "FLAT", "BRIGHT"] });
    knob(g2, "tube.density", { label: "DENSITY", size: 34, bipolar: true, decimals: 2 });
    glob.add(g2);
    const g3 = rowOf({ gap: 6 });
    knob(g3, "tube.mono", { label: "MONO", size: 34, taper: "log", unit: "Hz", format: (v) => v < 21 ? "OFF" : PluginUI.formatValue(v, "Hz") });
    knob(g3, "tube.width", { label: "WIDTH", size: 34, decimals: 2 });
    knob(g3, "tube.mix", { label: "MIX", size: 34, format: (v) => Math.round(v * 100) + " %" });
    knob(g3, "tube.out", { label: "OUTPUT", size: 34, unit: "dB", decimals: 1, bipolar: true });
    glob.add(g3);
    const meters = rowOf({ gap: 8, alignItems: "flex-end" });
    // 0 VU at -10 dBFS: music mastered around -14 LUFS sits near 0
    views.vuIn = PluginUI.create("vu", { size: 118, label: "IN", reference: -10, theme: "cream" });
    views.vuOut = PluginUI.create("vu", { size: 118, label: "OUT", reference: -10, theme: "cream" });
    views.ppm = PluginUI.create("meter", { channels: 4, segments: 30, length: 82, thickness: 4, release: 13, hold: 1.5, floor: -48, ceil: 3 });
    const ppmCol = colOf({ gap: 2 });
    ppmCol.add(views.ppm); ppmCol.add(label("PPM", { size: 8, color: "#8a8f99" }));
    meters.add(views.vuIn); meters.add(views.vuOut); meters.add(ppmCol);
    glob.add(meters);
    tubeUnit.add(glob);
}

/* ---- Colour */
const CREAM_ACC = "#d0743c";
// the cream of the kit, with darker labels: they sit on the tinted modules
PluginUI.defineTheme("rack-cream", "cream", { label: "#5e5546", dim: "#8c8474" });
const colourUnit = panel({ look: "rack", screws: true, theme: "rack-cream", title: "Colour" }, { flexGrow: 1, alignItems: "stretch", minHeight: 250 });
root.add(colourUnit);
{
    const MODULES = [
        ["noise", "Noise", "#d9b49c", [["noise.type", { label: "TYPE", names: ["VINYL", "TAPE", "HISS", "HUM"] }], ["noise.tone", { label: "TONE", bipolar: true, decimals: 2 }], ["noise.duck", { label: "DUCK", decimals: 2 }]]],
        ["wobble", "Wobble", "#aebbd0", [["wobble.balance", { label: "WOW / FLUT", decimals: 2 }], ["wobble.wowRate", { label: "RATE", unit: "Hz", decimals: 2, taper: "log" }], ["wobble.stereo", { label: "STEREO", decimals: 2 }]]],
        ["distort", "Distort", "#e0a48f", [["distort.type", { label: "TYPE", names: ["TUBE", "TAPE"] }], ["distort.focus", { label: "FOCUS", bipolar: true, decimals: 2 }], ["distort.mix", { label: "MIX", format: (v) => Math.round(v * 100) + " %" }]]],
        ["digital", "Digital", "#a9cbb5", [["digital.balance", { label: "RATE / BITS", decimals: 2 }], ["digital.smooth", { label: "ANTI-ALIAS", names: ["OFF", "ON"] }], ["digital.mix", { label: "MIX", format: (v) => Math.round(v * 100) + " %" }]]],
        ["space", "Space", "#bdbbe0", [["space.decay", { label: "DECAY", decimals: 2 }], ["space.predelay", { label: "PRE", unit: "ms", decimals: 0 }], ["space.focus", { label: "BRIGHT", decimals: 2 }]]],
        ["magnetic", "Magnetic", "#d6c68f", [["magnetic.balance", { label: "WEAR / FLUT", decimals: 2 }], ["magnetic.dropouts", { label: "DROPOUTS", decimals: 2 }], ["magnetic.stereo", { label: "STEREO", decimals: 2 }]]]
    ];
    const mods = rowOf({ flexGrow: 1, alignItems: "stretch", gap: 8 });
    views.amounts = {};
    for (const [key, title, tint, extra] of MODULES) {
        const m = PluginUI.create("panel", { look: "module", title, tint });
        Object.assign(m.style, { flexDirection: "column", alignItems: "center", gap: 4, flexGrow: 1 });
        const head = rowOf({ gap: 8 });
        toggle(head, key + ".on", { label: "ON", color: "#ff7a2a" });
        knob(head, key + ".flux", { label: "FLUX", size: 26, format: (v) => Math.round(v * 100) + " %" });
        m.add(head);
        views.amounts[key] = knob(m, key + ".amount", { label: "AMOUNT", size: 54, accent: CREAM_ACC, format: (v) => Math.round(v * 100) + " %" });
        if (key == "space") {
            // the FDN (JS), or an impulse through the native convolver
            const sel = PluginUI.create("selector", { options: NATIVE ? "FDN|ROOM|PLATE|HALL|SPRING" : "FDN", index: ui.P["space.type"], w: 104, size: 18 });
            sel.on("input", (e) => setParam("space.type", e.value, true));
            controls["space.type"] = sel;
            m.add(sel);
        }
        const ex = rowOf({ gap: 4 });
        for (const [k, o] of extra) knob(ex, k, Object.assign({ size: 28 }, o));
        m.add(ex);
        mods.add(m);
    }
    colourUnit.add(mods);
    const right = colOf({ gap: 6, alignItems: "stretch" });
    const r1 = rowOf({ gap: 10 });
    toggle(r1, "colour.on", { label: "COLOUR" });
    knob(r1, "colour.magnitude", { label: "MAGNITUDE", size: 62, accent: CREAM_ACC, format: (v) => Math.round(v * 100) + " %", readout: true });
    right.add(r1);
    views.scope = grow(PluginUI.create("rack-scope", { color: "#e8a35a", theme: "black" }), 1, { minHeight: 70, width: 330 });
    right.add(views.scope);
    const eq = rowOf({ gap: 4 });
    knob(eq, "eq.lowcut", { label: "LOW CUT", size: 28, taper: "log", unit: "Hz", format: (v) => v < 21 ? "OFF" : PluginUI.formatValue(v, "Hz") });
    knob(eq, "eq.highcut", { label: "HIGH CUT", size: 28, taper: "log", unit: "Hz", format: (v) => v > 19999 ? "OFF" : PluginUI.formatValue(v, "Hz") });
    knob(eq, "eq.tone", { label: "TONE", size: 28, bipolar: true, decimals: 2 });
    knob(eq, "eq.width", { label: "WIDTH", size: 28, decimals: 2 });
    knob(eq, "eq.gain", { label: "GAIN", size: 28, unit: "dB", decimals: 1, bipolar: true });
    right.add(eq);
    colourUnit.add(right);
}

/* ---- Master */
const GLASS = "#5ee8e1";
const masterUnit = panel({ look: "rack", screws: true, theme: "glass", title: "Master" }, { flexGrow: 1.25, alignItems: "stretch", minHeight: 290 });
root.add(masterUnit);
{
    const eqCol = colOf({ flexGrow: 1.4, alignItems: "stretch", gap: 6 });
    const eqHead = rowOf({ gap: 10 });
    toggle(eqHead, "master.on", { label: "MASTER" });
    toggle(eqHead, "meq.on", { label: "EQ" });
    toggle(eqHead, "meq.linear", { label: "LINEAR PHASE" });
    if (NATIVE) {
        // the EQ and the 3 bands: C++ nodes (on) or the JS of the rack (off), the same sound (see the selftest)
        const eb = PluginUI.create("button", { label: "C++", shape: "led", size: 18, checked: engine == "native" });
        eb.on("toggle", (e) => setEngine(e.on ? "native" : "js"));
        controls._engine = eb;
        eqHead.add(eb);
    }
    eqHead.add(label("drag a band, wheel: Q, double click: on / off", { size: 9, strong: false, color: "#7d88a6" }));
    eqCol.add(eqHead);
    views.eq = grow(PluginUI.create("rack-eq", { color: GLASS }), 1, { minHeight: 140 });
    views.eq.on("band", (e) => setParam(e.key, e.value));
    eqCol.add(views.eq);
    masterUnit.add(eqCol);

    const mb = colOf({ gap: 4, justifyContent: "center" });
    const mbHead = rowOf({ gap: 8 });
    toggle(mbHead, "mb.on", { label: "3 BANDS" });
    knob(mbHead, "mb.x1", { label: "X LOW", size: 28, taper: "log", unit: "Hz" });
    knob(mbHead, "mb.x2", { label: "X HIGH", size: 28, taper: "log", unit: "Hz" });
    knob(mbHead, "mb.mix", { label: "MIX", size: 28, format: (v) => Math.round(v * 100) + " %" });
    mb.add(mbHead);
    const bandColors = ["#ff8a5c", "#ffd166", "#7ee8a1"], bandNames = ["LOW", "MID", "HIGH"];
    for (let b = 0; b < 3; b++) {
        const r = rowOf({ gap: 4 });
        r.add(label(bandNames[b], { size: 10, color: bandColors[b] }));
        knob(r, "mb." + b + ".thr", { label: "THRESH", size: 28, unit: "dB", decimals: 1, accent: bandColors[b] });
        knob(r, "mb." + b + ".ratio", { label: "RATIO", size: 28, taper: "log", decimals: 1, format: (v) => v.toFixed(1) + ":1", accent: bandColors[b] });
        knob(r, "mb." + b + ".att", { label: "ATTACK", size: 24, taper: "log", unit: "ms", decimals: 1 });
        knob(r, "mb." + b + ".rel", { label: "RELEASE", size: 24, taper: "log", unit: "ms", decimals: 0 });
        knob(r, "mb." + b + ".gain", { label: "GAIN", size: 24, unit: "dB", decimals: 1, bipolar: true });
        toggle(r, "mb." + b + ".solo", { label: "S" });
        mb.add(r);
    }
    masterUnit.add(mb);

    const grCol = colOf({ flexGrow: 1, alignItems: "stretch", gap: 6 });
    views.gr = grow(PluginUI.create("rack-gr", {}), 1, { minHeight: 90 });
    grCol.add(views.gr);
    const lim = rowOf({ gap: 4, justifyContent: "center" });
    toggle(lim, "lim.on", { label: "LIMIT" });
    toggle(lim, "lim.tp", { label: "TRUE PEAK" });
    knob(lim, "lim.gain", { label: "DRIVE", size: 34, unit: "dB", decimals: 1, accent: GLASS });
    knob(lim, "lim.ceiling", { label: "CEILING", size: 30, unit: "dB", decimals: 1 });
    knob(lim, "lim.release", { label: "RELEASE", size: 28, taper: "log", unit: "ms", decimals: 0 });
    knob(lim, "lim.look", { label: "LOOK", size: 28, unit: "ms", decimals: 1 });
    grCol.add(lim);
    masterUnit.add(grCol);

    views.loud = grow(PluginUI.create("rack-loudness", { color: GLASS, target: -14 }), 1, { minHeight: 140, minWidth: 330 });
    masterUnit.add(views.loud);
}
/* }}} */

/* {{{ Presets */
function applyPreset(name) {
    const p = PRESETS[name] || {};
    for (const key in ui.params) {
        if (key == "source" || key == "loop.play" || key == "bypass" || key == "match" || key == "out.gain" || key == "loop.level" || HOST_KEYS[key]) continue;
        const v = key in p ? p[key] : ui.params[key][0];
        if (ui.get(key) !== v) setParam(key, v);
    }
    rackSet("resetLoudness", 1);
}
/* }}} */

/* {{{ Source and transport */
let source = "loop", playing = true, fileName = arg("file", null), fileReady = false, fileError = null;
function useSource(s) {
    source = s;
    controls._loop.checked = s == "loop";
    controls._file.checked = s == "file";
    setParam("source", s == "loop" ? 1 : 0);
    if (s == "loop") {
        try { fileNode.pause(); } catch (e) {}
        controls._name.value = "built-in loop, 90 BPM";
    } else {
        if (!fileName) { openFile(); return; }
        controls._name.value = fileError || fileName.split(/[\\/]/).pop();
    }
    setPlaying(playing);
}
function setPlaying(on) {
    playing = on;
    if (on) { try { clockNode.play(); } catch (e) {} }
    controls._play.checked = on;
    setParam("loop.play", on ? 1 : 0);
    if (source == "file" && fileReady) { try { on ? fileNode.play() : fileNode.pause(); } catch (e) {} }
    if (on) wake();
}
function loadFile(path) {
    fileName = path;
    fileReady = false;
    controls._name.value = "opening " + path.split(/[\\/]/).pop();
    try {
        fileNode.open(path);
    } catch (e) {
        controls._name.value = "cannot open: " + e;
    }
}
fileNode.addEventListener("ready", () => {
    console.log("[analog-rack] file ready: " + fileName + ", " + (fileNode.duration || 0).toFixed(1) + " s");
    fileReady = true;
    controls._name.value = fileName.split(/[\\/]/).pop();
    if (source == "file" && playing) fileNode.play();
});
fileNode.addEventListener("error", (e) => {
    // nidium only reads the files of the application's directories (and <access>): a file chosen elsewhere fails
    fileError = "can't read it: copy it into analog-rack/media";
    console.log("[analog-rack] file: " + (e && (e.message || e.code || e.error)) + " (" + fileName + ")");
    controls._name.value = fileError;
});
fileNode.addEventListener("play", () => console.log("[analog-rack] file plays"));
fileNode.addEventListener("end", () => {
    // a file loops
    if (source == "file" && playing) { try { fileNode.position = 0; fileNode.play(); } catch (e) {} }
});
function openFile() {
    controls._file.checked = source == "file";
    try {
        window.openFileDialog(["wav", "mp3", "flac", "ogg", "aac", "m4a", "opus"], (files) => {
            if (!files || !files.length) return;
            const f = files[0];
            loadFile(typeof f == "string" ? f : (f.path || f.name || String(f)));
            useSource("file");
        });
    } catch (e) {
        controls._name.value = "no file dialog: --file=<path>";
    }
}
/* }}} */

/* {{{ Meters: the reports of the audio thread, drawn at each frame while they come */
const spec = { re: new Float64Array(4096), im: new Float64Array(4096), win: new Float64Array(4096), out: new Float32Array(2049) };
for (let i = 0; i < 4096; i++) spec.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 4095);
spec.out.fill(-120);
function spectrumOf(samples) {
    const { re, im, win, out } = spec;
    for (let i = 0; i < 4096; i++) { re[i] = samples[i] * win[i]; im[i] = 0; }
    ui.fft(re, im, 4096, false);
    const k = 2 / 2048;      // Hann: coherent gain 0.5
    for (let b = 0; b <= 2048; b++) {
        const d = 20 * Math.log10(Math.hypot(re[b], im[b]) * k + 1e-9);
        out[b] = d > out[b] ? d : out[b] + (d - out[b]) * 0.35;
    }
    return out;
}
const stats = { reports: 0, cpu: [], back: [], cpuMax: 0, lastReport: 0, stoppedAt: 0 };
let animating = false;
let readyCount = 0;
function onRackMessage(ev) {
    const d = ev.data;
    if (!d) return;
    if (d.error) { Rack.error = d.error; console.log("[analog-rack] " + d.error); return; }
    if (d.ready) {
        Rack.perf = d.perf;
        if (++readyCount == 2) { Rack.ready = true; if (onReady) onReady(); }
        return;
    }
    if (d.front) { Rack.front = d.front; return; }
    if (d.meter) {
        // the back's report (output, loudness, limiter, match), with the front's (input, tubes, colour)
        const M = d.meter, F = Rack.front;
        if (F) {
            M.inPk = F.inPk; M.inRms = F.inRms; M.glow = F.glow; M.curve = F.curve; M.gr = F.gr; M.colour = F.colour;
            M.lufs.inS = F.lufs.inS;
            M.cpu += F.cpu; M.cpuMax += F.cpuMax;
            M.cpuFront = F.cpu;
        }
        if (NATIVE && engine == "native") for (let b = 0; b < 3; b++) M.mbGr[b] = ui.P["mb.on"] > 0.5 && ui.P["master.on"] > 0.5 ? Math.max(0, N.comp[b].meter("reduction") || 0) : 0;
        Rack.meter = M; Rack.latency = M.latency;
        if (M.watch) Rack.watch = M.watch;
        stats.reports++;
        stats.lastReport = performance.now();
        stats.cpu.push(M.cpu);
        stats.back.push(M.cpu - (M.cpuFront || 0));
        if (stats.cpu.length > 400) stats.cpu.shift();
        if (M.cpuMax > stats.cpuMax) stats.cpuMax = M.cpuMax;
        if (d.scope) { Rack.scope = d.scope; Rack.spectrum = spectrumOf(d.scope); }
        newReport = true;
        wake();
    }
}
frontNode.addEventListener("message", onRackMessage);
backNode.addEventListener("message", onRackMessage);
let newReport = false, lastCpuText = 0;
function wake() {
    if (animating) return;
    animating = true;
    requestAnimationFrame(frame);
}
function frame() {
    const M = Rack.meter;
    const t = performance.now();
    if (M && newReport) {
        newReport = false;
        views.vuIn.input(Math.max(M.inRms[0], M.inRms[1]));
        views.vuOut.input(Math.max(M.outRms[0], M.outRms[1]));
        views.ppm.input(M.inPk[0], M.inPk[1], M.outPk[0], M.outPk[1]);
        for (let i = 0; i < 4; i++) {
            // the heaters glow a little when idle; the plates follow the swing of the grid
            const g = Math.min(1, 0.14 + Math.sqrt(M.glow[i]) * 1.1);
            views.tubes[i].glow += (g - views.tubes[i].glow) * 0.5;
        }
        views.gr.push([M.mbGr[0], M.mbGr[1], M.mbGr[2], M.limGr]);
        views.loud.push(M.lufs.m, M.lufs.s, M.lufs.i, M.tp > 0 ? 20 * Math.log10(M.tp) : -70);
        views.curve.requestPaint(); views.harm.requestPaint(); views.eq.requestPaint(); views.scope.requestPaint();
        for (const k in views.amounts) {
            const idx = ["noise", "wobble", "distort", "digital", "space", "magnetic"].indexOf(k);
            views.amounts[k].live = ui.P[k + ".on"] > 0.5 && ui.P["colour.on"] > 0.5 ? M.colour[idx] : NaN;
        }
        if (t - lastCpuText > 250) {
            lastCpuText = t;
            views.lufs.value = M.lufs.s <= -69 ? "-----" : M.lufs.s.toFixed(1);
            const avg = stats.cpu.slice(-30).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(30, stats.cpu.length));
            views.cpu.value = dsp.cpuLoad !== undefined ? (dsp.cpuLoad * 100).toFixed(1) : (avg / (BLOCK / SR * 1000) * 100).toFixed(1);
            const lat = (dsp.latency || 0) * 1000 + M.latency / SR * 1000;
            views.lat.value = lat.toFixed(1);
        }
        // stopped for 1.5 s (the tail of the space, the noise, as a tape machine stopped): the graph and the
        // frames rest, the meters fall
        if (playing) stats.stoppedAt = t;
        else if (t - stats.stoppedAt > 1500) {
            try { clockNode.pause(); } catch (e) {}
            views.vuIn.input(0); views.vuOut.input(0); views.ppm.input(0, 0, 0, 0);
            for (const tb of views.tubes) tb.glow = 0.08;
            animating = false;
            return;
        }
    }
    if (t - stats.lastReport > 600) { animating = false; return; }
    requestAnimationFrame(frame);
}
function paintViews() {
    for (const k of ["curve", "harm", "eq"]) if (views[k]) views[k].requestPaint();
}
/* }}} */

/* {{{ Start */
let onReady = null;
function start() {
    const boot = { source: String(AnalogRackDSP), sampleRate: dsp.sampleRate, every: METER_EVERY };
    frontNode.set("boot", Object.assign({ options: { role: "front" }, send: NATIVE }, boot));
    backNode.set("boot", Object.assign({ options: { role: "back" } }, boot));
    nativeInit();
    const preset = arg("preset", "warm bus").replace(/[-_]/g, " ");     // --preset=tape-dream
    if (PRESETS[preset]) applyPreset(preset);
    setEngine(engine);
    rewireNow();
    if (fileName) { loadFile(fileName); useSource("file"); } else useSource("loop");
    clockNode.play();
    wake();
}
/* }}} */

/* {{{ --selftest: the offline checks, then the live ones */
function selftest() {
    const log = (s) => console.log("[selftest] " + s);
    let failures = 0;
    const check = (name, ok, detail) => { if (!ok) failures++; log((ok ? "ok    " : "FAIL  ") + name + (detail ? "  " + detail : "")); };
    log("offline (main thread, the code of the audio thread):");
    const off = AnalogRackSelftest(AnalogRackDSP, log);
    failures += off.failures;
    log("live (audio thread, " + BLOCK + " samples at " + dsp.sampleRate + " Hz):");
    const t0 = performance.now();
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const mouse = (...a) => window.simulateMouse(...a);
    // UI.windowRect() is in the units of the layout: the rack is scaled from the top left corner of the window
    const toWindow = (x, y) => { const z = root.scale || 1; return [Math.round(x * z), Math.round(y * z)]; };
    const center = (el) => {
        const r = UI.windowRect(el), g = el.geometry ? el.geometry() : null;
        return toWindow(r.left + (g && g.cx !== undefined ? g.cx : r.width / 2), r.top + (g && g.cy !== undefined ? g.cy : r.height / 2));
    };
    // The panel used as a user would: a knob dragged, A/B pressed, a band of the EQ dragged
    async function uiChecks() {
        const k = controls["tube.m.pentode"], before = ui.P["tube.m.pentode"];
        let [x, y] = center(k);
        mouse("move", x, y); await wait(60);
        mouse("down", x, y); await wait(60);
        for (let i = 1; i <= 6; i++) { mouse("move", x, y - i * 12); await wait(30); }
        mouse("up", x, y - 72); await wait(100);
        check("ui: dragging the PENTODE knob up drives harder", ui.P["tube.m.pentode"] > before + 1, before.toFixed(2) + " -> " + ui.P["tube.m.pentode"].toFixed(2));
        [x, y] = center(controls.bypass);
        const press = async () => { mouse("move", x, y); await wait(40); mouse("down", x, y); await wait(60); mouse("up", x, y); await wait(150); };
        await press();
        const b1 = ui.P.bypass;
        await press();
        check("ui: A/B toggles the bypass", b1 == 1 && ui.P.bypass == 0, "after one press " + b1 + ", after two " + ui.P.bypass);
        const eq = views.eq, r = UI.windowRect(eq), h = eq.handle(3), g0 = ui.P["meq.3.gain"];
        [x, y] = toWindow(r.left + h.x, r.top + h.y);
        mouse("move", x, y); await wait(60);
        mouse("down", x, y); await wait(60);
        for (let i = 1; i <= 5; i++) { mouse("move", x + i * 6, y - i * 8); await wait(30); }
        mouse("up", x + 30, y - 40); await wait(100);
        check("ui: dragging EQ band 2 up and right", ui.P["meq.3.gain"] > g0 + 2 && ui.P["meq.3.freq"] > 1200, "gain " + g0 + " -> " + ui.P["meq.3.gain"].toFixed(1) + " dB, freq " + ui.P["meq.3.freq"].toFixed(0) + " Hz");
        backNode.set("watch", ["tube.m.pentode", "meq.3.gain", "bypass"]);
        await wait(300);
        const w = Rack.watch || [];
        check("ui: the audio thread has the same values", w.length == 3 && Math.abs(w[0] - ui.P["tube.m.pentode"]) < 1e-6 && Math.abs(w[1] - ui.P["meq.3.gain"]) < 1e-6 && w[2] == 0,
              "pentode " + (w[0] !== undefined ? w[0].toFixed(2) : "?") + ", band 2 " + (w[1] !== undefined ? w[1].toFixed(1) : "?") + " dB");
    }
    /* The native master against the JS one, on the same signal: a probe node gets what enters the chain (the front's
       wet) and what leaves it, runs the JS EQ and 3 bands (masterEqMb) on the first, and sums the difference */
    let probeListener = null;
    // the probe: the native chain's output (in 0, 1) and its input (2, 3); asleep (silent) between two tests
    const probe = probeNode;
    if (probe) {
        probe.assignSetter(function(key, value, scope) {
            if (key == "sleep") { this.r = null; return; }
            if (key != "boot") return;
            const r = (0, eval)("(" + value.source + ")")(value.sampleRate, {});
            for (let i = 0; i < value.p.length; i += 2) r.set(value.p[i], value.p[i + 1]);
            this.r = r; this.align = value.align; this.skip = value.skip;
            this.ring = [new Float32Array(8192), new Float32Array(8192)]; this.qing = [new Float32Array(8192), new Float32Array(8192)]; this.w = 0;
            this.a = new Float32Array(4096); this.b = new Float32Array(4096);
            this.lags = value.lags; this.res = new Float64Array(value.lags.length); this.ref = 0; this.n = 0; this.k = 0;
        });
        probe.assignProcessor(function(frames, scope) {
            const r = this.r;
            const d = frames.data, n = frames.size;
            if (!r) { d[0].fill(0); d[1].fill(0); return; }
            const a = this.a.subarray(0, n), b = this.b.subarray(0, n);
            a.set(d[2].subarray(0, n)); b.set(d[3].subarray(0, n));
            r.masterEqMb(a, b, n);
            const RL = this.ring[0], RR = this.ring[1], QL = this.qing[0], QR = this.qing[1], lags = this.lags, res = this.res;
            let w = this.w;
            for (let i = 0; i < n; i++) {
                RL[w] = d[0][i]; RR[w] = d[1][i]; QL[w] = a[i]; QR[w] = b[i];
                if (this.n + i >= this.skip) {
                    for (let j = 0; j < lags.length; j++) {
                        const g = lags[j], pn = (w - (g > 0 ? g : 0) + 8192) & 8191, pr = (w - (g < 0 ? -g : 0) + 8192) & 8191;
                        const el = RL[pn] - QL[pr], er = RR[pn] - QR[pr];
                        res[j] += el * el + er * er;
                    }
                    this.ref += a[i] * a[i] + b[i] * b[i];
                }
                w = (w + 1) & 8191;
            }
            this.w = w; this.n += n;
            if (++this.k % 16 == 0) this.send({ res: Array.from(res), ref: this.ref, n: this.n });
            d[0].fill(0); d[1].fill(0);
        });
    }
    if (probeNode) probeNode.addEventListener("message", (ev) => { if (probeListener) probeListener(ev.data); });
    async function nullTest(align, seconds) {
        const probe = probeNode;
        let last = null;
        probeListener = (d) => { last = d; };
        const p = [];
        for (const k in ui.P) if (/^(meq|mb)\./.test(k)) p.push(k, ui.P[k]);
        p.push("master.on", 1);
        const lags = [align, align + 1];      // the second one sample off: what a null that means something loses
        probe.set("boot", { source: String(AnalogRackDSP), sampleRate: dsp.sampleRate, p, lags, skip: dsp.sampleRate });
        await wait(seconds * 1000);
        probe.set("sleep", 1);
        if (!last || !(last.ref > 0)) return NaN;
        const dbs = last.res.map((r) => 10 * Math.log10(r / last.ref + 1e-30));
        return { db: dbs[0], off: dbs[1] };
    }
    /* The CPU of the master: the native nodes' own meter (µs per block), the time of the back half (the JS master
       when it runs there), and dsp.cpuLoad (the whole graph, noisy on a busy machine: the engines alternate) */
    const nativeNodes = NATIVE ? [N.eq, N.lin, N.xlo, N.xap, N.xhi, N.xmid, N.xtop, ...N.comp] : [];
    async function cpuOf(seconds) {
        await wait(1200);
        const load = [], us = [], b0 = stats.back.length;
        for (let t = 0; t < seconds * 10; t++) {
            await wait(100);
            load.push(dsp.cpuLoad * 100);
            us.push(nativeNodes.reduce((a, n) => a + (n.meter("cpu") || 0), 0));
        }
        const back = stats.back.slice(b0), mean = (v) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
        return { load: mean(load), native: mean(us), back: mean(back) * 1000 };
    }
    async function nativeChecks() {
        if (!NATIVE) { log("      no native nodes in this build: the master runs in JS"); return; }
        applyPreset("warm bus");
        setParam("meq.0.on", 1); setParam("meq.1.gain", 3); setParam("meq.3.gain", -4); setParam("meq.3.q", 2); setParam("meq.5.gain", 2.5);
        setParam("mb.0.thr", -30); setParam("mb.1.thr", -28); setParam("mb.2.thr", -32);
        await wait(1000);
        let nl = await nullTest(0, 3);
        const gr = Rack.meter ? Rack.meter.mbGr.map((g) => g.toFixed(1)).join(" / ") : "?";
        check("native EQ + 3 band compressors null against the JS ones (minimum phase)", nl.db < -60,
              nl.db.toFixed(1) + " dB (one sample off: " + nl.off.toFixed(1) + "), reduction " + gr + " dB");
        setParam("meq.linear", 1);
        await wait(1000);
        nl = await nullTest(ui.jsLinearLatency - ui.linearLatency, 3);
        check("native linear phase EQ (convolver, the JS FIR) + bands null against the JS ones", nl.db < -60,
              nl.db.toFixed(1) + " dB (one sample off: " + nl.off.toFixed(1) + "), latency " + ui.linearLatency + " samples (JS " + ui.jsLinearLatency + ")");
        setParam("meq.linear", 0);
        // the C++ master and the JS one, in turn (3 rounds), minimum then linear phase
        const cpu = {};
        for (const lin of [0, 1]) for (let round = 0; round < 3; round++) for (const eng of ["native", "js"]) {
            setEngine(eng); setParam("meq.linear", lin);
            const c = await cpuOf(2), k = eng + (lin ? " linear" : "");
            const acc = cpu[k] || (cpu[k] = { load: 0, native: 0, back: 0, n: 0 });
            acc.load += c.load; acc.native += c.native; acc.back += c.back; acc.n++;
        }
        setEngine("native"); setParam("meq.linear", 0);
        for (const k in cpu) { const c = cpu[k]; c.load /= c.n; c.native /= c.n; c.back /= c.n; }
        Rack.cpuCompare = cpu;
        const f = (k) => { const c = cpu[k]; return "cpuLoad " + c.load.toFixed(1) + " %, native nodes " + c.native.toFixed(0) + " us, back half (JS) " + c.back.toFixed(0) + " us"; };
        for (const k of ["native", "js", "native linear", "js linear"]) log("      " + (k + ":").padEnd(15) + f(k));
        // what the master costs: the native nodes, or what the JS master adds to the back half
        const cNat = cpu.native.native + cpu.native.back, cJs = cpu.js.back + cpu.js.native;
        const lNat = cpu["native linear"].native + cpu["native linear"].back, lJs = cpu["js linear"].back + cpu["js linear"].native;
        check("CPU: the C++ master costs less than the JS one (us per block of 512)", cNat < cJs && lNat < lJs,
              "minimum phase " + cNat.toFixed(0) + " vs " + cJs.toFixed(0) + " us, linear " + lNat.toFixed(0) + " vs " + lJs.toFixed(0) + " us (back half and native nodes)");
        // the space through the convolver: a hall rings on after the loop stops
        setParam("space.on", 1); setParam("space.amount", 0.6); setParam("space.type", 3);
        await wait(3000);
        setParam("loop.play", 0);
        await wait(450);
        const M = Rack.meter, tail = 20 * Math.log10(Math.max(M.outRms[0], M.outRms[1]) + 1e-9);
        check("space: the hall (native convolver) rings after the loop stops", tail > -60, "output " + tail.toFixed(1) + " dBFS 0.45 s after, impulse made in " + (Rack.irTime || 0).toFixed(0) + " ms");
        setParam("loop.play", 1);
        applyPreset("warm bus");
        await wait(500);
    }
    onReady = async () => {
        check("audio thread: the DSP boots", true, (performance.now() - t0).toFixed(0) + " ms, performance.now " + (Rack.perf ? "yes" : "no"));
        await wait(800);
        await uiChecks();
        await nativeChecks();
        if (flag("native-only")) { log(failures ? failures + " failure(s)" : "all ok"); if (!flag("hold")) setTimeout(() => window.quit(), 200); return; }
        // what came before: the compilation of the DSP by the engine, the first blocks
        log("      warm-up: worst block " + stats.cpuMax.toFixed(0) + " ms in the first " + ((performance.now() - t0) / 1000).toFixed(1) + " s (the audio thread has no performance.now(): times are Date.now(), 1 ms steps, averaged)");
        stats.cpuMax = 0;
        const u0 = dsp.underruns || 0;
        const phases = [
            // [seconds, what to do at the start, what to measure at the end]
            [6, () => applyPreset("warm bus"), () => {
                const cpu = stats.cpu.slice(-120), avg = cpu.reduce((a, b) => a + b, 0) / cpu.length;
                const budget = BLOCK / dsp.sampleRate * 1000;
                check("time per block on the audio thread (warm bus)", avg < budget * 0.6, avg.toFixed(2) + " ms average, " + stats.cpuMax.toFixed(2) + " ms worst, of " + budget.toFixed(2) + " ms");
                stats.cpuMax = 0;
            }],
            [6, () => applyPreset("tape dream"), () => {
                const cpu = stats.cpu.slice(-120), avg = cpu.reduce((a, b) => a + b, 0) / cpu.length;
                check("time per block on the audio thread (tape dream, everything on)", avg < BLOCK / dsp.sampleRate * 1000 * 0.6, avg.toFixed(2) + " ms average, " + stats.cpuMax.toFixed(2) + " ms worst");
                stats.cpuMax = 0;
            }],
            [6, () => { applyPreset("loud master"); setParam("meq.linear", 1); }, () => {
                const M = Rack.meter;
                check("latency, linear phase EQ", M.latency > 2000, M.latency + " samples in the rack, " + ((dsp.latency || 0) * 1000).toFixed(1) + " ms of output: " + ((dsp.latency || 0) * 1000 + M.latency / dsp.sampleRate * 1000).toFixed(1) + " ms");
                check("limiter: true peak under -1 dBTP", 20 * Math.log10(M.tp) <= -0.9, (20 * Math.log10(M.tp)).toFixed(2) + " dBTP, LUFS short term " + M.lufs.s.toFixed(1));
                if (analyser) {
                    const nm = analyser.meters;
                    check("loudness: the JS meter agrees with the native analyser (within 0.5 LU)", Math.abs(nm.lufsS - M.lufs.s) < 0.5,
                          "JS " + M.lufs.s.toFixed(2) + ", native " + nm.lufsS.toFixed(2) + " LUFS short term");
                } else log("      no native analyser in this build");
                if (dsp.cpuLoad !== undefined) log("      whole graph: cpuLoad " + (dsp.cpuLoad * 100).toFixed(1) + " %, cpuPeak " + ((dsp.cpuPeak || 0) * 100).toFixed(1) + " %");
                setParam("meq.linear", 0);
            }],
            [5, () => setParam("bypass", 0), () => { stats.la = Rack.meter.lufs.s; }],
            // One full 4-bar loop (90 BPM = 10.67 s) later so A and B measure the same bars
            [10.67, () => setParam("bypass", 1), () => {
                const lb = Rack.meter.lufs.s;
                check("A/B: the same short term loudness, live", Math.abs(stats.la - lb) < 1, "A " + stats.la.toFixed(2) + ", B " + lb.toFixed(2) + " LUFS");
                setParam("bypass", 0);
                const u = (dsp.underruns || 0) - u0;
                check("no underrun", u == 0, u + " in " + ((performance.now() - t0) / 1000).toFixed(0) + " s, " + stats.reports + " reports");
            }],
            [4, () => applyPreset("warm bus"), () => {}],
            // stopped: 1.5 s of tail, then the meters fall (the PPM holds its peaks 1.5 s), then nothing
            [5, () => setPlaying(false), () => { stats.r0 = stats.reports; stats.f0 = document.getFrameStats ? document.getFrameStats() : null; }],
            [1.5, () => {}, () => {
                const f1 = document.getFrameStats ? document.getFrameStats() : null;
                const drawn = f1 && stats.f0 ? (f1.drawn !== undefined ? f1.drawn - stats.f0.drawn : 0) : 0;
                check("rest: stopped, the audio graph and the frames stop", stats.reports == stats.r0 && drawn <= 1,
                      (stats.reports - stats.r0) + " reports and " + drawn + " frames drawn in 1.5 s");
                setPlaying(true);
            }]
        ];
        let i = 0;
        const next = () => {
            if (i > 0) phases[i - 1][2]();
            if (i == phases.length) {
                log(failures ? failures + " failure(s)" : "all ok");
                if (!flag("hold")) setTimeout(() => window.quit(), 200);
                return;
            }
            phases[i][0] && phases[i][1]();
            setTimeout(next, phases[i][0] * 1000);
            i++;
        };
        next();
    };
    setTimeout(() => { if (!Rack.ready) { check("audio thread: the DSP boots", false, Rack.error || "no answer in 10 s"); if (!flag("hold")) window.quit(); } }, 10000);
}
/* }}} */

/* {{{ A window smaller than 1600x1000 shows the whole rack smaller (laid out at that size, then scaled), a
   bigger one gives the room to the displays */
const MINW = 1600, MINH = 1000;
let seenW = 0, seenH = 0;
function fit() {
    const barH = (window.customTitleBar && window.titleBarStyle === "nidium") ? 32 : 0;
    const W = window.innerWidth, H = Math.max(1, window.innerHeight - barH);
    if (!(W > 0) || (W === seenW && H === seenH)) return;
    seenW = W; seenH = H;
    const k = Math.min(1, W / MINW, H / MINH);
    root.style.flexGrow = 0;
    root.style.flexShrink = 0;
    root.style.width = W / k;
    root.style.height = H / k;
    root.scale = k;
    root.originX = 0; root.originY = 0;
}
window.on("resize", fit);
document.canvas.on("resize", fit);
/* }}} */

window.on("ready", () => {
    // Lock the window's content aspect ratio (16:10) at the OS level so dragging any edge never exposes empty backdrop
    if (typeof window.setAspectRatio === "function") {
        window.setAspectRatio(MINW / MINH);
    }
    // --size=1280x800: the layout follows the window (also when the user resizes it)
    const size = arg("size", null);
    if (size && window.setSize) { const [w, h] = size.split("x").map(Number); if (w > 0 && h > 0) window.setSize(w, h); }
    fit();
    if (flag("selftest")) selftest();
    start();
});
