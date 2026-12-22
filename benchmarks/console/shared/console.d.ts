/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

export interface Place { readonly x: number; readonly y: number }
export interface Lamp { readonly x: number; readonly y: number }

/** A strip at a frame: its values, from 0 to 1, and how many segments its meters light */
export interface StripState {
    readonly id: number;
    readonly knobs: readonly number[];
    readonly buttons: readonly boolean[];
    readonly fader: number;
    readonly left: number;
    readonly right: number;
}

export interface PanelState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly knobs: readonly number[];
    readonly sliders: readonly number[];
}

export const STRIPS: number;
export const PANELS: number;
export const WIDTH: number;
export const HEIGHT: number;
export const PITCH: number;
export const ROW: number;
export const SEGMENTS: number;
export const PANEL_WIDTH: number;
export const PANEL_HEIGHT: number;
export const LED_OFF: string;
export const BUTTON_OFF: string;
export const SEGMENT_OFF: string;
export const LIGHT: number;
export const LED_PLACES: readonly Place[];

export function accentOf(strip: number): string;
export function panelAccentOf(panel: number): string;
export function stripPlace(id: number): Place;
export function knobPlace(index: number): Place;
export function buttonPlace(index: number): Place & { readonly label: string };
export function segmentPlace(index: number): { readonly y: number };
export function panelKnobPlace(index: number): Place;
export function panelSliderPlace(index: number): Place;
export function dimplePlace(value: number): Place;
export function litLeds(value: number): number;
export function capTop(value: number): number;
export function segmentColor(index: number): string;
export function sliderLeft(value: number): number;
export function decibels(value: number): string;
export function stripAt(id: number, frame: number): StripState;
export function panelAt(id: number, frame: number): PanelState;
export function lampAt(frame: number): Lamp;
