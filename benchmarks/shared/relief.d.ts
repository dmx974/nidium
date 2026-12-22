/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/** [inset, how far along the shadow, blur, spread, color] */
export type Material = readonly (readonly [boolean, number, number, number, string])[];

export interface Direction {
    /** -1 to 1, away from the lamp */
    readonly sx: number;
    readonly sy: number;
}

export interface Lamp {
    x: number;
    y: number;
}

export function WHITE(alpha: number): string;
export function SHADE(alpha: number): string;
export function shadowAt(x: number, y: number, lamp: Lamp): Direction;
export function shadowList(material: Material, direction: Direction): { x: number; y: number; blur: number; spread: number; color: string; inset: boolean }[];
export function boxShadowRule(material: Material): string;
