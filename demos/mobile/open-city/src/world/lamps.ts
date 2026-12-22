/*
 * The lamps of the streets and the neon signs, and which ones light a place: the ones each cell of the ground lists,
 * which is what the shaders ask. A light that finds no room in a cell stops along its side, in a straight line: the
 * cells are small enough for the most crowded one to have room (7 lights in December 2026).
 */
import type { Rgb } from "./instances.ts";

const X0 = -120, Z0 = -600, CELL = 12, ACROSS = 60, DOWN = 100, PER_CELL = 8;

/* Where the lamps of a place start in the grid, -1 outside of it: for every shader that reads it */
export const WGSL_LAMP_GRID = `
const LAMPS_PER_CELL = ${PER_CELL};
fn lampCell(p: vec2f) -> i32 {
    let g = vec2i(floor((p - vec2f(${X0}.0, ${Z0}.0)) / ${CELL}.0));
    return select(-1, (g.y * ${ACROSS} + g.x) * LAMPS_PER_CELL, g.x >= 0 && g.y >= 0 && g.x < ${ACROSS} && g.y < ${DOWN});
}`;

export class Lamps {
    /* 8 floats each: position and reach, color and kind (0 a cone toward the ground, 1 all around) */
    private readonly numbers: number[] = [];

    street(x: number, y: number, z: number): void {
        this.numbers.push(x, y, z, 21, 330, 205, 105, 0);
    }

    neon(x: number, y: number, z: number, color: Rgb, reach: number): void {
        this.numbers.push(x, y, z, reach, color[0] * 48, color[1] * 48, color[2] * 48, 1);
    }

    data(): Float32Array<ArrayBuffer> {
        return new Float32Array(this.numbers);
    }

    grid(): Uint32Array<ArrayBuffer> {
        const cells = new Uint32Array(ACROSS * DOWN * PER_CELL), n = this.numbers;
        for (let j = 0; j < DOWN; j++) {
            for (let i = 0; i < ACROSS; i++) {
                const cx = X0 + (i + 0.5) * CELL, cz = Z0 + (j + 0.5) * CELL, near: [number, number][] = [];
                for (let k = 0; k < n.length; k += 8) {
                    const d = Math.max(0, Math.hypot(Math.max(0, Math.abs(n[k] - cx) - CELL / 2), Math.max(0, Math.abs(n[k + 2] - cz) - CELL / 2)));
                    if (d < n[k + 3]) near.push([Math.hypot(n[k] - cx, n[k + 2] - cz) - n[k + 3] * 0.5, k / 8]);
                }
                near.sort((a, b) => a[0] - b[0]);
                near.slice(0, PER_CELL).forEach(([, lamp], k) => { cells[(j * ACROSS + i) * PER_CELL + k] = lamp + 1; });
            }
        }
        return cells;
    }
}
