/*
 * A level on the screen : what each event of the simulation shows, sounds and shakes, and what each frame gives
 * to the picture.
 */

import { Run } from "./game/run.ts";
import { LEVELS } from "./game/levels/index.ts";
import { RADIUS } from "./game/physics.ts";
import type { SimEvents } from "./game/sim.ts";
import type { PhysicsEvent, Portal, Solid, Vec3 } from "./game/world.ts";
import type { Progress } from "./game/progress.ts";
import { decorate } from "./render/scenery.ts";
import { ChaseCamera } from "./render/cameras.ts";
import { levelLights, windSparks } from "./render/lights.ts";
import { marblePose, type MarblePose } from "./render/view.ts";
import type { Audio } from "./audio/sound.ts";
import type { Stage } from "./stage.ts";
import type { GameStore } from "./store.ts";

export function clock(t: number): string {
    const m = Math.floor(t / 60), s = t - m * 60;
    return (m ? m + ":" + (s < 10 ? "0" : "") : "") + s.toFixed(1);
}

export interface Tilt { x: number; z: number }

export class LevelView {
    run: Run | null = null;
    /* Set by the self test and --bot : a player made of numbers, nothing of it is recorded */
    autoplay: ((run: Run) => Tilt) | null = null;

    private readonly camera = new ChaseCamera();
    private readonly ghost: MarblePose = { ...marblePose(), q: new Float32Array([0, 0, 0, 1]), tint: [0.5, 0.8, 1] };
    private scenery: Solid[] = [];
    private tx = 0;
    private tz = 0;
    private squash = 0;
    private flash = 0;
    private doneFor = 0;
    private hintFor = 0;
    private toastFor = 0;

    constructor(private readonly stage: Stage, private readonly store: GameStore, private readonly audio: Audio,
        private readonly progress: Progress, private readonly over: () => void) {}

    /* Time slows as the marble crosses the goal */
    get slow(): number {
        return this.doneFor > 0 ? (this.doneFor < 1.4 ? 0.28 : 0.6) : 1;
    }

    load(level: number, seed: number): void {
        const endless = level >= LEVELS.length;
        this.run = new Run(level, seed, this.events(), endless ? null : this.progress.ghost(level));
        this.dress();
        this.store.$patch({
            level, theme: this.run.world.theme, total: this.run.world.crystals.length * (endless ? 0 : 1),
            hint: endless ? "How far can you go?" : LEVELS[level].hint
        });
        this.reset();
    }

    /* Instant : the level as it was, the marble at the start */
    restart(): void {
        const run = this.run!;
        // The endless way lost what was behind : it's built again from its seed
        if (run.endless) return this.load(run.level, run.seed);
        run.restart();
        this.reset();
        this.store.$patch({ hint: LEVELS[run.level].hint });
    }

    private reset(): void {
        this.doneFor = this.flash = this.squash = 0;
        this.tx = this.tz = 0;
        this.hintFor = 4.5;
        this.toastFor = 0;
        this.camera.cut();
        this.store.$patch({ crystals: 0, distance: 0, toast: "" });
    }

    private dress(): void {
        const run = this.run!;
        this.scenery = decorate(run.world, run.world.theme, run.endless ? run.seed : run.level * 7 + 3);
        this.stage.renderer!.setWorld(run.world, this.scenery);
    }

    say(text: string, seconds = 1.6): void {
        this.store.toast = text;
        this.toastFor = seconds;
    }

    private burst(x: number, y: number, z: number, count: number, speed: number, life: number, color: Vec3, size: number): void {
        this.stage.renderer!.effects.burst(x, y, z, count, speed, life, color, size, this.stage.view.time);
    }

    private glow(k: number, blue = 0): Vec3 {
        const t = this.stage.palette.now.tint;
        return [t[0] * k, t[1] * k, t[2] * k + blue];
    }

    private events(): SimEvents {
        return {
            physics: (type, value, at) => this.physics(type, value, at),
            crystal: (count, c) => {
                this.audio.crystal(count);
                window.haptic?.("light");
                this.burst(c.x, c.y, c.z, 26, 4.5, 0.9, this.glow(3), 0.085);
                this.flash = Math.max(this.flash, 0.05);
                const total = this.run!.world.crystals.length;
                if (this.run!.endless) return;
                this.store.crystals = count;
                this.audio.world(this.store.theme, 0.28 + 0.65 * count / total);
                if (count === total) this.say("All crystals");
            },
            checkpoint: (c) => {
                this.audio.chord(false);
                window.haptic?.("medium");
                this.say("Checkpoint", 1.2);
                this.burst(c.x, c.y + 0.2, c.z, 30, 3.5, 1.1, this.glow(2), 0.07);
            },
            goal: (time) => this.win(time),
            fall: () => {
                this.audio.play("fall", { dur: 0.6, intensity: 0.4 });
                window.haptic?.("warning");
            },
            respawn: () => {
                this.flash = -0.6;
                this.camera.cut();
                this.tx = this.tz = 0;
            }
        };
    }

    private physics(type: PhysicsEvent, value: number, at?: Solid | Portal): void {
        const m = this.run!.sim.marble, pose = this.stage.view.marble;
        if (type === "impact") {
            this.squash = Math.max(this.squash, Math.min(0.32, value * 0.028));
            pose.sx = m.inx; pose.sy = m.iny; pose.sz = m.inz;
            this.audio.impact(value, at as Solid);
            if (value > 7) {
                this.camera.trauma = Math.min(1, this.camera.trauma + (value - 7) * 0.045);
                window.haptic?.("medium");
            }
            this.burst(m.x - m.inx * RADIUS, m.y - m.iny * RADIUS, m.z - m.inz * RADIUS, Math.min(14, value | 0), 1.8, 0.8, [0.75, 0.7, 0.45], 0.05);
        } else if (type === "jump") {
            this.audio.play("pop", { pitch: 320, intensity: 0.5 });
            this.burst(m.x, m.y - RADIUS, m.z, 7, 1.4, 0.4, [0.8, 0.8, 0.9], 0.045);
        } else if (type === "spring") {
            this.audio.play("pop", { pitch: 180, intensity: 0.9 });
            this.audio.play("whoosh", { dur: 0.5, intensity: 0.5 });
            window.haptic?.("medium");
            this.squash = 0.3;
            pose.sx = 0; pose.sy = 1; pose.sz = 0;
            this.burst(m.x, m.y - RADIUS, m.z, 18, 3, 0.6, [3, 1, 0.6], 0.06);
        } else if (type === "portal") {
            const gate = at as Portal;
            this.audio.play("zap", { note: 76, intensity: 0.6 });
            this.audio.play("whoosh", { dur: 0.7, intensity: 0.6 });
            window.haptic?.("heavy");
            this.flash = 0.45;
            this.burst(gate.x, gate.y, gate.z, 24, 4, 0.7, [0.6, 1.6, 3], 0.08);
            this.burst(m.x, m.y, m.z, 24, 4, 0.7, [0.6, 1.6, 3], 0.08);
        } else if (type === "crack") {
            this.audio.play("impact", { intensity: 0.35, material: "wood", size: 0.7 });
        }
    }

    private win(time: number): void {
        const run = this.run!, bits = run.stars(LEVELS[run.level].par);
        // Only what a person played is kept
        const result = this.autoplay ? { time, bits, best: time, record: false }
            : this.progress.finish(run.level, time, bits, run.record.slice());
        this.doneFor = 1e-3;
        this.audio.chord(true);
        this.audio.play("riser", { dur: 1.2, intensity: 0.3, note: 62 });
        this.audio.world(this.store.theme, 1);
        window.haptic?.("success");
        this.store.$patch({ result, records: this.progress.save.levels.slice(), toast: "", hint: "" });
        const g = run.world.goal!;
        for (let i = 0; i < 3; i++) this.burst(g.x, g.y + 1, g.z, 40, 5 + i, 1.6, this.glow(3, i), 0.09);
    }

    /* One frame. |playing| : the player has the marble. |thumb| : what is asked. */
    frame(dt: number, playing: boolean, thumb: Tilt): void {
        const run = this.run!, sim = run.sim, m = sim.marble, v = this.stage.view, slow = this.slow;
        const moving = this.store.screen !== "pause";

        // The tilt goes towards what the thumb asks, fast
        const asked = this.autoplay && playing ? this.autoplay(run) : thumb;
        const k = this.autoplay ? 1 : 1 - Math.exp(-dt * 16);
        this.tx += (asked.x - this.tx) * k;
        this.tz += (asked.z - this.tz) * k;
        if (moving) {
            if (run.advance(dt * slow, playing ? this.tx : 0, playing ? this.tz : 0)) this.dress();
            if (run.endless && sim.falls) return this.over();
        }
        this.timers(dt, playing);
        this.pose(dt);
        this.audio.rolling(dt, m);
        if (playing) this.effects(dt);

        this.camera.update(v, sim, dt, this.stage.renderer!.width / this.stage.renderer!.height, this.tx, this.tz);
        const screen = this.store.screen;
        v.dof = screen !== "play" ? 0.85 : sim.done ? 0.6 : 0;
        this.flash *= Math.exp(-dt * 6);
        v.flash = this.flash;
        v.aberration += Math.abs(this.flash) * 0.05 + (slow < 1 ? 0.012 : 0);
        v.exposure = screen === "over" ? 0.8 : 1;
        v.saturation = screen === "pause" ? 0.75 : 1;

        const fx = this.stage.renderer!.effects;
        levelLights(fx, run.world, this.stage.palette.now.tint, v.time, v.target[2]);
        v.crystals = fx.crystalCount; v.rings = fx.ringCount; v.halos = fx.haloCount;
    }

    /* The goal, the hint and the messages that go by themselves ; what the top of the screen shows */
    private timers(dt: number, playing: boolean): void {
        const run = this.run!, store = this.store;
        if (this.doneFor > 0) {
            this.doneFor += dt;
            if (this.doneFor > 1.9 && store.screen === "play") store.screen = "finish";
        }
        if (!playing) return;
        if (this.hintFor > 0 && (this.hintFor -= dt) <= 0) store.hint = "";
        if (this.toastFor > 0 && (this.toastFor -= dt) <= 0) store.toast = "";
        // Written when it changes only, ten times a second at most
        if (run.endless) {
            store.distance = run.distance;
            store.clock = run.distance + " m";
            store.note = "seed " + run.seed;
        } else {
            store.clock = clock(run.sim.time);
            const best = store.records[run.level]?.time;
            store.note = run.hasGhost && best ? "best " + clock(best) : LEVELS[run.level].name;
        }
    }

    private pose(dt: number): void {
        const run = this.run!, m = run.sim.marble, v = this.stage.view, pose = v.marble, tint = this.stage.palette.now.tint;
        pose.x = m.x; pose.y = m.y; pose.z = m.z;
        pose.q.set(m.q);
        this.squash *= Math.exp(-dt * 11);
        pose.squash = this.squash * (1 + (this.squash > 0.02 ? Math.sin(v.time * 40) * 0.25 : 0));
        pose.tint[0] = tint[0]; pose.tint[1] = tint[1]; pose.tint[2] = tint[2];
        v.ghost = this.store.screen === "play" && run.ghostAt(this.ghost) ? this.ghost : null;
    }

    /* The trail of speed and the wind */
    private effects(dt: number): void {
        const run = this.run!, m = run.sim.marble, fx = this.stage.renderer!.effects, now = this.stage.view.time;
        if (m.speed > 8 && Math.random() < dt * 40) fx.spark(m.x, m.y, m.z, 0, 0.2, 0, now, 0.45, this.stage.palette.now.tint, 0.11);
        windSparks(fx, run.world, m.y, m.z, dt, now);
    }
}
