/*
    The audio graph, and the bridge to the engine on the audio thread.

    engine (6 outputs) -> dry ----------------> mix -> filter -> limiter -> analyser -> tap -> speakers
                       -> echo send -> delay ---^
                       -> space send -> reverb -^

    The delay, the reverb, the filter, the limiter and the analyser are native nodes. The tap only
    copies what goes by, while a WAV is made.
*/
import type { Command, EngineEvent } from "./engine/protocol.ts";
import { engineSource } from "./engine/source.ts";

export type TapMessage = { chunk: Float32Array[] } | { end: true };

export interface Graph {
    dsp: AudioContext;
    engine: AudioNode;
    delay: AudioNode;
    reverb: AudioNode;
    filter: AudioNode;
    limiter: AudioNode;
    analyser: AudioNode & { meters?: { peak: number; rms: number }; getSpectrum?: Function; getScope?: Function };
    tap: AudioNode;
}

type Listener = (event: EngineEvent) => void;

const listeners: Listener[] = [];
let queue: Command[] = [];
let pending = false;
let muted = false;

/* What is heard now: read at each frame by the visualizer and the meters, so it isn't reactive */
export const levels = {
    peaks: new Float32Array(11),
    master: [0, 0] as [number, number],
    spectrum: new Float32Array(256),
    scope: new Float32Array(512)
};

export const bridge = {
    graph: null as Graph | null,
    error: "",
    /* A machine whose JS has no JIT: the blocks are longer */
    slow: false,
    /* Nothing is heard while the application is tested */
    silent: process.argv.includes("--selftest"),
    onTap: null as ((message: TapMessage) => void) | null
};

export function listen(listener: Listener): void {
    listeners.push(listener);
}

export function send(command: Command): void {
    if (!bridge.graph) return;
    queue.push(command);
    if (pending) return;
    pending = true;
    /* A gesture sends many commands: one message carries them */
    queueMicrotask(() => {
        pending = false;
        bridge.graph!.engine.set("q", queue);
        queue = [];
    });
}

export function setMuted(on: boolean): void {
    muted = on;
    if (bridge.graph) bridge.graph.dsp.volume = muted || bridge.silent ? 0 : 1;
}

export function analyse(): void {
    const analyser = bridge.graph?.analyser;
    if (!analyser) return;
    analyser.getSpectrum!(levels.spectrum, -1, 0.6);
    analyser.getScope!(levels.scope, -1, true);
}

/* Timed rather than guessed: a phone without a JIT is many times slower at this */
function measureSlow(): boolean {
    const start = performance.now();
    const a = new Float32Array(4096);
    for (let k = 0; k < 30; k++) for (let i = 0; i < a.length; i++) a[i] += i * 0.5 - a[i] * 0.25;
    return performance.now() - start > 9 || process.env.NIDIUM_NO_JIT === "1";
}

export function startGraph(): boolean {
    if (bridge.graph) return true;
    if (bridge.error) return false;
    try {
        bridge.slow = measureSlow();
        const dsp = Audio.getContext(bridge.slow ? 2048 : 1024, 2);
        const node = (type: string, inputs: number, outputs: number) => dsp.createNode(type, inputs, outputs);
        const wire = (a: AudioNode, b: AudioNode, channel = 0) => {
            dsp.connect(a.output[channel], b.input[0]);
            dsp.connect(a.output[channel + 1], b.input[1]);
        };
        const engine = node("custom-source", 0, 6), mix = node("gain", 2, 2);
        const delay = node("stereo-delay", 2, 2), reverb = node("fdn-reverb", 2, 2);
        const filter = node("filter", 2, 2), limiter = node("limiter", 2, 2);
        const analyser = node("analyser", 2, 2), tap = node("custom", 2, 2), target = node("target", 2, 0);
        delay.set({ time: 363, feedback: 0.34, pingpong: 1, tone: 4200, lowcut: 250, mix: 1 });
        reverb.set({ decay: 1.8, size: 0.7, damping: 5500, predelay: 12, mix: 1 });
        filter.set({ type: "lowpass", freq: 20000, q: 0.7, slope: 2 });
        limiter.set({ threshold: -1.5, release: 80, lookahead: 3, makeup: 0 });
        wire(engine, mix, 0); wire(engine, delay, 2); wire(engine, reverb, 4);
        wire(delay, mix); wire(reverb, mix);
        wire(mix, filter); wire(filter, limiter); wire(limiter, analyser); wire(analyser, tap); wire(tap, target);
        mix.set("gain", 0.42);
        bridge.graph = { dsp, engine, delay, reverb, filter, limiter, analyser, tap };
        startEngine(engine, dsp.sampleRate);
        startTap(tap);
        engine.play();
        setMuted(muted);
        return true;
    } catch (e) {
        bridge.error = String(e);
        console.log("[groove] no audio: " + e);
        return false;
    }
}

/* The processors below run in the JS context of the audio thread: they see nothing of this module */
function startEngine(engine: AudioNode, sampleRate: number): void {
    engine.assignSetter(function (this: any, key: string, value: any) {
        if (key === "boot") {
            const source = (0, eval)(value.source);
            this.core = source.engine(value.sr, (m: unknown) => this.send(m), source.parts);
        } else if (key === "q" && this.core) {
            for (const c of value) this.core.cmd(c);
        }
    });
    engine.assignProcessor(function (this: any, frames: AudioProcessFrames) {
        const silence = () => { for (const d of frames.data) d.fill(0); };
        if (!this.core) return silence();
        const n = frames.size;
        try {
            const o = this.core.process(n);
            const channels = [o.dl, o.dr, o.el, o.er, o.rl, o.rr];
            for (let c = 0; c < 6; c++) frames.data[c].set(channels[c].subarray(0, n));
        } catch (e: any) {
            silence();
            if (!this.failed) { this.failed = true; this.send({ t: "error", error: String((e && e.stack) || e) }); }
        }
    });
    engine.addEventListener("message", (event: { data: EngineEvent }) => {
        const m = event.data;
        if (m.t === "meter") {
            levels.peaks.set(m.peaks);
            levels.master = m.master;
        } else if (m.t === "error") {
            bridge.error = m.error;
            console.log("[groove] audio thread: " + m.error);
        }
        for (const listener of listeners) listener(m);
    });
    engine.set("boot", { source: engineSource(), sr: sampleRate });
}

function startTap(tap: AudioNode): void {
    tap.assignSetter(function (this: any, key: string, value: any) {
        if (key === "record") { this.left = value; this.buf = []; this.n = 0; this.on = true; }
    });
    tap.assignProcessor(function (this: any, frames: AudioProcessFrames) {
        if (!this.on) return;
        const n = Math.min(frames.size, this.left);
        this.buf.push(frames.data[0].slice(0, n), frames.data[1].slice(0, n));
        this.left -= n;
        this.n += n;
        if (this.n > 24000 || !this.left) {
            this.send({ chunk: this.buf });
            this.buf = [];
            this.n = 0;
            if (!this.left) { this.on = false; this.send({ end: true }); }
        }
    });
    tap.addEventListener("message", (event: { data: TapMessage }) => bridge.onTap?.(event.data));
}
