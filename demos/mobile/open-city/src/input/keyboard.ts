/*
 * The keys of a desktop: ZQSD, WASD or the arrows, with the pedals under the same fingers.
 */
import { clamp } from "../core/math.ts";

const LEFT = [37, 65, 81], RIGHT = [39, 68], UP = [38, 87, 90], DOWN = [40, 83];
const SHIFT = 16, SPACE = 32, HORN = 72, STRIKE = 70;

export class Keyboard {
    private readonly down = new Set<number>();
    /* The wheel takes time to turn: a key is all or nothing */
    steer = 0;

    press(code: number): void { this.down.add(code); }
    lift(code: number): void { this.down.delete(code); }
    release(): void { this.down.clear(); }

    get x(): number { return this.any(RIGHT) - this.any(LEFT); }
    get up(): number { return this.any(UP); }
    get back(): number { return this.any(DOWN); }
    get shift(): boolean { return this.down.has(SHIFT); }
    get space(): boolean { return this.down.has(SPACE); }
    get strike(): boolean { return this.down.has(STRIKE); }
    get horn(): boolean { return this.down.has(HORN); }

    turnWheel(dt: number): void {
        const wanted = this.x, rate = wanted == 0 || wanted * this.steer < 0 ? 6 : 2.8;
        this.steer += clamp(wanted - this.steer, -rate * dt, rate * dt);
    }

    private any(codes: readonly number[]): number {
        for (const code of codes) if (this.down.has(code)) return 1;
        return 0;
    }
}
