/*
 * What the fingers and the keys ask, as the controls of the game.
 */
import { clamp } from "../core/math.ts";
import { Shape } from "../physics/car-types.ts";
import type { Controls } from "./controls.ts";
import type { Keyboard } from "./keyboard.ts";
import type { TouchPad } from "./touch-pad.ts";

/* The camera alone: the one of the phone */
export function readLook(controls: Controls, { look }: TouchPad): void {
    controls.lookX += look.x; controls.lookY += look.y;
    look.x = look.y = 0;
}

export function readInput(controls: Controls, pad: TouchPad, keys: Keyboard, craft: Shape | null, dt: number): void {
    const { stick, down } = pad;
    readLook(controls, pad);
    if (craft != null) {
        keys.turnWheel(dt);
        /* Softer around its middle: a car goes straight without care */
        const x = stick.value.x;
        controls.steer = clamp(Math.sign(x) * Math.pow(Math.abs(x), 1.5) + keys.steer, -1, 1);
        /* What flies leans where the stick goes, and has its height under the other thumb */
        const flies = craft == Shape.Heli, up = flies ? Number(keys.space) : keys.up, back = flies ? Number(keys.shift) : keys.back;
        controls.pitch = flies ? clamp(stick.value.y + keys.up - keys.back, -1, 1) : 0;
        controls.throttle = down.has("go") ? 1 : up;
        controls.brake = down.has("brake") ? 1 : back;
        controls.handBrake = !flies && (down.has("drift") || keys.space);
        controls.horn = down.has("horn") || keys.horn;
        controls.moveX = controls.moveY = 0;
        controls.attack = false;
        return;
    }
    controls.moveX = clamp(stick.value.x + keys.x, -1, 1);
    controls.moveY = clamp(stick.value.y + keys.up - keys.back, -1, 1);
    controls.attack = down.has("attack") || keys.strike;
    controls.run = down.has("run") || keys.shift;
    controls.steer = controls.throttle = controls.brake = controls.pitch = 0;
    controls.handBrake = controls.horn = false;
}
