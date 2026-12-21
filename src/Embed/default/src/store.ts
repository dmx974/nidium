/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The state of the default document, in one reactive store: what the controls set, what the
    window says of itself, and what the engine measured. The 3D view, the gauges and the pages
    only read it; the loop (loop.ts) and the entry script (main.ts) write the measurements.
*/

const { defineStore } = require("Store");

export type Shading = "solid" | "hybrid" | "wire";
export type PanelTab = "scene" | "engine" | "system";
export type Rgb = [number, number, number];

export interface Accent {
    readonly id: string;
    readonly label: string;
    readonly hex: string;
    readonly rgb: Rgb;
}

/* The first one is the color of the nidium logo */
export const ACCENTS: readonly Accent[] = [
    { id: "teal", label: "Teal", hex: "#2dd4bf", rgb: [0.176, 0.831, 0.749] },
    { id: "cyan", label: "Cyan", hex: "#38bdf8", rgb: [0.220, 0.741, 0.973] },
    { id: "violet", label: "Violet", hex: "#a78bfa", rgb: [0.655, 0.545, 0.980] },
    { id: "amber", label: "Amber", hex: "#fbbf24", rgb: [0.984, 0.749, 0.141] },
    { id: "rose", label: "Rose", hex: "#fb7185", rgb: [0.984, 0.443, 0.522] }
];

export const SHADINGS: readonly Shading[] = ["solid", "hybrid", "wire"];

export const MAX_PARTICLES = 3000;

/*
    The layout follows the window. Wide: the 3D view and the gauges on the left, the panel of the
    controls in a column on the right. Otherwise (a phone held upright) the panel goes under them.
*/
export interface Layout {
    readonly wide: boolean;
    /* Small gauges, where the height is short */
    readonly compact: boolean;
    readonly panelWidth: number;
    /* What the 3D view and the gauges take of the height when the panel is under them */
    readonly viewHeight: number;
    readonly stripHeight: number;
}

export function layoutOf(width: number, fullHeight: number, insets: Insets): Layout {
    /* What the system leaves of the window: the document handles the four sides itself */
    const inner = width - insets.left - insets.right;
    const height = fullHeight - insets.top - insets.bottom;
    const wide = inner >= 760 || (inner >= 560 && inner > height);
    const compact = !wide || height < 560;
    const stripHeight = compact ? 84 : 128;

    return {
        wide,
        compact,
        panelWidth: wide ? (inner >= 1100 ? 360 : inner >= 760 ? 320 : 280) : Math.max(200, inner - 24),
        viewHeight: Math.max(170, Math.min(420, Math.round(height * 0.36))) + 12 + stripHeight,
        stripHeight
    };
}

export interface Controls {
    speed: number;
    particles: number;
    turbulence: number;
    glow: number;
    zoom: number;
    accent: string;
    shading: Shading;
    autoRotate: boolean;
    rings: boolean;
    paused: boolean;
}

export interface Insets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface DiagState extends Controls {
    tab: PanelTab;

    /* The window */
    width: number;
    height: number;
    pixelRatio: number;
    colorScheme: string;
    insets: Insets;
    fingers: number;
    touched: boolean;

    /* What the loop measured (a sample every 250 ms while it runs) */
    live: boolean;
    samples: number;
    fps: number;
    frameMs: number;
    worstMs: number;
    renderMs: number;
    jsMs: number;
    layoutMs: number;
    composeMs: number;
    drawMs: number;
    gpuWaitMs: number;
    gcMs: number;
    framesRun: number;
    framesDrawn: number;
    framesPartial: number;
    composed: number;
    surfaces: number;
    surfaceBytes: number;
    canvases: number;
    heapBytes: number;
    /* -1 where the system doesn't say */
    cpuPercent: number;
    rssBytes: number;

    /* The scene */
    drawCalls: number;
    vertices: number;
    sceneWidth: number;
    sceneHeight: number;
    bufferWidth: number;
    bufferHeight: number;
}

export interface DiagStore extends DiagState {
    readonly $id: string;
    readonly layout: Layout;
    readonly wide: boolean;
    readonly compact: boolean;
    readonly panelWidth: number;
    readonly sliderWidth: number;
    readonly accentHex: string;
    readonly accentRgb: Rgb;
    readonly shadingIndex: number;
    $patch(partial: Partial<DiagState>): void;
    setTab(tab: PanelTab): void;
    setAccent(id: string): void;
    setShading(shading: Shading): void;
    togglePaused(): boolean;
    resetControls(): void;
}

export const DEFAULT_CONTROLS: Readonly<Controls> = {
    speed: 1,
    particles: 1400,
    turbulence: 0.45,
    glow: 0.6,
    zoom: 1,
    accent: "teal",
    shading: "hybrid",
    autoRotate: true,
    rings: true,
    paused: false
};

function accentOf(id: string): Accent {
    return ACCENTS.find((accent) => accent.id == id) || ACCENTS[0];
}

export const useDiagStore: () => DiagStore = defineStore("diagnostics", {
    state: (): DiagState => ({
        ...DEFAULT_CONTROLS,
        tab: "scene",

        width: 0,
        height: 0,
        pixelRatio: 1,
        colorScheme: "",
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
        fingers: 0,
        touched: false,

        live: false,
        samples: 0,
        fps: 0,
        frameMs: 0,
        worstMs: 0,
        renderMs: 0,
        jsMs: 0,
        layoutMs: 0,
        composeMs: 0,
        drawMs: 0,
        gpuWaitMs: 0,
        gcMs: 0,
        framesRun: 0,
        framesDrawn: 0,
        framesPartial: 0,
        composed: 0,
        surfaces: 0,
        surfaceBytes: 0,
        canvases: 0,
        heapBytes: 0,
        cpuPercent: -1,
        rssBytes: 0,

        drawCalls: 0,
        vertices: 0,
        sceneWidth: 0,
        sceneHeight: 0,
        bufferWidth: 0,
        bufferHeight: 0
    }),

    getters: {
        layout(state: DiagState): Layout {
            return layoutOf(state.width, state.height, state.insets);
        },
        wide(state: DiagState): boolean {
            return layoutOf(state.width, state.height, state.insets).wide;
        },
        compact(state: DiagState): boolean {
            return layoutOf(state.width, state.height, state.insets).compact;
        },
        panelWidth(state: DiagState): number {
            return layoutOf(state.width, state.height, state.insets).panelWidth;
        },
        /* A slider fills its panel, less the padding of the page */
        sliderWidth(state: DiagState): number {
            return Math.max(120, layoutOf(state.width, state.height, state.insets).panelWidth - 34);
        },
        accentHex(state: DiagState): string {
            return accentOf(state.accent).hex;
        },
        accentRgb(state: DiagState): Rgb {
            return accentOf(state.accent).rgb;
        },
        shadingIndex(state: DiagState): number {
            return Math.max(0, SHADINGS.indexOf(state.shading));
        }
    },

    actions: {
        setTab(this: DiagStore, tab: PanelTab): void {
            this.tab = tab;
        },
        setAccent(this: DiagStore, id: string): void {
            this.accent = accentOf(id).id;
        },
        setShading(this: DiagStore, shading: Shading): void {
            if (SHADINGS.indexOf(shading) >= 0) {
                this.shading = shading;
            }
        },
        togglePaused(this: DiagStore): boolean {
            this.paused = !this.paused;
            return this.paused;
        },
        /* Everything but the pause, which is not a setting of the scene */
        resetControls(this: DiagStore): void {
            const { paused, ...controls } = DEFAULT_CONTROLS;
            this.$patch(controls);
        }
    }
});
