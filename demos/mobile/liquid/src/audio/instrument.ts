/*
 * The sound of the matter: notes and a pad (synth.ts, player.ts) through the effects of nidium. The faster the
 * matter, the more the filter opens; what goes out lights the picture. Nothing exists before the first touch.
 */
import type { Gpu } from "../gpu/device.ts";
import type { Touch } from "../input/touches.ts";
import type { WorldId } from "../worlds/world.ts";
import { Fingers } from "./fingers.ts";
import { installPlayer, type Hit } from "./player.ts";
import { synthesize, type Samples } from "./synth.ts";
import { TUNINGS } from "./tuning.ts";

const RATE = 48000;
const VOLUME = 0.6;
const FOLLOW = 0.05;                // seconds between two orders to the effects
const ASLEEP = 25;                  // seconds without a finger before the pad stops

interface Graph {
    readonly player: AudioNode;
    readonly filter: AudioNode;
    readonly echo: AudioNode;
    readonly room: AudioNode;
    readonly meter: AudioNode;
    readonly volume: AudioNode;
}

export class Instrument {
    /** What is heard, 0 to 1, and its attacks */
    level = 0;
    beat = 0;
    readonly fingers = new Fingers((hit) => this.hit(hit));

    private graph: Graph | null = null;
    private samples: Samples | null = null;
    private world: WorldId | null = null;
    private on = true;
    private clock = 0;
    private quiet = 0;
    private loud = 0;

    /** Another world: its notes are ready before a finger asks for one */
    async tune(gpu: Gpu, world: WorldId): Promise<void> {
        if (world == this.world) {
            return;
        }
        this.world = world;
        const samples = await synthesize(gpu, TUNINGS[world], RATE);
        if (world == this.world) {
            this.samples = samples;
            this.load();
        }
    }

    set sound(on: boolean) {
        this.on = on;
        this.graph?.volume.set("gain", on ? VOLUME : 0);
    }

    touch(touch: Touch): void {
        this.quiet = 0;
        if (!this.graph) {
            this.graph = createGraph();
            this.sound = this.on;
            this.load();
        }
        this.fingers.down(touch);
    }

    private hit(hit: Hit): void {
        this.graph?.player.set("hit", hit);
    }

    private load(): void {
        const { graph, samples, world } = this;
        if (!graph || !samples || !world) {
            return;
        }
        const { room, echo } = TUNINGS[world];
        graph.player.set("samples", samples);
        graph.room.set({ decay: room });
        graph.echo.set({ time: Math.round(echo * 1000) });
    }

    /** At each frame. |speed|: the one of the matter, 0 to 1 */
    follow(dt: number, speed: number, playing: boolean): void {
        const { graph, world } = this;
        if (!graph || !world) {
            return;
        }
        this.fingers.follow(dt);
        this.beat *= Math.exp(-dt * 7);
        this.quiet = playing ? 0 : this.quiet + dt;
        this.clock += dt;
        if (this.clock < FOLLOW) {
            return;
        }
        this.clock = 0;
        const { calm, bright } = TUNINGS[world], open = Math.sqrt(Math.min(1, speed));
        graph.filter.set("freq", calm * (bright / calm) ** (playing ? 0.25 + 0.75 * open : open * 0.8));
        graph.player.set("level", this.quiet > ASLEEP ? 0 : playing ? 0.8 : 0.45);
        this.listen(graph.meter);
    }

    /** The light follows the loudness, and jumps when it does */
    private listen(meter: AudioNode): void {
        const loud = Math.max(0, Math.min(1, ((meter as DspNode).meter("rms") + 36) / 24));
        const attack = loud - this.loud;
        this.loud = loud;
        this.level += (loud - this.level) * (attack > 0 ? 0.6 : 0.15);
        if (attack > 0.05) {
            this.beat = Math.min(1, this.beat + attack * 2.5);
        }
    }
}

/** What the native nodes have over the others: the values they measure */
type DspNode = AudioNode & { meter(name: string): number };

function createGraph(): Graph {
    const audio = Audio.getContext(512, 2, RATE);
    const node = (type: string, inputs: number, outputs: number): AudioNode => audio.createNode(type, inputs, outputs);
    const stereo = (from: AudioNode, to: AudioNode, channel = 0): void => {
        audio.connect(from.output[channel], to.input[0]);
        audio.connect(from.output[channel + 1], to.input[1]);
    };
    const graph = {
        player: node("custom-source", 0, 4), filter: node("ladder", 2, 2), echo: node("stereo-delay", 2, 2),
        room: node("fdn-reverb", 2, 2), meter: node("analyser", 2, 2), volume: node("gain", 2, 2)
    };
    const limiter = node("limiter", 2, 2);
    graph.filter.set({ freq: 800, resonance: 0.12, drive: 1, mix: 1 });
    graph.echo.set({ feedback: 0.36, pingpong: 1, tone: 3200, lowcut: 260, mix: 0.24 });
    graph.room.set({ size: 0.8, damping: 5200, predelay: 14, mix: 0.3 });
    limiter.set({ threshold: -4, release: 140, lookahead: 3 });

    installPlayer(graph.player);
    stereo(graph.player, graph.filter);
    stereo(graph.player, graph.filter, 2);
    stereo(graph.filter, graph.echo);
    stereo(graph.echo, graph.room);
    stereo(graph.room, limiter);
    stereo(limiter, graph.meter);
    stereo(graph.meter, graph.volume);
    stereo(graph.volume, node("target", 2, 0));
    graph.player.play();
    return graph;
}
