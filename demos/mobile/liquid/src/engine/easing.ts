/* What follows the matter and the fingers little by little: the light of the picture, and the eye. */
import type { Look } from "../gpu/post.ts";
import type { Touch } from "../input/touches.ts";
import type { FrameContext } from "../worlds/world.ts";

const within = (x: number, most: number): number => Math.max(-most, Math.min(most, x));

/** The light of another preset doesn't come at once */
export function easeLook(look: Look, goal: Look, dt: number): void {
    const pace = 1 - Math.exp(-dt * 4);
    for (const key in goal) {
        const name = key as keyof Look;
        look[name] += (goal[name] - look[name]) * pace;
    }
}

/** The eye goes a little towards the fingers */
export function leanTo(touches: readonly Touch[], frame: FrameContext): void {
    let x = 0, y = 0;
    for (const touch of touches) {
        x += (touch.x - 0.5) * touch.force;
        y += (0.5 - touch.y) * touch.force;
    }
    const pace = 1 - Math.exp(-frame.dt * 1.8);
    frame.leanX += (within(x, 0.6) - frame.leanX) * pace;
    frame.leanY += (within(y, 0.6) - frame.leanY) * pace;
}
