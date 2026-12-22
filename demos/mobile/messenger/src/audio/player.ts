/* Plays the voice messages, one at a time */

import { Emitter } from "../net/emitter.ts";
import type { VoiceState } from "../chat/media-paint.ts";
import { connect } from "./wires.ts";

export interface PlayerEvents {
    [name: string]: unknown[];
    /* |key| is the message it's about */
    changed: [key: string];
    ended: [key: string];
}

const REPORT_MS = 80;
const STOPPED: VoiceState = { playing: false, at: 0 };

export class VoicePlayer extends Emitter<PlayerEvents> {
    /* The message that plays, or is paused */
    private key = "";
    private state: VoiceState = STOPPED;
    private source: AudioNode | null = null;
    private unplug: () => void = () => {};
    private seconds = 0;
    private timer: number | undefined;

    stateOf(key: string): VoiceState {
        return key && key == this.key ? this.state : STOPPED;
    }

    toggle(key: string, file: ArrayBuffer, seconds: number): void {
        if (key != this.key) {
            this.stop();
            this.play(key, file, seconds);
        } else if (this.state.playing) {
            this.source?.pause();
            this.report({ ...this.state, playing: false });
        } else {
            this.source?.play();
            this.report({ ...this.state, playing: true });
        }
    }

    seek(key: string, at: number): void {
        if (key == this.key && this.source) {
            const to = Math.max(0, Math.min(0.99, at));
            this.source.position = to * this.seconds;
            this.report({ ...this.state, at: to });
        }
    }

    stop(): void {
        const { key } = this;
        clearInterval(this.timer);
        this.source?.stop();
        this.unplug();
        this.source?.close();
        this.source = null;
        this.key = "";
        this.state = STOPPED;
        if (key) {
            this.emit("changed", key);
        }
    }

    private play(key: string, file: ArrayBuffer, seconds: number): void {
        const context = Audio.getContext();
        const source = context.createNode("source", 0, 1);
        const target = context.createNode("target", 2, 0);
        this.unplug = connect(context, [0, 1].map((side) => [source.output[0], target.input[side]]));

        this.key = key;
        this.source = source;
        this.seconds = Math.max(0.1, seconds);
        /* A turn later: a source that is told to play while it opens never starts */
        source.on("ready", () => setTimeout(() => {
            if (source === this.source && this.state.playing) {
                source.play();
            }
        }));
        source.on("error", () => this.stop());
        source.on("end", () => {
            if (source === this.source) {
                this.stop();
                this.emit("ended", key);
            }
        });
        /* A copy: the source takes the buffer for itself */
        source.open(file.slice(0));
        this.report({ playing: true, at: 0 });
        this.timer = setInterval(() => {
            if (this.state.playing) {
                this.report({ playing: true, at: Math.min(1, source.position / this.seconds) });
            }
        }, REPORT_MS);
    }

    private report(state: VoiceState): void {
        this.state = state;
        this.emit("changed", this.key);
    }
}
