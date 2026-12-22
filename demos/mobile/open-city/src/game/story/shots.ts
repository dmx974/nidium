/*
 * The camera of the scenes: over the shoulder of who listens, in front of who speaks, both from the side, or from anywhere to anywhere
 * else. The faces are what tells the scene: it comes to a meter and a half of them.
 */
import type { Actor } from "../actor.ts";
import type { Staged } from "../camera.ts";
import type { Game } from "../game.ts";

type Point = readonly [x: number, y: number, z: number];

/* The height of the eyes over the feet */
const EYES = 1.58;
/* Meters behind the shoulder, and aside of it: both are in a narrow picture too */
const BEHIND = 1.45, ASIDE = 0.52;
/* From the face of who speaks, and aside of the line to who listens */
const BEFORE = 1.45, OFF = 0.8;

export class Shots {
    private from: Staged | null = null;
    private to: Staged | null = null;
    private time = 0;
    private length = 1;

    constructor(private readonly game: Game) {}

    /* From a place to another while it lasts, looking from a point to another */
    move(seconds: number, from: Point, at: Point, to: Point = from, toAt: Point = at, fov = 0.75): void {
        this.from = { x: from[0], y: from[1], z: from[2], atX: at[0], atY: at[1], atZ: at[2], fov };
        this.to = { x: to[0], y: to[1], z: to[2], atX: toAt[0], atY: toAt[1], atZ: toAt[2], fov };
        this.time = 0;
        this.length = seconds;
        this.cut();
    }

    /* Behind |a|, on the face of |b| */
    over(a: Actor, b: Actor): void {
        const { x, z } = towards(a, b), px = a.x - x * BEHIND, pz = a.z - z * BEHIND, side = this.freeSide(px, pz, x, z, ASIDE), slip = 0.10 * side;
        this.still(px + z * ASIDE * side, a.y + EYES + 0.1, pz - x * ASIDE * side, b.x - z * slip, b.y + EYES - 0.14, b.z + x * slip, 0.62);
    }

    /* The face of |a|, from beside who it talks to */
    close(a: Actor, b: Actor): void {
        const { x, z } = towards(a, b), px = a.x + x * BEFORE, pz = a.z + z * BEFORE, side = this.freeSide(px, pz, x, z, OFF);
        this.still(px + z * OFF * side, a.y + EYES + 0.02, pz - x * OFF * side, a.x, a.y + EYES - 0.12, a.z, 0.44);
    }

    /* Both, from the side */
    both(a: Actor, b: Actor, far = 4.6): void {
        const { x, z } = towards(a, b), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, side = this.freeSide(mx, mz, x, z, far), y = a.y + 1.35;
        const px = mx + z * far * side, pz = mz - x * far * side;
        this.move(9, [px, y, pz], [mx, a.y + 1.2, mz], [px + x * 0.7, y + 0.05, pz + z * 0.7], [mx, a.y + 1.2, mz], 0.62);
    }

    end(): void {
        const { camera, scene, effects } = this.game;
        if (!this.from) return;
        this.from = this.to = null;
        camera.staged = null;
        scene.lens.aperture = effects.fill = 0;
        scene.cut = true;
    }

    step(dt: number): void {
        const { from, to, game } = this;
        if (!from || !to) return;
        this.time += dt;
        const t = Math.min(1, this.time / this.length), w = t * t * (3 - 2 * t), at = game.camera.staged ??= { ...from };
        for (const key of ["x", "y", "z", "atX", "atY", "atZ", "fov"] as const) at[key] = from[key] + (to[key] - from[key]) * w;
        const focus = Math.hypot(at.atX - at.x, at.atY - at.y, at.atZ - at.z), { lens } = game.scene;
        lens.focus = focus;
        lens.aperture = focus < 6 ? 0.65 : 0;
        game.effects.fill = focus < 3.5 ? 1 : 0;
    }

    private still(x: number, y: number, z: number, atX: number, atY: number, atZ: number, fov: number): void {
        const drift = 0.05;
        this.move(8, [x, y, z], [atX, atY, atZ], [x + (atX - x) * drift, y, z + (atZ - z) * drift], [atX, atY, atZ], fov);
    }

    private cut(): void {
        this.game.camera.staged = null;
        this.game.scene.cut = true;
        this.step(0);
    }

    /* 1 or -1: the side with the fewest things between the camera and who it looks at, and none where it stands */
    private freeSide(x: number, z: number, dx: number, dz: number, far: number): number {
        const { colliders } = this.game.city, met = [0, 0];
        for (let k = 1; k <= 8; k++) {
            const away = far * k / 8;
            if (colliders.touch(x + dz * away, z - dx * away, 0.3)) met[0] += k;
            if (colliders.touch(x - dz * away, z + dx * away, 0.3)) met[1] += k;
        }
        return met[0] <= met[1] ? 1 : -1;
    }
}

function towards(a: Actor, b: Actor): { x: number; z: number } {
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1;
    return { x: dx / d, z: dz / d };
}
