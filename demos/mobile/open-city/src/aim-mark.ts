/*
 * Where the mark of the aim is on the window, at each frame: on who is locked, else in the middle. The component that
 * draws it gives its canvas: it's moved by hand, the store doesn't know.
 */
import { chestOf } from "./game/combat/fighter.ts";
import type { Game } from "./game/game.ts";

export const MARK = 64;

export class AimMark {
    /* Who is locked, and what is left of it, 0 to 1 */
    locked = false;
    left = 1;
    private shown = false;
    private face: NidiumElement | null = null;

    attach(face: NidiumElement | null): void {
        this.face = face;
        this.shown = false;
    }

    step(game: Game, width: number, height: number): void {
        const { face } = this, { combat, scene, story } = game, { target } = combat;
        if (!face) return;
        const shows = !story.inScene && (combat.aiming || (combat.armed && combat.calm < 2));
        if (shows != this.shown) { this.shown = shows; face.opacity = shows ? 1 : 0; }
        if (!shows) return;
        let x = width / 2, y = height / 2;
        if (target) {
            const { eye, forward: f, fov } = scene, flat = Math.hypot(f.x, f.z) || 1, rx = -f.z / flat, rz = f.x / flat;
            const dx = target.x - eye.x, dy = chestOf(target) - eye.y, dz = target.z - eye.z, deep = dx * f.x + dy * f.y + dz * f.z, half = height / 2 / Math.tan(fov / 2);
            if (deep > 0.3) {
                x += (dx * rx + dz * rz) / deep * half;
                y -= (dx * -rz * f.y + dy * (rz * f.x - rx * f.z) + dz * rx * f.y) / deep * half;
            }
        }
        face.left = Math.round(x - MARK / 2); face.top = Math.round(y - MARK / 2);
        const left = target ? Math.max(0, Math.min(1, target.health / 100)) : 1;
        if ((target != null) == this.locked && Math.abs(left - this.left) < 0.01) return;
        this.locked = target != null;
        this.left = left;
        face.requestPaint();
    }
}
