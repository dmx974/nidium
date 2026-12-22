/*
 * The audio graph: the mixer of the game on the audio thread, an echo, a room and a limiter, which are native.
 */
import { soundBank } from "./engine/bank.ts";
import type { Command } from "./engine/protocol.ts";
import { islandMixer } from "./engine/mixer.ts";
import type { Mixer } from "./engine/mixer.ts";

/* The loudest a sample can be */
const CEILING = -3;
const CHANNELS = 6;

/* What `this` is in the functions of the node, on the audio thread */
interface MixerNode extends AudioNode { mixer?: Mixer }

export class Graph {
    private readonly mixer: AudioNode;
    private readonly out: AudioNode;
    private queue: Command[] = [];

    constructor() {
        /* Long blocks: an interpreter alone (iOS) has the time to fill them */
        const dsp = Audio.getContext(1024, 2), node = (type: string, inputs: number, outputs: number): AudioNode => dsp.createNode(type, inputs, outputs);
        const wire = (from: AudioNode, to: AudioNode, channel = 0): void => {
            dsp.connect(from.output[channel], to.input[0]);
            dsp.connect(from.output[channel + 1], to.input[1]);
        };
        const mixer = this.mixer = node("custom-source", 0, CHANNELS), out = this.out = node("gain", 2, 2);
        const echo = node("stereo-delay", 2, 2), space = node("fdn-reverb", 2, 2), limiter = node("limiter", 2, 2), target = node("target", 2, 0);
        echo.set({ time: 375, feedback: 0.32, pingpong: 1, tone: 3800, lowcut: 250, mix: 1 });
        space.set({ decay: 1.6, size: 0.7, damping: 5200, predelay: 14, mix: 1 });
        limiter.set({ threshold: CEILING, release: 90, lookahead: 3, makeup: 0 });
        wire(mixer, out); wire(mixer, echo, 2); wire(mixer, space, 4);
        wire(echo, out); wire(space, out); wire(out, limiter); wire(limiter, target);
        /* These run on the audio thread and see nothing of this module: the engine goes there as text */
        mixer.assignSetter(function (this: MixerNode, key: string, value: { rate: number; bank: string; mixer: string } | Command[]) {
            if (key == "commands") for (const command of value as Command[]) this.mixer?.command(command);
            else if (key == "boot") {
                const boot = value as { rate: number; bank: string; mixer: string }, read = globalThis.eval;
                this.mixer = read(`(${boot.mixer})`)(boot.rate, read(`(${boot.bank})`)()) as Mixer;
            }
        });
        mixer.assignProcessor(function (this: MixerNode, frames: AudioProcessFrames) {
            if (this.mixer) this.mixer.process(frames.data, frames.size);
            else for (const channel of frames.data) channel.fill(0);
        });
        mixer.set("boot", { rate: dsp.sampleRate, bank: soundBank.toString(), mixer: islandMixer.toString() });
        mixer.play();
    }

    setGain(gain: number): void { this.out.set("gain", gain); }

    /* What is said in a frame goes in one message */
    send(command: Command): void {
        this.queue.push(command);
        if (this.queue.length > 1) return;
        queueMicrotask(() => {
            this.mixer.set("commands", this.queue);
            this.queue = [];
        });
    }
}
