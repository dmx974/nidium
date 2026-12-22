/*
    nidium index.nml --selftest

    The sound is checked with numbers, never heard (the output is at volume 0): the engine is run on
    the main thread to check to the sample where the hits start, each of the eight patterns is played
    by the real graph (level after the limiter, underruns, the frames the steps fall on), and the
    interface is driven with simulated fingers.
*/
import { bridge, levels, listen } from "../src/audio/bridge.ts";
import type { StepEvent } from "../src/audio/engine/protocol.ts";
import { localEngine } from "../src/audio/engine/source.ts";
import * as session from "../src/audio/session.ts";
import { blank, copy } from "../src/data/notation.ts";
import { FACTORY } from "../src/data/songs.ts";
import { useGroove, type Groove, type Tab } from "../src/store.ts";

let failed = 0;

function check(ok: boolean, what: string): boolean {
    if (!ok) failed++;
    console.log((ok ? "ok " : "FAIL ") + what);
    return ok;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const settle = () => sleep(220);

async function until(condition: () => boolean, ms: number): Promise<boolean> {
    const end = performance.now() + ms;
    while (!condition() && performance.now() < end) await sleep(40);
    return condition();
}

/* {{{ Fingers on the elements of the page */
const all = (tag: string): any[] => [...(document.getElementsByTagName(tag) as any)];

function point(element: any, u = 0.5, v = 0.5): [number, number] {
    const d = element.getDimensions();
    return [d.aleft + d.width * u, d.atop + d.height * v];
}

const touch = (phase: string, id: number, [x, y]: [number, number]) => (window as any).touch(phase, id, x, y);

function tap(element: any, u = 0.5, v = 0.5, id = 1): void {
    const at = point(element, u, v);
    touch("start", id, at);
    touch("end", id, at);
}

const button = (label: string): any => all("pk-button").find((b) => b.label === label);

async function show(store: Groove, tab: Tab): Promise<void> {
    store.tab = tab;
    await settle();
}
/* }}} */

/* The sequencer run here: where a click starts, to the sample */
function offlineTiming(): void {
    const sr = 48000, events: StepEvent[] = [];
    const engine = localEngine(sr, (m) => { if (m.t === "step") events.push(m); });
    const song = copy(FACTORY[0]);
    song.swing = 0.4;
    for (const scene of song.scenes) for (let t = 0; t < 11; t++) scene.t[t] = blank();
    const hits = [0, 3, 4, 8, 11, 12];
    for (const k of hits) song.scenes[1].t[0].v[k] = 1;
    const click = new Float32Array(400).fill(0.5);
    engine.cmd({ t: "song", song, samples: [click], texture: null, scene: 1 });
    engine.cmd({ t: "tracks", tracks: song.sound.map(() => ({ level: 0.8, pan: 0, dly: 0, rev: 0, mute: false, solo: false })) });
    engine.cmd({ t: "play", delay: 0 });
    const block = 512, stepLen = sr * 60 / song.bpm / 4;
    const total = Math.ceil(stepLen * 32 / block) * block;
    const out = new Float32Array(total);
    for (let at = 0; at < total; at += block) out.set(engine.process(block).dl.subarray(0, block), at);
    const onsets: number[] = [];
    for (let i = 0; i < total; i++) if (Math.abs(out[i]) > 0.01 && (i === 0 || Math.abs(out[i - 1]) <= 0.01)) onsets.push(i);
    const want: number[] = [];
    for (let bar = 0; bar < 2; bar++) {
        for (const k of hits) want.push((bar * 16 + k) * stepLen + (k & 1 ? song.swing * stepLen * 0.66 : 0));
    }
    const worst = Math.max(...want.map((w, i) => Math.abs((onsets[i] ?? 1e9) - w)));
    check(onsets.length >= want.length && worst <= 1, "hits start on their frame, swing included (" + onsets.length + " onsets, worst " + worst.toFixed(2) + " samples)");
    check(events.length >= 32 && events.every((e, i) => i === 0 || Math.abs(e.time - events[i - 1].time - stepLen) <= song.swing * stepLen * 0.67), "32 steps reported in order");
}

async function eachPattern(store: Groove): Promise<void> {
    const steps: StepEvent[] = [];
    listen((m) => { if (m.t === "step") steps.push(m); });
    const { dsp, analyser } = bridge.graph!;
    for (let i = 0; i < session.session.bank.length; i++) {
        const song = session.session.bank[i];
        store.stop();
        store.loadPattern(i);
        store.queueScene(3);
        await sleep(300);
        const before = dsp.underruns;
        steps.length = 0;
        store.play();
        let peak = -200, rms = -200, load = 0;
        const end = performance.now() + 4 * 60000 / song.bpm + 150;
        while (performance.now() < end) {
            await sleep(60);
            peak = Math.max(peak, analyser.meters!.peak);
            rms = Math.max(rms, analyser.meters!.rms);
            load = Math.max(load, (dsp as any).cpuLoad);
        }
        const stepLen = dsp.sampleRate * 60 / song.bpm / 4;
        /* The grid under the swing: odd steps come later, by the same amount each time */
        const grid = steps.map((s) => s.time - (s.step & 1 ? song.swing * stepLen * 0.66 : 0));
        let drift = 0;
        for (let k = 1; k < grid.length; k++) drift = Math.max(drift, Math.abs(grid[k] - grid[k - 1] - stepLen));
        const gaps = dsp.underruns - before;
        check(peak <= -0.3 && rms > -30, song.name + ": peak " + peak.toFixed(1) + " dBFS, rms " + rms.toFixed(1) + " dBFS (not clipping, not silent)");
        check(steps.length >= 16 && drift < 0.01, song.name + ": " + steps.length + " steps, spaced to the frame (drift " + drift.toFixed(4) + ")");
        check(gaps === 0, song.name + ": no underrun (load " + Math.round(load * 100) + "%)");
    }
    store.stop();
}

async function stepsAndPads(store: Groove): Promise<void> {
    store.loadPattern(0);
    store.queueScene(1);
    await show(store, "steps");
    const grid = () => all("step-grid")[0];
    const before = session.pattern().t[0].v[1];
    tap(grid(), 0.375, 0.125);
    await settle();
    check(before === 0 && session.pattern().t[0].v[1] > 0, "a tap on a step sets it");
    store.undo();
    check(session.pattern().t[0].v[1] === 0, "undo takes it back");

    store.play();
    await show(store, "pads");
    tap(button("Rec"));
    await settle();
    check(store.recording, "Rec arms the pads");
    session.pattern().t[5] = blank();
    store.changed();
    await sleep(200);
    const pads = all("drum-pads")[0];
    /* Tom is the pad of the second column, the second row from the top */
    const tom = point(pads, 0.75, 0.375), kick = point(pads, 0.25, 0.875);
    touch("start", 3, tom);
    touch("start", 4, kick);
    await sleep(30);
    touch("end", 3, tom);
    touch("end", 4, kick);
    check(await until(() => session.pattern().t[5].v.some((v) => v > 0), 1500), "a live hit is quantized into the pattern");
    store.toggleRecord();
}

async function keysAndScenes(store: Groove): Promise<void> {
    await show(store, "keys");
    /* The second keyboard is the lower one */
    const board = all("pk-keyboard")[1];
    const low = point(board, 0.07, 0.85), high = point(board, 0.95, 0.85);
    touch("start", 5, low);
    touch("start", 6, high);
    await sleep(200);
    check(board.held.length === 2, "two keys sound at once (" + board.held.join(", ") + ")");
    const middle = point(board, 0.45, 0.85);
    touch("move", 5, middle);
    await sleep(100);
    check(board.held.length === 2, "a finger slides from a key to the next");
    touch("end", 5, middle);
    touch("end", 6, high);
    await sleep(100);
    check(board.held.length === 0, "the keys are released");

    await show(store, "steps");
    store.queueScene(3);
    check(store.queued === 3 && store.scene === 1, "a scene is queued while it plays");
    check(await until(() => store.scene === 3, 2600), "and starts at the next bar");
}

async function effectsMixAndSound(store: Groove): Promise<void> {
    await show(store, "fx");
    const xy = all("pk-xy")[0];
    touch("start", 7, point(xy));
    touch("move", 7, point(xy, 0.95, 0.05));
    await sleep(250);
    check(store.fxX > 0.7 && store.fxY > 0.7, "the XY pad follows a finger (" + store.fxX.toFixed(2) + ", " + store.fxY.toFixed(2) + ")");
    touch("end", 7, point(xy, 0.95, 0.05));
    await sleep(200);
    check(store.fxX === 0 && store.fxY === 0, "and returns to the middle");

    await show(store, "mix");
    await sleep(500);
    const moving = all("pk-meter").filter((m) => m.levels.some((v: number) => v > 0.05)).length;
    check(moving >= 3, "meters move with the sound (" + moving + " of 12)");
    tap(button("Kick"));
    await sleep(600);
    check(store.mute[0] && levels.peaks[0] === 0, "a muted track is silent");
    store.toggleMute(0);

    store.track = 0;
    await show(store, "sound");
    const decay = store.song().sound[0].decay;
    const knob = all("pk-knob").find((k) => k.label === "Decay");
    const [x, y] = point(knob, 0.5, 0.4);
    touch("start", 8, [x, y]);
    touch("move", 8, [x, y - 20]);
    await sleep(50);
    touch("move", 8, [x, y - 50]);
    await sleep(150);
    touch("end", 8, [x, y - 50]);
    await settle();
    check(store.song().sound[0].decay > decay, "a knob is turned by dragging it (" + decay + " -> " + store.song().sound[0].decay.toFixed(2) + ")");
}

async function filesAndSizes(store: Groove): Promise<void> {
    const bpm = store.song().bpm;
    check(session.save(), "the set is saved");
    store.song().bpm = 99;
    store.restore();
    check(store.song().bpm === bpm, "and loaded back");
    store.factoryReset();
    store.stop();

    /* The export of one bar, through the whole graph */
    await show(store, "steps");
    const path = "private://" + store.song().name.replace(/[^A-Za-z0-9]+/g, "_") + ".wav";
    store.export([1]);
    await until(() => !store.exporting, 15000);
    const data = File.readSync(path) as unknown as ArrayBuffer;
    const rate = bridge.graph!.dsp.sampleRate;
    const pcm = new Int16Array(data, 44);
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    check(pcm.length / 2 > rate && peak > 3000 && peak < 32767, "a WAV is written and reads back (" + (pcm.length / 2 / rate).toFixed(1) + " s, peak " + peak + ")");

    /* The window turns and changes size */
    for (const [w, h] of [[874, 402], [375, 667], [1280, 820], [402, 874]]) {
        window.setSize(w, h);
        await sleep(350);
        const d = all("step-grid")[0].getDimensions();
        const inside = d.width > 100 && d.height > 60 && d.aleft + d.width <= window.innerWidth + 1 && d.atop + d.height <= window.innerHeight + 1;
        check(store.width === window.innerWidth && inside, "laid out again at " + window.innerWidth + "x" + window.innerHeight
            + " (grid " + Math.round(d.width) + "x" + Math.round(d.height) + ")");
    }
}

export async function run(): Promise<void> {
    const store = useGroove();
    try {
        check(session.boot(), "the audio graph starts");
        await sleep(600);
        check(!bridge.error, "the engine runs on the audio thread" + (bridge.error ? ": " + bridge.error : ""));
        console.log("block " + bridge.graph!.dsp.bufferSize + " frames at " + bridge.graph!.dsp.sampleRate + " Hz" + (bridge.slow ? " (slow machine)" : ""));
        offlineTiming();
        await eachPattern(store);
        await stepsAndPads(store);
        await keysAndScenes(store);
        await effectsMixAndSound(store);
        await filesAndSizes(store);
        check(!bridge.error, "no error on the audio thread");
    } catch (e: any) {
        check(false, "selftest: " + e + " " + e.stack);
    }
    console.log(failed ? "SELFTEST FAIL (" + failed + ")" : "SELFTEST PASS");
    setTimeout(() => process.exit(failed ? 1 : 0), 200);
}
