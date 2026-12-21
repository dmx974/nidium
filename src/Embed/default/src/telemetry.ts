/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What the dashboard shows of the engine, read from the engine: nothing here is made up, and a
    number the platform doesn't give is left out (shown as a dash).

    Sampler counts the frames of the loop and, four times a second, asks nidium what its last
    frame cost (document.getFrameStats()); once a second, what the JS heap and the process use
    (document.getMemoryStats(), OS.stats()), which cost more to ask.
*/

import type { DiagState } from "./store.ts";
import type { SceneInfo } from "./scene.ts";

const OS = require("OS");

/* How many frame intervals the graph keeps */
export const HISTORY = 96;

const SAMPLE_MS = 250;
/* The memory and the processor are asked every fourth sample */
const SLOW_EVERY = 4;

export interface Fact {
    readonly label: string;
    readonly value: string;
}

/* {{{ Formats */

export function megabytes(bytes: number, digits = 1): string {
    return bytes > 0 ? (bytes / 1048576).toFixed(digits) + " MB" : "-";
}

export function milliseconds(ms: number): string {
    return ms.toFixed(ms < 10 ? 2 : 1) + " ms";
}

export function thousands(n: number): string {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/* }}} */

export class Sampler {
    /* The last frame intervals, in milliseconds: a ring, |head| is where the next one goes */
    readonly history = new Float32Array(HISTORY);
    head = 0;
    count = 0;

    private windowStart = 0;
    private windowFrames = 0;
    private windowWorst = 0;
    private samples = 0;
    private processMs = -1;
    private processAt = 0;
    private memoryAt = 0;

    /* The loop starts (again): the frames before don't count */
    restart(now: number): void {
        this.windowStart = now;
        this.windowFrames = 0;
        this.windowWorst = 0;
    }

    /*
        A frame of the loop, |interval| ms after the one before. Returns what to give the store
        when a sample is due, null otherwise.
    */
    frame(now: number, interval: number, previous: DiagState): Partial<DiagState> | null {
        this.history[this.head] = interval;
        this.head = (this.head + 1) % HISTORY;
        this.count = Math.min(HISTORY, this.count + 1);

        this.windowFrames++;
        if (interval > this.windowWorst) {
            this.windowWorst = interval;
        }

        const elapsed = now - this.windowStart;
        if (elapsed < SAMPLE_MS) {
            return null;
        }

        const sample: Partial<DiagState> = {
            live: true,
            samples: previous.samples + 1,
            fps: this.windowFrames * 1000 / elapsed,
            frameMs: elapsed / this.windowFrames,
            worstMs: this.windowWorst
        };
        this.restart(now);
        this.engine(sample, previous, 0.5);

        if (this.samples++ % SLOW_EVERY == 0) {
            this.memory(sample, now);
        }
        return sample;
    }

    /* The loop stopped: what is still true of a window that draws nothing */
    idle(now: number, previous: DiagState): Partial<DiagState> {
        const sample: Partial<DiagState> = { live: false, samples: previous.samples + 1, fps: 0 };
        this.engine(sample, previous, 0);
        /* Frames asked one at a time (a slider moved while paused) end here each time */
        if (now - this.memoryAt > 500) {
            this.memory(sample, now);
        }
        this.processMs = -1;
        sample.cpuPercent = -1;
        return sample;
    }

    /* What the last frame of nidium cost. The times are smoothed: they are the ones of one frame */
    private engine(sample: Partial<DiagState>, previous: DiagState, keep: number): void {
        const stats = document.getFrameStats();
        const smooth = (before: number, now: number | undefined): number =>
            now === undefined ? before : before * keep + now * (1 - keep);

        sample.framesRun = stats.frames;
        sample.framesDrawn = stats.drawn || 0;
        sample.framesPartial = stats.partial || 0;
        sample.surfaces = stats.surfaces || 0;
        sample.surfaceBytes = stats.surfaceBytes || 0;
        if (stats.composed !== undefined) {
            sample.composed = stats.composed;
        }
        if (keep > 0) {
            sample.renderMs = smooth(previous.renderMs, stats.renderMs);
            sample.jsMs = smooth(previous.jsMs, stats.jsMs);
            sample.layoutMs = smooth(previous.layoutMs, stats.layoutMs);
            sample.composeMs = smooth(previous.composeMs, (stats.layerizeMs || 0) + (stats.compositionMs || 0));
            sample.drawMs = smooth(previous.drawMs, (stats.drawMs || 0) + (stats.flushMs || 0));
            sample.gpuWaitMs = smooth(previous.gpuWaitMs, stats.gpuWaitMs);
            sample.gcMs = smooth(previous.gcMs, stats.gcMs);
        }
    }

    private memory(sample: Partial<DiagState>, now: number): void {
        this.memoryAt = now;

        const memory = document.getMemoryStats() as Record<string, any>;
        sample.heapBytes = memory.heap || 0;
        if (Array.isArray(memory.canvases)) {
            sample.canvases = memory.canvases.length;
        }

        if (typeof OS.stats != "function") {
            return;
        }
        const system = OS.stats();
        if (typeof system.rss == "number") {
            sample.rssBytes = system.rss;
        }
        /* The processor time of the process since the last time, as a share of one core */
        if (typeof system.processMs == "number") {
            if (this.processMs >= 0 && now > this.processAt) {
                sample.cpuPercent = Math.max(0, (system.processMs - this.processMs) / (now - this.processAt) * 100);
            }
            this.processMs = system.processMs;
            this.processAt = now;
        }
    }
}

/* What doesn't change while the application runs */
export function runtimeFacts(): Fact[] {
    const info = (globalThis as any).__nidium__ || {};
    const facts: Fact[] = [
        { label: "Platform", value: String(OS.platform || "-") },
        { label: "Language", value: String(OS.language || "-") },
        { label: "nidium", value: String(info.version || "-") }
    ];
    if (info.revision) {
        facts.push({ label: "Revision", value: String(info.revision).slice(0, 10) });
    }
    /* An engine that may not compile to machine code (iOS) has no WebAssembly either */
    facts.push({
        label: "WebAssembly",
        value: typeof (globalThis as any).WebAssembly == "object" ? "available" : "none (interpreter only)"
    });
    facts.push({ label: "WebGPU", value: info.gpu ? "available" : "not in this build" });

    if (typeof OS.stats == "function") {
        const system = OS.stats();
        if (system.cores) {
            facts.push({ label: "Processor", value: system.cores + " cores" });
        }
        if (system.totalBytes) {
            facts.push({ label: "Memory", value: (system.totalBytes / 1073741824).toFixed(1) + " GB" });
        }
    }
    return facts;
}

export function graphicsFacts(info: SceneInfo | null): Fact[] {
    if (!info) {
        return [{ label: "WebGL", value: "not available" }];
    }
    return [
        { label: "WebGL", value: info.version || "-" },
        { label: "GLSL", value: info.shadingLanguage || "-" },
        { label: "Vendor", value: info.vendor || "-" },
        { label: "Renderer", value: info.renderer || "-" },
        { label: "Max texture", value: info.maxTextureSize ? info.maxTextureSize + " px" : "-" },
        { label: "Samples", value: String(info.samples) },
        { label: "Extensions", value: String(info.extensions) }
    ];
}
