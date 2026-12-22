/*
    The state of the interface and the actions that change it. The patterns themselves are plain
    data in audio/session.ts: |revision| moves when they change, and what shows them follows it.
*/
import { bridge, listen, send, setMuted } from "./audio/bridge.ts";
import type { EngineEvent, StepEvent } from "./audio/engine/protocol.ts";
import * as session from "./audio/session.ts";
import { exportWav } from "./audio/export.ts";
import { DRUMS, SYNTH } from "./data/tracks.ts";
import type { ChordType, Song, TrackSound } from "./data/types.ts";
import type { Insets, Layout } from "./ui/layout.ts";
import { layoutFor } from "./ui/layout.ts";

const { defineStore } = require("Store");

export type Tab = "steps" | "pads" | "keys" | "sound" | "fx" | "mix";

export interface State {
    tab: Tab;
    track: number;
    scene: number;
    queued: number;
    playing: boolean;
    recording: boolean;
    muted: boolean;
    haptics: boolean;
    step: number;
    revision: number;
    undoable: number;
    index: number;
    mute: boolean[];
    solo: boolean[];
    fxX: number;
    fxY: number;
    latch: boolean;
    stutter: boolean;
    keyTarget: number;
    keyChord: ChordType;
    keySlide: boolean;
    padRate: number;
    library: boolean;
    toast: string;
    exporting: boolean;
    width: number;
    height: number;
    insets: Insets;
}

export interface Actions {
    readonly layout: Layout;
    /* The pattern, read after |revision| so that a view follows its changes */
    song(): Song;
    resize(width: number, height: number, insets: Insets): void;
    changed(): void;
    notify(message: string): void;
    edit(apply: () => void): void;
    play(): void;
    stop(): void;
    togglePlay(): void;
    toggleMuted(): void;
    queueScene(scene: number): void;
    loadPattern(index: number): void;
    undo(): void;
    toggleRecord(): void;
    toggleMute(track: number): void;
    toggleSolo(track: number): void;
    setSound(track: number, key: keyof TrackSound, value: number | string): void;
    commitSound(track: number): void;
    hit(track: number, velocity: number): void;
    preview(track: number, degree: number, chord?: ChordType): void;
    setFx(x: number, y: number): void;
    releaseFx(): void;
    toggleLatch(): void;
    setStutter(on: boolean): void;
    setTempo(bpm: number): void;
    setFeel(key: "swing" | "duck" | "reverb", value: number): void;
    save(): void;
    restore(): void;
    factoryReset(): void;
    export(arrange?: number[]): void;
    showStep(event: StepEvent): void;
    engine(event: EngineEvent): void;
}

export type Groove = State & Actions;

let previewId = 1000;
let sending = false;
let toastTimer = 0;
let resampleTimer = 0;

const initial = (): State => ({
    tab: "steps", track: 0, scene: session.session.scene, queued: -1, playing: false, recording: false,
    muted: false, haptics: true, step: -1, revision: 0, undoable: 0, index: 0,
    mute: new Array<boolean>(11).fill(false), solo: new Array<boolean>(11).fill(false),
    fxX: 0, fxY: 0, latch: false, stutter: false, keyTarget: SYNTH, keyChord: "t", keySlide: true,
    padRate: 0, library: false, toast: "", exporting: false,
    width: window.innerWidth, height: window.innerHeight, insets: { ...window.safeAreaInsets }
});

export const useGroove: () => Groove = defineStore("groove", {
    state: initial,
    getters: {
        layout(state: State): Layout {
            return layoutFor(state.width, state.height, state.insets);
        }
    },
    actions: {
        song(this: Groove): Song {
            void this.revision;
            return session.song();
        },
        resize(this: Groove, width: number, height: number, insets: Insets) {
            this.width = width;
            this.height = height;
            this.insets = { top: insets.top, right: insets.right, bottom: insets.bottom, left: insets.left };
        },
        /* What shows the pattern follows, and the engine gets it once per frame */
        changed(this: Groove) {
            this.revision++;
            this.index = session.session.index;
            this.undoable = session.session.undo.length;
            if (sending) return;
            sending = true;
            requestAnimationFrame(() => { sending = false; session.sendData(); });
        },
        notify(this: Groove, message: string) {
            this.toast = message;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => { this.toast = ""; }, 2200) as unknown as number;
        },
        /* One gesture that changes the pattern, undoable */
        edit(this: Groove, apply: () => void) {
            session.checkpoint();
            apply();
            this.changed();
        },
        play(this: Groove) {
            if (!session.boot()) { this.notify("No audio output"); return; }
            send({ t: "scene", scene: this.scene });
            send({ t: "play", delay: 0 });
            this.playing = true;
            this.queued = -1;
        },
        stop(this: Groove) {
            send({ t: "stop" });
            this.playing = false;
            this.queued = -1;
            this.step = -1;
        },
        togglePlay(this: Groove) {
            if (this.playing) this.stop(); else this.play();
        },
        toggleMuted(this: Groove) {
            this.muted = !this.muted;
            setMuted(this.muted);
        },
        queueScene(this: Groove, scene: number) {
            if (this.playing) {
                this.queued = scene === this.scene ? -1 : scene;
            } else {
                this.scene = session.session.scene = scene;
                this.queued = -1;
                this.revision++;
            }
            send({ t: "scene", scene });
        },
        loadPattern(this: Groove, index: number) {
            session.load(index, this.playing);
            this.index = session.session.index;
            this.library = false;
            this.revision++;
        },
        undo(this: Groove) {
            if (!session.undo()) return;
            this.index = session.session.index;
            this.undoable = session.session.undo.length;
            this.revision++;
            this.notify("Undone");
        },
        toggleRecord(this: Groove) {
            if (!session.boot()) return;
            this.recording = !this.recording;
            send({ t: "record", on: this.recording, latency: bridge.graph!.dsp.latency });
            if (this.recording) {
                session.checkpoint();
                this.undoable = session.session.undo.length;
                if (!this.playing) this.play();
            }
        },
        toggleMute(this: Groove, track: number) {
            this.mute[track] = session.session.mute[track] = !this.mute[track];
            session.sendTracks();
        },
        toggleSolo(this: Groove, track: number) {
            this.solo[track] = session.session.solo[track] = !this.solo[track];
            session.sendTracks();
        },
        setSound(this: Groove, track: number, key: keyof TrackSound, value: number | string) {
            const sound = session.song().sound[track] as unknown as Record<string, number | string>;
            if (sound[key] === value) return;
            sound[key] = value;
            this.changed();
            /* A drum hit is computed again, not at every move of the knob */
            if (track < DRUMS && (key === "tune" || key === "decay" || key === "tone") && !resampleTimer) {
                resampleTimer = setTimeout(() => { resampleTimer = 0; session.sendSample(track); }, 90) as unknown as number;
            }
        },
        commitSound(this: Groove, track: number) {
            if (track >= DRUMS || !session.session.booted) return;
            session.sendSample(track);
            if (!this.playing) send({ t: "hit", track, vel: 0.85 });
        },
        hit(this: Groove, track: number, velocity: number) {
            if (!session.boot()) return;
            send({ t: "hit", track, vel: velocity });
        },
        /* A note that says how it sounds */
        preview(this: Groove, track: number, degree: number, chord?: ChordType) {
            if (!session.boot()) return;
            const id = ++previewId;
            if (track < DRUMS) { send({ t: "hit", track, vel: 0.85 }); return; }
            send({ t: "noteOn", track, degree, chord, vel: 0.75, id });
            setTimeout(() => send({ t: "noteOff", id }), track === SYNTH ? 420 : 280);
        },
        setFx(this: Groove, x: number, y: number) {
            session.boot();
            this.fxX = x;
            this.fxY = y;
            const filter = bridge.graph?.filter;
            if (!filter) return;
            if (x > 0.06) filter.set({ type: "highpass", freq: 30 * Math.pow(2, (x - 0.06) * 8.2), q: 0.8 + y * 2 });
            else if (x < -0.06) filter.set({ type: "lowpass", freq: 18000 * Math.pow(2, (x + 0.06) * 7.4), q: 0.8 + y * 2.5 });
            else filter.set({ type: "lowpass", freq: 20000, q: 0.7 });
            send({ t: "fx", echo: y * y * 0.6, space: y * 0.55 });
        },
        releaseFx(this: Groove) {
            if (!this.latch) this.setFx(0, 0);
        },
        toggleLatch(this: Groove) {
            this.latch = !this.latch;
            if (!this.latch) this.setFx(0, 0);
        },
        setStutter(this: Groove, on: boolean) {
            if (on === this.stutter || !session.boot()) return;
            this.stutter = on;
            send({ t: "stutter", on });
            if (on && this.haptics) window.haptic?.("medium");
        },
        setTempo(this: Groove, bpm: number) {
            session.song().bpm = Math.round(bpm);
            this.changed();
            session.sendTempoEffects();
        },
        setFeel(this: Groove, key: "swing" | "duck" | "reverb", value: number) {
            session.song()[key] = value;
            this.changed();
            if (key === "reverb") session.sendTempoEffects();
        },
        save(this: Groove) {
            this.notify(session.save() ? "Saved in private storage" : "Could not save");
        },
        restore(this: Groove) {
            const ok = session.restore(this.playing);
            if (ok) {
                this.index = session.session.index;
                this.scene = session.session.scene;
                this.revision++;
            }
            this.notify(ok ? "Loaded your saved set" : "Nothing saved yet");
        },
        factoryReset(this: Groove) {
            session.factoryReset();
            this.undoable = session.session.undo.length;
            this.revision++;
            this.notify("Factory pattern restored");
        },
        export(this: Groove, arrange?: number[]) {
            if (this.exporting) return;
            this.library = false;
            if (this.recording) this.toggleRecord();
            this.setFx(0, 0);
            const name = session.song().name;
            const job = exportWav(arrange);
            if (!job) { this.notify("No audio output"); return; }
            this.exporting = true;
            this.playing = true;
            this.notify("Recording " + Math.round(job.seconds) + " s of " + name + "...");
            job.done.then((info) => {
                this.exporting = false;
                this.playing = false;
                this.step = -1;
                this.notify(info ? "Saved " + info.name + " in private storage" : "Could not write the file");
            });
        },
        /* What the audio thread says */
        engine(this: Groove, m: EngineEvent) {
            if (m.t === "step") {
                const delay = Math.max(0, (bridge.graph!.dsp.latency + m.frame / bridge.graph!.dsp.sampleRate) * 1000);
                setTimeout(() => this.showStep(m), delay);
            } else if (m.t === "rec") {
                const steps = session.session.bank[session.session.index].scenes[m.scene].t[m.track] as unknown as Record<string, unknown[]>;
                for (const key in m.data) steps[key][m.step] = m.data[key as keyof typeof m.data];
                this.revision++;
            } else if (m.t === "end") {
                this.playing = false;
            }
        },
        showStep(this: Groove, m: StepEvent) {
            if (!this.playing) return;
            if (m.scene !== this.scene) {
                this.scene = session.session.scene = m.scene;
                this.revision++;
            }
            if (m.queued !== this.queued) this.queued = m.queued;
            this.step = m.step;
            if (this.haptics && m.step % 4 === 0) window.haptic?.(m.step === 0 ? "medium" : "light", m.step === 0 ? 0.8 : 0.4);
        }
    }
});

/* The engine tells the store what it plays */
listen((event) => useGroove().engine(event));
