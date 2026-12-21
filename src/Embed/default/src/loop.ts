/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The one animation loop of the default document. A frame moves the camera, draws the scene and
    counts itself; it only asks for the next one while something moves: the animation (unless it
    is paused), a drag, what is left of its speed, a zoom on its way. Paused and at rest, nothing
    runs at all, and a control that changes asks for one frame (invalidate()).

    A frame reads plain objects, not the store: the store is reactive, and what a frame costs is
    what an engine without a JIT (iOS) pays sixty times a second.
*/

import type { Controls, DiagStore } from "./store.ts";
import type { Scene as SceneClass, SceneInfo, SceneParams } from "./scene.ts";

const { useDiagStore } = require("./store.ts") as typeof import("./store.ts");
const { Scene } = require("./scene.ts") as typeof import("./scene.ts");
const { Sampler } = require("./telemetry.ts") as typeof import("./telemetry.ts");

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.2;
const MAX_PITCH = 1.35;
const DRAG_SPEED = 0.0075;

export class Engine {
    readonly sampler = new Sampler();
    /* The strings of the WebGL context, once there is one */
    info: SceneInfo | null = null;
    /* Why there is no 3D view, when there is none */
    failure = "";

    private readonly store: DiagStore;
    private readonly controls: Controls;
    private readonly params: SceneParams;

    private host: NidiumElement | null = null;
    private canvas: Canvas | null = null;
    private gl: WebGLRenderingContext | null = null;
    private scene: SceneClass | null = null;

    private time = 0;
    private last = 0;
    private pending = false;
    /* Frames to run whatever moves: the layout gives a size a frame after it was asked */
    private settle = 0;

    private yawSpeed = 0;
    private pitchSpeed = 0;
    private dragging = false;
    private draggedAt = 0;

    constructor() {
        const store = this.store = useDiagStore();

        this.controls = {
            speed: 1, particles: 0, turbulence: 0, glow: 0, zoom: 1, accent: "", shading: "hybrid",
            autoRotate: true, rings: true, paused: false
        };
        this.params = {
            time: 0, yaw: 0.65, pitch: 0.3, zoom: 1, turbulence: 0, glow: 0, particles: 0, shading: 1, rings: true,
            accent: [0, 0, 0]
        };

        /* The controls, copied when one changes: each change is worth a frame */
        watchEffect(() => {
            const c = this.controls, p = this.params;
            c.speed = store.speed;
            c.zoom = store.zoom;
            c.autoRotate = store.autoRotate;
            c.paused = store.paused;
            p.particles = store.particles;
            p.turbulence = store.turbulence;
            p.glow = store.glow;
            p.shading = store.shadingIndex;
            p.rings = store.rings;
            p.accent = store.accentRgb;
            this.invalidate();
        });
    }

    /* {{{ The view */

    /* Makes the WebGL canvas of the view, in |host|, which gives it its size. False without WebGL */
    attach(host: NidiumElement): boolean {
        if (this.canvas) {
            return true;
        }
        try {
            const canvas = new Canvas(16, 16);
            canvas.position = "relative";
            canvas.left = 0;
            canvas.top = 0;
            host.add(canvas);

            const gl = canvas.getContext("webgl", { antialias: true, alpha: false, pixelRatio: window.devicePixelRatio || 1 });
            if (!gl) {
                throw new Error("this build has no WebGL context");
            }
            this.scene = new Scene(gl);
            this.info = this.scene.info;
            this.host = host;
            this.canvas = canvas;
            this.gl = gl;
        } catch (e: any) {
            this.failure = String((e && e.message) || e);
            console.error("default.nml: no 3D view: " + this.failure);
            return false;
        }
        this.invalidate(6);
        return true;
    }

    get view(): Canvas | null {
        return this.canvas;
    }

    /* Something changed: a frame, and |settle| more whatever happens in them */
    invalidate(settle = 0): void {
        if (settle > this.settle) {
            this.settle = settle;
        }
        if (!this.pending && this.scene) {
            this.pending = true;
            requestAnimationFrame(this.frame);
        }
    }

    /* }}} */
    /* {{{ The camera */

    dragStart(): void {
        this.dragging = true;
        this.yawSpeed = this.pitchSpeed = 0;
        this.draggedAt = performance.now();
        this.invalidate();
    }

    /* The pointer moved by (dx, dy) points since the last time */
    dragBy(dx: number, dy: number): void {
        if (!this.dragging) {
            return;
        }
        const p = this.params;
        const now = performance.now();
        const elapsed = Math.max(8, Math.min(60, now - this.draggedAt));
        const yaw = -dx * DRAG_SPEED;
        const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, p.pitch + dy * DRAG_SPEED)) - p.pitch;

        p.yaw += yaw;
        p.pitch += pitch;
        /* What it keeps once released */
        this.yawSpeed = this.yawSpeed * 0.5 + yaw / elapsed * 0.5;
        this.pitchSpeed = this.pitchSpeed * 0.5 + pitch / elapsed * 0.5;
        this.draggedAt = now;
        this.invalidate();
    }

    dragEnd(keepSpeed = true): void {
        if (!this.dragging) {
            return;
        }
        this.dragging = false;
        /* A pointer that stopped before it was released throws nothing */
        if (!keepSpeed || performance.now() - this.draggedAt > 120) {
            this.yawSpeed = this.pitchSpeed = 0;
        }
        this.invalidate();
    }

    /* The wheel, two fingers: the zoom is a control like the others */
    zoomBy(factor: number): void {
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.store.zoom * factor));
        this.store.zoom = Math.round(zoom * 100) / 100;
    }

    resetView(): void {
        this.params.yaw = 0.65;
        this.params.pitch = 0.3;
        this.yawSpeed = this.pitchSpeed = 0;
        this.store.zoom = 1;
        this.invalidate();
    }

    /* }}} */
    /* {{{ A frame */

    private readonly frame = (now: number): void => {
        this.pending = false;

        const scene = this.scene;
        if (!scene) {
            return;
        }
        const c = this.controls, p = this.params;
        const running = this.last > 0;
        const interval = running ? now - this.last : 0;
        /* A frame that comes late (the window was hidden) doesn't jump */
        const dt = running ? Math.min(interval, 100) : 16.7;
        this.last = now;

        if (!c.paused) {
            this.time += dt * 0.001 * c.speed;
            if (c.autoRotate && !this.dragging) {
                p.yaw += dt * 0.00012;
            }
        }
        if (!this.dragging && (this.yawSpeed != 0 || this.pitchSpeed != 0)) {
            const keep = Math.exp(-dt * 0.0045);
            p.yaw += this.yawSpeed * dt;
            p.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, p.pitch + this.pitchSpeed * dt));
            this.yawSpeed *= keep;
            this.pitchSpeed *= keep;
            if (Math.abs(this.yawSpeed) + Math.abs(this.pitchSpeed) < 0.00002) {
                this.yawSpeed = this.pitchSpeed = 0;
            }
        }
        if (p.zoom != c.zoom) {
            p.zoom += (c.zoom - p.zoom) * (1 - Math.exp(-dt * 0.014));
            if (Math.abs(p.zoom - c.zoom) < 0.002) {
                p.zoom = c.zoom;
            }
        }
        p.time = this.time;

        let sample = running ? this.sampler.frame(now, interval, this.store) : null;
        if (!running) {
            this.sampler.restart(now);
        }
        if (this.settle > 0 || sample) {
            this.fit();
        }
        scene.render(p);

        const moving = !c.paused || this.dragging || this.yawSpeed != 0 || this.pitchSpeed != 0 || p.zoom != c.zoom;
        if (this.settle > 0) {
            this.settle--;
        }
        if (moving || this.settle > 0) {
            this.pending = true;
            requestAnimationFrame(this.frame);
        } else {
            /* At rest: the next frame, whenever it comes, starts a new count */
            this.last = 0;
            sample = this.sampler.idle(now, this.store);
        }
        if (sample) {
            sample.drawCalls = scene.drawCalls;
            sample.vertices = scene.vertices;
            this.store.$patch(sample);
        }
    };

    /* The canvas has the size of its host, which the layout decides */
    private fit(): void {
        const host = this.host, canvas = this.canvas, gl = this.gl;
        if (!host || !canvas || !gl || !this.scene) {
            return;
        }
        const size = host.getDimensions();
        const width = Math.round(size.width), height = Math.round(size.height);
        if (!(width >= 1 && height >= 1)) {
            /* Not laid out yet */
            this.settle = Math.max(this.settle, 2);
            return;
        }
        if (canvas.width != width || canvas.height != height) {
            canvas.width = width;
            canvas.height = height;
            this.settle = Math.max(this.settle, 2);
        }
        /* A canvas of nidium that follows its layout has its viewport in points */
        this.scene.resize(width, height);

        const store = this.store;
        if (store.sceneWidth != width || store.sceneHeight != height
            || store.bufferWidth != gl.drawingBufferWidth || store.bufferHeight != gl.drawingBufferHeight) {
            store.$patch({
                sceneWidth: width,
                sceneHeight: height,
                bufferWidth: gl.drawingBufferWidth,
                bufferHeight: gl.drawingBufferHeight
            });
        }
    }

    /* }}} */
}

let engine: Engine | null = null;

export function useEngine(): Engine {
    if (!engine) {
        engine = new Engine();
    }
    return engine;
}
