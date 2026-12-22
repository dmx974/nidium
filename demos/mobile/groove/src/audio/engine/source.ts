/*
    The engine as text for the audio thread (a custom node runs in a JS context of its own), and as a
    value for the tests, which run it on the main thread.
*/
import { SCALES } from "../theory.ts";
import { createBass } from "./bass.ts";
import { createBus } from "./bus.ts";
import { createChopper } from "./chopper.ts";
import { createEngine, type Parts } from "./core.ts";
import { createDrums } from "./drums.ts";
import { createPoly } from "./poly.ts";
import type { EngineEvent } from "./protocol.ts";
import { createStutter } from "./stutter.ts";

const factories = { createBus, createDrums, createBass, createPoly, createChopper, createStutter };

export function engineSource(): string {
    const list = Object.entries(factories).map(([name, fn]) => name + ": " + String(fn)).join(",\n");
    return "({ engine: " + String(createEngine) + ",\n parts: { " + list + ", scales: " + JSON.stringify(SCALES) + " } })";
}

export function localEngine(sr: number, emit: (e: EngineEvent) => void) {
    const parts: Parts = { ...factories, scales: SCALES };
    return createEngine(sr, emit, parts);
}
