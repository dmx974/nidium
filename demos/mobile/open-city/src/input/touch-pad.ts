/*
 * The fingers: one on the stick, one on the pedals, one that turns the camera, in any order. The mouse is a finger like
 * the others.
 */
import { clamp } from "../core/math.ts";
import type { ButtonName, HudLayout, Spot } from "../layout.ts";

/* The number of the mouse; the fingers count from 1 */
export const MOUSE = 0;

/* The stick appears under the finger, and gives -1 to 1 */
export interface Stick { held: boolean; x: number; y: number; knobX: number; knobY: number; readonly value: { x: number; y: number } }

interface Finger { role: ButtonName | "stick" | "look"; x: number; y: number }

/* Radians of the camera for a point */
const TURN = 0.0062;
const SPARE = 9;

export class TouchPad {
    readonly stick: Stick = { held: false, x: 0, y: 0, knobX: 0, knobY: 0, value: { x: 0, y: 0 } };
    readonly down = new Set<ButtonName>();
    /* What the camera is to turn by, taken by who reads it */
    readonly look = { x: 0, y: 0 };
    sensitivity = 1;
    /* A picture is taken: nobody walks */
    looksOnly = false;
    private readonly fingers = new Map<number, Finger>();

    constructor(
        public layout: HudLayout, private readonly shown: (name: ButtonName) => boolean, private readonly pressed: (name: ButtonName) => void,
        private readonly moved: () => void
    ) {}

    start(id: number, x: number, y: number): void {
        const button = this.buttonAt(x, y), role = button || (!this.looksOnly && this.onStickSide(x, y) && !this.stick.held ? "stick" : "look");
        this.fingers.set(id, { role, x, y });
        if (button) {
            this.down.add(button);
            this.pressed(button);
        } else if (role == "stick") {
            const { stick } = this;
            stick.held = true;
            stick.x = stick.knobX = x; stick.y = stick.knobY = y;
            stick.value.x = stick.value.y = 0;
        }
        this.moved();
    }

    move(id: number, x: number, y: number): void {
        const finger = this.fingers.get(id);
        if (!finger) return;
        if (finger.role == "stick") this.moveStick(x, y);
        else if (finger.role == "look" || finger.role == "attack") {
            /* The thumb that fires aims too */
            this.look.x += (x - finger.x) * TURN * this.sensitivity;
            this.look.y += (y - finger.y) * TURN * this.sensitivity * 0.8;
        } else if (finger.role == "go" || finger.role == "brake") this.slide(finger, x, y);
        finger.x = x; finger.y = y;
        this.moved();
    }

    end(id: number): void {
        const finger = this.fingers.get(id);
        if (!finger) return;
        this.fingers.delete(id);
        if (finger.role == "stick") {
            this.stick.held = false;
            this.stick.value.x = this.stick.value.y = 0;
        } else if (finger.role != "look") this.down.delete(finger.role);
        this.moved();
    }

    /* Nothing is held anymore: another page, another size */
    release(): void {
        this.fingers.clear();
        this.down.clear();
        this.stick.held = false;
        this.stick.value.x = this.stick.value.y = this.look.x = this.look.y = 0;
        this.moved();
    }

    private moveStick(x: number, y: number): void {
        const { stick, layout } = this, reach = layout.stick.r;
        let dx = x - stick.x, dy = y - stick.y;
        const d = Math.hypot(dx, dy);
        if (d > reach) {
            /* The finger pulls the stick along */
            const pull = (d - reach) / d;
            stick.x += dx * pull; stick.y += dy * pull;
            dx -= dx * pull; dy -= dy * pull;
        }
        stick.knobX = stick.x + dx; stick.knobY = stick.y + dy;
        stick.value.x = clamp(dx / reach, -1, 1); stick.value.y = clamp(-dy / reach, -1, 1);
    }

    /* A thumb goes from a pedal to the other without being lifted */
    private slide(finger: Finger, x: number, y: number): void {
        const over = this.buttonAt(x, y);
        if ((over != "go" && over != "brake") || over == finger.role) return;
        this.down.delete(finger.role as ButtonName);
        finger.role = over;
        this.down.add(over);
        this.pressed(over);
    }

    private buttonAt(x: number, y: number): ButtonName | null {
        let best: ButtonName | null = null, least = Infinity;
        for (const name of Object.keys(this.layout.buttons) as ButtonName[]) {
            const spot: Spot = this.layout.buttons[name], d = Math.hypot(x - spot.x, y - spot.y) - spot.r;
            if (d < SPARE && d < least && this.shown(name)) { best = name; least = d; }
        }
        return best;
    }

    private onStickSide(x: number, y: number): boolean {
        const { stick } = this.layout;
        return x < stick.x + 105 && y > stick.y - 190;
    }
}
