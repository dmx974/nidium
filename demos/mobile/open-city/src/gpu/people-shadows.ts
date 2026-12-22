/*
 * Who casts a shadow in which of its maps (the cascades of views.ts), and in how much detail: a map is a square seen
 * along the light, and most of the street is out of the small ones.
 */
import { MOST_DRAWN, PeopleList } from "./people-list.ts";
import type { Scene } from "./scene.ts";
import { CASCADE_RADII } from "./views.ts";

/* Meters from the player where nobody casts a shadow anymore; half a body with its arms up */
const FURTHEST = 60, BODY = 1.2;
/* The level of the mesh at least, by cascade: a texel of the first is centimeters, of the second 6 of them. No people are in
   the third: its list has everybody, for who doesn't say which map it draws */
const LEAST = [2, 3, 0, 0] as const, EVERYBODY = 2, LAST = 3;

export class PeopleShadows {
    readonly lists: readonly PeopleList[];
    private px = 0; private py = 0; private pz = 0;
    /* What is right and up on the maps */
    private rx = 1; private ry = 0;
    private ux = 0; private uy = 0; private uz = 1;

    constructor(meshes: number) { this.lists = LEAST.map(() => new PeopleList(meshes)); }

    clear({ player, sky: { key } }: Scene): void {
        for (const list of this.lists) list.clear();
        this.px = player.x; this.py = player.y; this.pz = player.z;
        /* As lookAlong() turns them in Views.placeCascade() */
        const l = 1 / Math.max(1e-6, Math.hypot(key.x, key.y));
        this.rx = -key.y * l; this.ry = key.x * l;
        this.ux = -this.ry * key.z; this.uy = this.rx * key.z; this.uz = this.ry * key.x - this.rx * key.y;
    }

    /* x, y, z: the middle of the body; the level it's seen in */
    add(person: number, x: number, y: number, z: number, head: number, body: number, level: number): void {
        const dx = x - this.px, dy = y - this.py, dz = z - this.pz, seen = level ? Math.min(LAST, level + 1) : 0;
        if (dx * dx + dz * dz > FURTHEST * FURTHEST) return;
        for (let i = 0; i < LEAST.length; i++) {
            /* The small map is around the head and the chest */
            const high = i == 3 ? dy - 1 : dy, most = CASCADE_RADII[i] + BODY;
            if (i != EVERYBODY && (Math.abs(dx * this.rx + high * this.ry) > most || Math.abs(dx * this.ux + high * this.uy + dz * this.uz) > most)) continue;
            const list = this.lists[i], least = Math.max(LEAST[i], seen);
            list.add(person, head | least); list.add(person, body | least);
        }
    }

    /* One after the other in a buffer, from this byte on */
    send(queue: GPUQueue, buffer: GPUBuffer, from: number): void {
        this.lists.forEach((list, i) => { list.gather(); if (list.count) queue.writeBuffer(buffer, from + i * MOST_DRAWN * 4, list.people, 0, list.count); });
    }
}
