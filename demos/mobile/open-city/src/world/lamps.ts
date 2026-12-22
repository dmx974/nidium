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
        const cells = new Uint32Array(ACROSS * DOWN * PER_CELL), n = this.numbers, near = Array.from({ length: ACROSS * DOWN }, (): [number, number][] => []);
        const column = (x: number): number => Math.min(ACROSS - 1, Math.max(0, Math.floor((x - X0) / CELL))), row = (z: number): number => Math.min(DOWN - 1, Math.max(0, Math.floor((z - Z0) / CELL)));
        /* Only the cells a lamp reaches are looked at: all of them for each lamp took two seconds on a phone */
        for (let k = 0; k < n.length; k += 8) {
            const x = n[k], z = n[k + 2], reach = n[k + 3];
            for (let j = row(z - reach); j <= row(z + reach); j++) {
                for (let i = column(x - reach); i <= column(x + reach); i++) {
                    const dx = Math.abs(x - X0 - (i + 0.5) * CELL), dz = Math.abs(z - Z0 - (j + 0.5) * CELL);
                    if (Math.hypot(Math.max(0, dx - CELL / 2), Math.max(0, dz - CELL / 2)) < reach) near[j * ACROSS + i].push([Math.hypot(dx, dz) - reach * 0.5, k / 8]);
                }
            }
        }
        near.forEach((lamps, cell) => lamps.sort((a, b) => a[0] - b[0]).slice(0, PER_CELL).forEach(([, lamp], k) => { cells[cell * PER_CELL + k] = lamp + 1; }));
        return cells;
    }
}
