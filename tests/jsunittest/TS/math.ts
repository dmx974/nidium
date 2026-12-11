import type { Point, Labelled } from "./types.ts";

export enum Direction {
    Up = 1,
    Down = 2,
    Left = 3,
    Right = 4,
}

export const enum BitMask {
    None = 0,
    Read = 1 << 0,
    Write = 1 << 1,
    Exec = 1 << 2,
}

export class Vec2 implements Point {
    constructor(
        public readonly x: number,
        public readonly y: number,
    ) {}

    length(): number {
        return Math.hypot(this.x, this.y);
    }

    withLabel(label: string): Labelled<Point> {
        return { x: this.x, y: this.y, label } satisfies Labelled<Point>;
    }
}

export function identity<T>(value: T): T {
    return value;
}

export function combineMask(): number {
    return BitMask.Read | BitMask.Write;
}

export const ORIGIN = { x: 0, y: 0 } as const satisfies Point;
