/*
 * What links the interface to the matter: the store changes, the stage follows; fingers come down, the stage and the
 * sound get them. One object for the whole application, see useSession().
 */
import { Instrument } from "./audio/instrument.ts";
import { options } from "./engine/options.ts";
import { Quality } from "./engine/quality.ts";
import { Stage } from "./engine/stage.ts";
import { listenToPointers } from "./input/pointer.ts";
import { Swipe } from "./input/swipe.ts";
import { INFOS, useLiquidStore } from "./store.ts";
import { WORLDS } from "./worlds/index.ts";
import type { FrameContext, World } from "./worlds/world.ts";

const BACK_AFTER = 1300;            // milliseconds without a finger before the interface comes back

export class Session {
    readonly store = useLiquidStore();
    readonly stage: Stage;
    readonly instrument = new Instrument();
    private readonly swipe: Swipe;
    private readonly controls: NidiumElement[] = [];
    private back = 0;
    private told = 0;               // when the readout was written

    constructor() {
        const { store } = this;
        this.stage = new Stage(WORLDS, new Quality(options.level, options.phone), {
            world: (index) => {
                store.setWorld(index);
                this.tune();
            },
            ready: () => {
                store.ready = true;
                this.tune();
            },
            failed: (reason) => { store.failure = reason; },
            frame: (dt, world, frame) => this.follow(dt, world, frame)
        });
        this.swipe = new Swipe({
            grab: (side) => { this.stage.step(side, true); },
            drag: (at) => this.stage.dragWave(at),
            release: (go) => this.stage.releaseWave(go),
            flick: (side) => { this.stage.step(side); }
        });
    }

    start(): void {
        const first = Math.max(0, INFOS.findIndex((info) => info.id == options.world));
        this.store.setWorld(first);
        this.store.presets[first] = Math.min(options.preset, INFOS[first].presets.length - 1);
        this.stage.setPreset(first, this.store.preset);
        this.watchStore();
        this.watchWindow();
        this.listen();
        this.stage.start(first);
    }

    /** A part of the interface: fingers there aren't on the matter */
    addControl(element: NidiumElement): void {
        this.controls.push(element);
    }

    private isControl(x: number, y: number): boolean {
        return this.controls.some((element) => {
            const { aleft, atop, width, height } = element.getDimensions();
            return x >= aleft && x <= aleft + width && y >= atop && y <= atop + height;
        });
    }

    /** The matter starts again */
    reset(): void {
        this.store.resetValues();
        this.stage.reset();
        window.haptic("rigid", 0.7);
    }

    private tune(): void {
        if (this.stage.device) {
            this.instrument.tune(this.stage.device, this.store.info.id);
        }
    }

    private watchStore(): void {
        const { store, stage } = this;
        watch(() => store.world, (to, from = to) => {
            /* A swipe moved the stage already */
            if (to != stage.index) {
                stage.go(to, to > from ? 1 : -1);
            }
        });
        watch(() => store.sound, (sound: boolean) => { this.instrument.sound = sound; });
        watch(() => store.world + ":" + store.preset, () => stage.setPreset(store.world, store.preset));
        watch(() => ({ ...store.values[store.world] }), (values: Record<string, number>) => {
            for (const key in values) {
                stage.setValue(store.world, key, values[key]);
            }
        });
    }

    private watchWindow(): void {
        window.on("resize", () => {
            this.store.readWindow();
            this.stage.resize();
        });
        window.on("safeareachange", () => this.store.readWindow());
    }

    /* ---- Fingers ---- */

    private listen(): void {
        const { store, stage, swipe } = this;
        const across = (x: number): number => x / store.width, down = (y: number): number => y / store.height;
        listenToPointers({
            down: (id, x, y) => {
                if (swipe.down(id, x, y, store.width)) {
                    stage.touches.wake();
                    return;
                }
                const touch = stage.touches.start(id, across(x), down(y));
                if (touch) {
                    this.instrument.touch(touch);
                    window.haptic("soft", 0.5);
                    this.play(true);
                }
            },
            move: (id, x, y) => {
                const touch = swipe.move(id, x, store.width) ? undefined : stage.touches.find(id);
                if (touch) {
                    touch.tx = across(x);
                    touch.ty = down(y);
                }
            },
            up: (id, x, y) => {
                swipe.up(id, x, y, store.width);
                const touch = stage.touches.find(id);
                if (touch) {
                    stage.touches.end(touch);
                    this.play(stage.touches.playing);
                }
            }
        }, (x, y) => store.playing || !this.isControl(x, y));
    }

    /** The interface leaves at once when a finger comes, and waits a moment before it's back */
    private play(playing: boolean): void {
        const { store } = this;
        clearTimeout(this.back);
        if (playing) {
            store.playing = store.played = true;
        } else {
            this.back = setTimeout(() => { store.playing = false; }, BACK_AFTER);
        }
    }

    /* ---- At each frame ---- */

    private follow(dt: number, world: World, frame: FrameContext): void {
        const { instrument, stage } = this;
        instrument.follow(dt, world.speed, stage.touches.playing);
        stage.setSound(instrument.level, instrument.beat);
        /* The interface is told twice a second: a text that changes costs more than the whole matter */
        if (frame.time - this.told > 0.5) {
            this.told = frame.time;
            this.store.detail = world.detail;
            this.store.fps = Math.round(1000 / this.stage.quality.pace);
        }
    }
}

let session: Session | undefined;

export function useSession(): Session {
    return session ??= new Session();
}
