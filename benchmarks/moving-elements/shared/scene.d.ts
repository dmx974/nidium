export interface Dot {
    readonly id: number;
    readonly color: number;
    readonly x: number;
    readonly y: number;
}

export const COUNT: number;
export const STAGE_WIDTH: number;
export const STAGE_HEIGHT: number;
export const DOT_SIZE: number;
export const COLORS: number;

export function xOf(id: number, frame: number): number;
export function yOf(id: number, frame: number): number;
export function createDots(): Dot[];
export function moveDots(dots: readonly Dot[], frame: number): Dot[];
