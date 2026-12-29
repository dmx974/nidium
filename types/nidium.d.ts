/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 *
 * Complete TypeScript type definitions for the Nidium runtime,
 * native APIs, reactive UI framework, and built-in modules.
 */

/// <reference path="./webgpu.d.ts" />

// ============================================================================
// Core Utility & Event Types
// ============================================================================

interface NidiumEvent {
    type?: string;
    target?: any;
    currentTarget?: any;
    detail?: any;
    stopPropagation(): void;
    preventDefault(): void;
    forcePropagation?(): void;
}

interface NidiumEventEmitter {
    on(event: string, listener: (event: any) => any): this;
    addEventListener(event: string, listener: (event: any) => any): void;
    removeEventListener?(event: string, listener: (event: any) => any): void;
    emit(event: string, payload?: any): any;
    fireEvent?(event: string, payload?: any): any;
}

interface NidiumMouseEvent extends NidiumEvent {
    x: number;
    y: number;
    x_pos: number;
    y_pos: number;
    clientX: number;
    clientY: number;
    xrel?: number;
    yrel?: number;
    which: number;
    button?: number;
    altKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    metaKey?: boolean;
    files?: string[];
}

interface NidiumWheelEvent extends NidiumEvent {
    xrel: number;
    yrel: number;
    yres?: number;
    x_pos: number;
    y_pos: number;
    deltaX?: number;
    deltaY?: number;
}

interface NidiumKeyEvent extends NidiumEvent {
    keyCode: number;
    key?: string;
    code?: string;
    location: number;
    altKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    spaceKey: boolean;
    repeat: boolean;
}

interface NidiumTextInputEvent extends NidiumEvent {
    val: string;
}

interface NidiumTextEditEvent extends NidiumEvent {
    val: string;
    start: number;
    length: number;
}

interface NidiumRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * The context attributes of WebGL, and `pixelRatio`: the pixels of the drawing buffer per point of the
 * canvas. 1 by default whatever the display has (the buffer is stretched to it); give
 * `window.devicePixelRatio` for a sharp picture, and then size viewports and textures with
 * `gl.drawingBufferWidth` and `gl.drawingBufferHeight`. From 0.125 to 8.
 */
interface NidiumWebGLContextOptions {
    alpha?: boolean;
    depth?: boolean;
    stencil?: boolean;
    antialias?: boolean;
    premultipliedAlpha?: boolean;
    preserveDrawingBuffer?: boolean;
    pixelRatio?: number;
    [name: string]: any;
}

interface NidiumDimensions extends NidiumRect {
    right?: number;
    bottom?: number;
}

/**
 * What `getDimensions()` gives: the box of the last layout in its parent, and where it is in the
 * application (`aleft`, `atop`: under the title bar of the framework when there is one). All NaN
 * before the first layout, and after `bringToFront()` until the next frame.
 */
interface NidiumLayoutBox extends NidiumRect {
    aleft: number;
    atop: number;
}

type NidiumLength = number | string | "auto";
type NidiumColor = string;
type NidiumMatrix2D =
    | [number, number, number, number, number, number]
    | { a: number; b: number; c: number; d: number; e: number; f: number };

// ============================================================================
// Global Functions & Properties
// ============================================================================

declare const __dirname: string;
declare const __filename: string;

declare var module: {
    id: string;
    exports: any;
};

declare var exports: any;

declare const modules: Record<string, any>;

declare function load(path: string): void;

declare function setTimeout<TArgs extends any[]>(
    fn: (...args: TArgs) => void,
    timeout?: number,
    ...args: TArgs
): number;
declare function clearTimeout(identifier: number | undefined | null): void;

declare function setInterval<TArgs extends any[]>(
    fn: (...args: TArgs) => void,
    timeout?: number,
    ...args: TArgs
): number;
declare function clearInterval(identifier: number | undefined | null): void;

declare function setImmediate<TArgs extends any[]>(
    fn: (...args: TArgs) => void,
    ...args: TArgs
): void;

declare function queueMicrotask(callback: () => void): void;

declare function structuredClone<T>(value: T, options?: { transfer?: ArrayBuffer[] }): T;

declare function requestAnimationFrame(callback: (timestamp: number) => void): number;
declare function cancelAnimationFrame(id: number): void;

declare function btoa(data: string): string;
declare function atob(encoded: string): string;

declare interface NidiumPerformance {
    readonly timeOrigin: number;
    now(): number;
}

declare const performance: NidiumPerformance;

// ============================================================================
// Nidium Global Namespace
// ============================================================================

interface NidiumRuntime {
    readonly version?: string;
    readonly build?: string;
    readonly revision?: string;
    /** Strip TypeScript type annotations into executable JavaScript. */
    stripTypes(code: string, filename?: string): string;
    [key: string]: any;
}

declare const Nidium: NidiumRuntime;

// ============================================================================
// Console
// ============================================================================

interface NidiumConsole {
    log(...args: any[]): void;
    info(...args: any[]): void;
    warn(...args: any[]): void;
    error(...args: any[]): void;
    debug?(...args: any[]): void;
    trace?(...args: any[]): void;
    assert?(condition?: boolean, ...data: any[]): void;
    time?(label?: string): void;
    timeEnd?(label?: string): void;
    dir?(item?: any): void;
    table?(tabularData?: any, properties?: string[]): void;
    write(...args: any[]): void;
    clear(): void;
    show(): void;
    hide(): void;
    dump(...args: any[]): void;
    parse(object: any): string;
    lazylog(message: any): void;
}

declare const console: NidiumConsole;

// ============================================================================
// Process & OS & VM & Profiler & Debug
// ============================================================================

interface NidiumProcessOwner {
    uid: number;
    gid: number;
    user?: string;
    group?: string;
}

interface NidiumProcess {
    readonly argv: string[];
    readonly env: Record<string, string | undefined>;
    readonly workerId: number;
    setOwner(user: string | number, group?: string | number): void;
    getOwner(): NidiumProcessOwner;
    setSignalHandler(signal: number | string, callback: (signal: number) => void): void;
    exit(code?: number): never;
    cwd(): string;
}

declare const process: NidiumProcess;

interface NidiumSystemStats {
    cores: number;
    pid: number;
    uptime?: number;
    totalTicks?: number;
    idleTicks?: number;
    processMs?: number;
    totalBytes?: number;
    availableBytes?: number;
    rss?: number;
    peakRss?: number;
    privateBytes?: number;
    pageFaults?: number;
    readBytes?: number;
    writeBytes?: number;
    handles?: number;
}

interface NidiumOS {
    readonly language: string;
    readonly platform: "windows" | "mac" | "linux" | "ios";
    /** Instantaneous gauges and cumulative CPU / I/O counters for this process and host. */
    stats(): NidiumSystemStats;
    /** The IPv4 addresses of this machine on its networks, not the loopback: what another device connects to */
    addresses(): string[];
}

declare const OS: NidiumOS;

interface NidiumVMOptions {
    filename?: string;
    lineNumber?: number;
    scope?: Record<string, any>;
    sandbox?: Record<string, any>;
    [key: string]: any;
}

interface NidiumVM {
    run(code: string, options?: NidiumVMOptions): any;
}

declare const VM: NidiumVM;

interface NidiumProfiler {
    start(intervalUs?: number): void;
    stop(): void;
    take(): any;
    isRunning(): boolean;
}

declare const Profiler: NidiumProfiler;

interface NidiumDebug {
    serialize(value: any): string;
    unserialize(data: string): any;
}

declare const Debug: NidiumDebug;

// ============================================================================
// Web Standard Primitives (URL, URLSearchParams, TextEncoder, TextDecoder)
// ============================================================================

declare class URLSearchParams implements Iterable<[string, string]> {
    constructor(init?: string | Record<string, string> | [string, string][] | URLSearchParams);
    readonly size: number;
    append(name: string, value: string): void;
    delete(name: string, value?: string): void;
    get(name: string): string | null;
    getAll(name: string): string[];
    has(name: string, value?: string): boolean;
    set(name: string, value: string): void;
    sort(): void;
    forEach(callbackfn: (value: string, key: string, parent: URLSearchParams) => void, thisArg?: any): void;
    entries(): IterableIterator<[string, string]>;
    keys(): IterableIterator<string>;
    values(): IterableIterator<string>;
    toString(): string;
    [Symbol.iterator](): IterableIterator<[string, string]>;
}

declare class URL {
    constructor(url: string, base?: string | URL);
    href: string;
    readonly origin: string;
    protocol: string;
    username: string;
    password: string;
    host: string;
    hostname: string;
    port: string;
    pathname: string;
    search: string;
    readonly searchParams: URLSearchParams;
    hash: string;
    toString(): string;
    toJSON(): string;
    static canParse(url: string, base?: string | URL): boolean;
    static parse(url: string, base?: string | URL): URL | null;
}

declare class TextEncoder {
    readonly encoding: string;
    encode(input?: string): Uint8Array;
    encodeInto(source: string, destination: Uint8Array): { read: number; written: number };
}

interface TextDecoderOptions {
    fatal?: boolean;
    ignoreBOM?: boolean;
}

interface TextDecodeOptions {
    stream?: boolean;
}

declare class TextDecoder {
    constructor(label?: string, options?: TextDecoderOptions);
    readonly encoding: string;
    readonly fatal: boolean;
    readonly ignoreBOM: boolean;
    decode(input?: ArrayBuffer | ArrayBufferView | null, options?: TextDecodeOptions): string;
}

// ============================================================================
// Window & Document & NML
// ============================================================================

interface NidiumNavigator {
    readonly language: string;
    readonly vibrate: boolean;
    readonly appName: string;
    readonly appVersion: string;
    readonly platform: string;
    readonly userAgent: string;
}

interface NidiumInfo {
    readonly version: string;
    readonly build: string;
    readonly revision: string;
    /** WebGPU, where nidium is built with it (macOS, iOS, Windows). */
    readonly gpu?: GPU;
}

declare const __nidium__: NidiumInfo;

type NidiumCursor =
    | "default"
    | "arrow"
    | "beam"
    | "text"
    | "pointer"
    | "grabbing"
    | "drag"
    | "hidden"
    | "none"
    | "col-resize"
    | "row-resize"
    | "ns-resize"
    | "ew-resize"
    | "nwse-resize"
    | "nesw-resize"
    | "move"
    | "not-allowed"
    | (string & {});

type NidiumBackdrop = "acrylic" | "mica" | "blur" | "transparent" | "none";

/** What the system covers of the window: a status bar, a notch, the home indicator. */
interface NidiumInsets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/** The `finger` event of the window: each finger of a touch screen, at once. */
interface NidiumFingerEvent extends NidiumEvent {
    readonly phase: "start" | "move" | "end" | "cancel";
    /** From 1: the smallest number that is free */
    readonly id: number;
    readonly x: number;
    readonly y: number;
    /** Set at the start: the axis along which this finger may scroll */
    pan?: "x" | "y" | "none";
    /** The application keeps the finger: it scrolls nothing */
    preventDefault(): void;
}

interface NidiumWindow extends NidiumEventEmitter {
    left: number;
    top: number;
    innerWidth: number;
    innerHeight: number;
    outerHeight: number;
    devicePixelRatio?: number;
    title: string;
    cursor: NidiumCursor;
    titleBarColor: number;
    titleBarControlOffsetX: number;
    titleBarControlOffsetY: number;
    titleBarStyle?: string;
    readonly maximized: boolean;
    readonly customTitleBar: boolean;
    backdrop: NidiumBackdrop;
    cornerRadius: number;
    /** `safeareachange` tells when they change. All zero where nothing is covered. */
    readonly safeAreaInsets: NidiumInsets;
    /** Where the keyboard of the screen is, all zero without one. `keyboardchange` tells when it changes. */
    readonly keyboardRect: NidiumRect;
    /** The appearance of the system. `colorschemechange` tells when it changes. */
    readonly colorScheme: "light" | "dark";
    /**
     * The link the system gave the application to open (`nidium://...`, a QR code read by the camera of a phone), "" when
     * there is none. It stays for an application that replaces this one: who handles it sets it to "". The `openurl`
     * event tells when one comes while the application runs
     */
    openedURL: string;
    /** Locked content aspect ratio (width / contentHeight), or 0 for free resize. */
    aspectRatio: number;
    /** Vertical system wheel per window. By default wheel down moves page content up. */
    scrollDirection: "normal" | "reverse";
    /** PNG. With a 1–2048 pixel bound the GPU scales to fit before readback. */
    captureWindow(maxEdge?: number): ArrayBuffer;
    captureWindow(path: string): boolean;
    canvas: Canvas;
    readonly navigator: NidiumNavigator;
    readonly __nidium__: NidiumInfo;
    location: { href: string; [Symbol.toPrimitive](hint: string): string };
    fontShapes?: Record<string, string>;

    setSize(width: number, height: number): void;
    /** A finger, as the system gives one: for tests. */
    touch(phase: "start" | "move" | "end" | "cancel", id: number, x: number, y: number): void;
    /** The feedback of the system, `intensity` from 0 to 1 for an impact. False without haptics. */
    haptic(
        kind: "light" | "medium" | "heavy" | "soft" | "rigid" | "success" | "warning" | "error" | "selection",
        intensity?: number
    ): boolean;
    haptic(pattern: Array<{ time?: number; duration?: number; intensity?: number; sharpness?: number }>): boolean;
    /** Lock window content aspect ratio (width / contentHeight). Pass 0 to unlock. */
    setAspectRatio(ratio: number): void;
    setPosition?(x: number, y: number): void;
    setTextInputArea(x: number, y: number, width: number, height: number): void;
    setTitleBarArea(height: number, exclude?: NidiumRect[]): void;
    openURL(url: string): void;
    exec(cmd: string): void;
    openApplication(path: string): boolean;
    openDirDialog(fn: (files: File[]) => void): void;
    openFileDialog(types: string[] | null, fn: (files: File[]) => void): void;
    requestAnimationFrame(fn: (timestamp: number) => void): number;
    cancelAnimationFrame(id: number): void;
    center(): void;
    center(x: number, y: number): void;
    notify(title: string, body: string, sound?: boolean): void;
    notify(config: { icon: string; menu: Array<{ id: number; title: string }> }): void;
    setFrame(x: number | "center", y: number | "center", width: number, height: number): void;
    minimize(): void;
    maximize(): void;
    restore(): void;
    keepResponsive(): void;
    quit(): void;
    close(): void;

    _onready?: (event: NidiumEvent) => void;
    _onclose?: (event: NidiumEvent) => void;
    _onassetready?: (event: { data: string; tag: string; id: string }) => void;
    _onfocus?: () => void;
    _onblur?: () => void;
    _onmouseleave?: (event?: NidiumEvent) => void;
    _onmousewheel?: (event: NidiumWheelEvent) => void;
    _onkeydown?: (event: NidiumKeyEvent) => void;
    _onkeyup?: (event: NidiumKeyEvent) => void;
    _ontextinput?: (event: NidiumTextInputEvent) => void;
    _ontextedit?: (event: NidiumTextEditEvent) => void;
    _onsystemtrayclick?: (event: { id: number }) => void;
    _onmousedown?: (event: NidiumMouseEvent) => void;
    _onmouseup?: (event: NidiumMouseEvent) => void;
    _onmousemove?: (event: NidiumMouseEvent) => void;
    _onFileDragEnter?: (event: NidiumMouseEvent) => void;
    _onFileDragLeave?: (event: NidiumMouseEvent) => void;
    _onFileDrag?: (event: NidiumMouseEvent) => void;
    _onFileDragDrop?: (event: NidiumMouseEvent) => void;
    [key: string]: any;
}

declare const window: NidiumWindow;
declare const self: NidiumWindow;

interface NidiumScreenData {
    width: number;
    height: number;
    /** RGBA, one row after the other */
    readonly data: Uint8ClampedArray;
    dpi?: number;
    scale?: number;
}

interface NidiumFrameStats {
    frames: number;
    fps?: number;
    drawn?: number;
    partial?: number;
    pixels?: number;
    mismatches?: number;
    /** Times what is under a canvas was filtered for its background effect */
    backdrops?: number;
    surfaces?: number;
    surfacesUsed?: number;
    surfaceBytes?: number;
    windowBytes?: number;
    /** Active render-loop duration (ms) of the last completed frame, excluding VSync sleep */
    renderMs?: number;
    jsMs?: number;
    layoutMs?: number;
    layerizeMs?: number;
    compositionMs?: number;
    drawMs?: number;
    flushMs?: number;
    eventsMs?: number;
    gpuWaitMs?: number;
    gcMs?: number;
    composed?: number;
    [key: string]: number | undefined;
}

interface NidiumFrameRecord {
    frame: number;
    t: number;
    now: number;
    drawn: boolean;
    partial: boolean;
    pixels: number;
    composed: number;
    changed: number;
    damage: number[];
    heap: number;
    gcMs: number;
    js: number;
    layout: number;
    layerize: number;
    comp: number;
    draw: number;
    flush: number;
    events: number;
    wait: number;
}

interface NidiumFrameChange {
    idx: number;
    kind: number;
    /** Bits 1/2/4/8/16/32/64 represent content, position, opacity, clip, transform, geometry, rebuilt list. */
    mask: number;
    x: number;
    y: number;
    w: number;
    h: number;
}

interface NidiumMemoryStats {
    heap: number;
    surfaces?: number;
    [key: string]: number | undefined;
}

interface NidiumDocument {
    readonly canvas: NidiumElement;
    readonly body: NidiumElement;
    readonly documentElement: NidiumElement;
    readyState: "loading" | "interactive" | "complete";
    readonly inFrame: boolean;
    stylesheet: Record<string, any>;

    parse(nml: string): NidiumDocument;
    getCanvasById(id: string): Canvas | null;
    /** The canvas a press at this point of the application would be given to, as of the last frame */
    getCanvasAt(x: number, y: number): NidiumElement | null;
    getElementById<T extends NidiumElement = NidiumElement>(id: string): T | null;
    getElementsByTagName<T extends NidiumElement = NidiumElement>(name: string): T[];
    createElement<T extends NidiumElement = NidiumElement>(name: string): T;
    createComment(data?: string): NidiumNode;
    createTextNode(data?: string): NidiumNode;
    createDocumentFragment(): NidiumElement;
    addToRootCanvas(canvas: Canvas): void;
    getScreenData(): NidiumScreenData;
    getFrameStats(): NidiumFrameStats;
    /** Records after since. Setting trace enables change details for the next 120 frames. */
    getFrameRecords(since?: number, trace?: boolean): NidiumFrameRecord[];
    /** Up to 64 changes, or null if untraced or expired. */
    getFrameChanges(frame: number): NidiumFrameChange[] | null;
    getMemoryStats(): NidiumMemoryStats;
    getPasteBuffer(): string;
    setPasteBuffer(text: string): string;
    showFPS(show?: boolean): void;
    /** Another application in this window, by its path from this one. */
    run(path?: string): void;
    /** Back to the application that ran this one, which starts again. False when there is none. */
    back(): boolean;
    canGoBack(): boolean;
    loadFont(path: string, family?: string): boolean;
}

declare const document: NidiumDocument;

interface NMLASTNode {
    type: string;
    attributes?: Record<string, any>;
    children?: NMLASTNode[];
    text?: string;
}

interface NidiumNML {
    parse(nml: string): NMLASTNode[] | null;
    CreateTree(
        nml: string | NMLASTNode[],
        parent?: Canvas | null,
        shadowRoot?: any,
        vars?: Record<string, any>
    ): NidiumNode[];
}

declare const NML: NidiumNML;

// ============================================================================
// Canvas, 2D Context, Path2D, ImageData, Gradients, Patterns, WebGL, WebGPU
// ============================================================================

declare class ImageData {
    constructor(width: number, height: number);
    constructor(data: Uint8ClampedArray, width: number, height?: number);
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
}

interface BackgroundEffectOptions {
    /** The standard deviation of the blur, in points, as blur() in CSS */
    blur?: number;
    /** The filter functions of CSS, but drop-shadow() and url() */
    filter?: string;
    /** Of the four corners: points, or "N%" of the smallest side. Without it, the one of the box */
    radius?: number | string;
    /** How far around the canvas the effect is drawn too, in points */
    spread?: number;
    /** A program in SkSL: half4 main(float2 at), with the uniforms `resolution` and `backdrop` declared */
    shader?: string;
    uniforms?: Record<string, number | boolean | string | ArrayLike<number>>;
}

/** What is drawn behind a canvas: what the window shows under it, blurred or filtered, or what a shader gives */
declare class BackgroundEffect {
    constructor(options: BackgroundEffectOptions);
    /** Each canvas that has the effect is drawn again */
    setUniform(name: string, value: number | boolean | string | ArrayLike<number>): void;
}

declare class CanvasGradient {
    addColorStop(offset: number, color: string): void;
}

declare class CanvasPattern {
    setTransform?(matrix?: NidiumMatrix2D): void;
}

interface CanvasGLUniformInfo {
    name: string;
    type: number;
    location: number;
}

declare class CanvasGLProgram {
    getUniformLocation(name: string): number;
    getUniforms(): CanvasGLUniformInfo[];
    getActiveUniforms(): CanvasGLUniformInfo[];
    uniform1i(location: number, v: number): void;
    uniform1f(location: number, v: number): void;
    uniform2fv?(location: number, v: number[] | Float32Array): void;
    uniform3fv?(location: number, v: number[] | Float32Array): void;
    uniform4fv?(location: number, v: number[] | Float32Array): void;
    uniform2iv?(location: number, v: number[] | Int32Array): void;
    uniform3iv?(location: number, v: number[] | Int32Array): void;
    uniform4iv?(location: number, v: number[] | Int32Array): void;
    uniform(name: string, ...values: any[]): void;
    light(...args: any[]): void;
}

type Path2DBoolOp = "union" | "intersect" | "difference" | "xor" | "reverseDifference";
type CanvasFillRule = "nonzero" | "evenodd";
type CanvasLineCap = "butt" | "round" | "square";
type CanvasLineJoin = "miter" | "round" | "bevel";
type CanvasTextAlign = "left" | "right" | "center" | "start" | "end";
type CanvasTextBaseline = "top" | "hanging" | "middle" | "alphabetic" | "ideographic" | "bottom";

declare class Path2D {
    constructor(path?: Path2D | string);
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
    bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
    arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, anticlockwise?: boolean): void;
    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
    ellipse(
        x: number,
        y: number,
        radiusX: number,
        radiusY: number,
        rotation: number,
        startAngle: number,
        endAngle: number,
        anticlockwise?: boolean
    ): void;
    rect(x: number, y: number, width: number, height: number): void;
    roundRect(x: number, y: number, width: number, height: number, radii?: number | { x: number; y: number } | (number | { x: number; y: number })[]): void;
    closePath(): void;
    addPath(path: Path2D, matrix?: NidiumMatrix2D): void;
    op(other: Path2D, operation: Path2DBoolOp): Path2D;
    simplify(): Path2D;
    stroked(lineWidth: number, lineJoin?: CanvasLineJoin, lineCap?: CanvasLineCap, miterLimit?: number): Path2D;
    flattened(tolerance?: number): Path2D;
    tessellate(tolerance?: number): {
        polygons?: any[];
        triangles?: any[];
        vertices?: Float32Array | number[];
        indices?: Uint32Array | number[];
    };
    getBounds(): { x: number; y: number; width: number; height: number };
    isPointInPath(x: number, y: number, fillRule?: CanvasFillRule): boolean;
    isPointInStroke(x: number, y: number, lineWidth?: number): boolean;
    getLength(): number;
    getPointAtLength(distance: number): { x: number; y: number };
    getTangentAtLength(distance: number): { x: number; y: number; angle: number };
    trimmed(start: number, end: number): Path2D;
    toSVGString(): string;
    isInterpolatable(other: Path2D): boolean;
    interpolate(other: Path2D, t: number): Path2D | null;
    transformed(a: number, b: number, c: number, d: number, e: number, f: number): Path2D;
    isEmpty(): boolean;
}

interface NidiumTextMetrics {
    width: number;
    height?: number;
    actualBoundingBoxAscent?: number;
    actualBoundingBoxDescent?: number;
    fontBoundingBoxAscent?: number;
    fontBoundingBoxDescent?: number;
}

type CanvasImageSource = Image | Canvas | Video;

declare class CanvasRenderingContext2D {
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    globalAlpha: number;
    globalCompositeOperation: string;
    globalCompositionOperation: string;
    lineWidth: number;
    lineCap: CanvasLineCap;
    lineJoin: CanvasLineJoin;
    miterLimit: number;
    lineDashOffset: number;
    imageSmoothingEnabled: boolean;
    shadowOffsetX: number;
    shadowOffsetY: number;
    shadowBlur: number;
    shadowColor: string;
    font: string;
    fontSize: number;
    fontFamily: string;
    fontStyle: string;
    fontWeight: number | string;
    fontSkew: number;
    fontFeatureSettings: string;
    fontFile: string;
    fontText: string;
    textAlign: CanvasTextAlign;
    textBaseline: CanvasTextBaseline;

    save(): void;
    restore(): void;
    scale(x: number, y: number): void;
    rotate(angle: number): void;
    translate(x: number, y: number): void;
    transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
    iTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
    /** Concatenate the affine coefficients with a perspective divisor of g*x + h*y + 1. */
    transformPerspective(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number): void;
    resetTransform?(): void;

    clearRect(x: number, y: number, w: number, h: number): void;
    fillRect(x: number, y: number, w: number, h: number, radius?: number | number[]): void;
    strokeRect(x: number, y: number, w: number, h: number, radius?: number | number[]): void;
    strokRect(x: number, y: number, w: number, h: number, radius?: number | number[]): void;
    roundRect(x: number, y: number, w: number, h: number, radius?: number): void;
    boxShadow(x: number, y: number, w: number, h: number, radius?: number | number[], blur?: number, color?: string, offsetX?: number, offsetY?: number): void;
    boxBorders(x: number, y: number, w: number, h: number, ...args: any[]): void;
    shadow(blur: number, offsetX: number, offsetY: number, color: string): void;

    beginPath(): void;
    closePath(): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
    arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, anticlockwise?: boolean): void;
    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
    ellipse(
        x: number,
        y: number,
        radiusX: number,
        radiusY: number,
        rotation: number,
        startAngle: number,
        endAngle: number,
        anticlockwise?: boolean
    ): void;
    rect(x: number, y: number, w: number, h: number): void;

    fill(fillRule?: CanvasFillRule): void;
    fill(path: Path2D, fillRule?: CanvasFillRule): void;
    stroke(path?: Path2D): void;
    clip(fillRule?: CanvasFillRule): void;
    clip(path: Path2D, fillRule?: CanvasFillRule): void;
    isPointInPath(x: number, y: number, fillRule?: CanvasFillRule): boolean;
    isPointInPath(path: Path2D, x: number, y: number, fillRule?: CanvasFillRule): boolean;
    isPointInStroke(x: number, y: number): boolean;
    isPointInStroke(path: Path2D, x: number, y: number): boolean;
    getPathBounds(): { x: number; y: number; width: number; height: number };

    setLineDash(segments: number[]): void;
    getLineDash(): number[];

    fillText(text: string, x: number, y: number, maxWidth?: number): void;
    strokeText(text: string, x: number, y: number, maxWidth?: number): void;
    measureText(text: string): NidiumTextMetrics;
    breakText(text: string, maxWidth: number): number;
    textPath(text: string, x?: number, y?: number): Path2D;
    drawParagraph(paragraph: Paragraph, x: number, y: number): void;

    drawImage(image: CanvasImageSource, dx: number, dy: number): void;
    drawImage(image: CanvasImageSource, dx: number, dy: number, dWidth: number, dHeight: number): void;
    drawImage(
        image: CanvasImageSource,
        sx: number,
        sy: number,
        sWidth: number,
        sHeight: number,
        dx: number,
        dy: number,
        dWidth: number,
        dHeight: number
    ): void;

    createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
    createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient;
    createPattern(image: CanvasImageSource, repetition: "repeat" | "repeat-x" | "repeat-y" | "no-repeat" | null): CanvasPattern | null;

    createImageData(width: number, height: number): ImageData;
    createImageData(imageData: ImageData): ImageData;
    getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
    putImageData(imageData: ImageData, dx: number, dy: number, dirtyX?: number, dirtyY?: number, dirtyWidth?: number, dirtyHeight?: number): void;

    attachFragmentShader(shaderSource: string): CanvasGLProgram;
    detachFragmentShader(): void;
    setVertexOffset(x: number, y: number): void;
    setShader(shaderSource: string): Record<string, any>;
    setShaderFile(file: string): Record<string, any> | undefined;
}

declare class WebGLRenderingContext {
    readonly canvas: Canvas;
    readonly drawingBufferWidth: number;
    readonly drawingBufferHeight: number;
    static readonly FLOAT: number;
    static readonly FLOAT_VEC2: number;
    static readonly FLOAT_VEC3: number;
    static readonly FLOAT_VEC4: number;
    static readonly INT: number;
    static readonly INT_VEC2: number;
    static readonly INT_VEC3: number;
    static readonly INT_VEC4: number;
    static readonly UNSIGNED_BYTE: number;
    static readonly UNSIGNED_SHORT: number;
    static readonly UNSIGNED_INT: number;
    static readonly COLOR_BUFFER_BIT: number;
    static readonly DEPTH_BUFFER_BIT: number;
    static readonly STENCIL_BUFFER_BIT: number;
    static readonly POINTS: number;
    static readonly LINES: number;
    static readonly LINE_LOOP: number;
    static readonly LINE_STRIP: number;
    static readonly TRIANGLES: number;
    static readonly TRIANGLE_STRIP: number;
    static readonly TRIANGLE_FAN: number;
    static readonly ARRAY_BUFFER: number;
    static readonly ELEMENT_ARRAY_BUFFER: number;
    static readonly STATIC_DRAW: number;
    static readonly DYNAMIC_DRAW: number;
    static readonly STREAM_DRAW: number;
    static readonly VERTEX_SHADER: number;
    static readonly FRAGMENT_SHADER: number;
    static readonly COMPILE_STATUS: number;
    static readonly LINK_STATUS: number;
    static readonly TEXTURE_2D: number;
    static readonly TEXTURE_CUBE_MAP: number;
    static readonly TEXTURE0: number;
    static readonly RGBA: number;
    static readonly RGB: number;
    static readonly BLEND: number;
    static readonly DEPTH_TEST: number;
    static readonly CULL_FACE: number;
    static readonly SCISSOR_TEST: number;
    static readonly SRC_ALPHA: number;
    static readonly ONE_MINUS_SRC_ALPHA: number;
    static readonly LINEAR: number;
    static readonly NEAREST: number;
    static readonly CLAMP_TO_EDGE: number;
    static readonly REPEAT: number;
    static readonly TEXTURE_MIN_FILTER: number;
    static readonly TEXTURE_MAG_FILTER: number;
    static readonly TEXTURE_WRAP_S: number;
    static readonly TEXTURE_WRAP_T: number;
    static readonly FRAMEBUFFER: number;
    static readonly RENDERBUFFER: number;
    static readonly COLOR_ATTACHMENT0: number;
    static readonly DEPTH_ATTACHMENT: number;
    static readonly FRAMEBUFFER_COMPLETE: number;

    viewport(x: number, y: number, width: number, height: number): void;
    scissor(x: number, y: number, width: number, height: number): void;
    clearColor(red: number, green: number, blue: number, alpha: number): void;
    clearDepth(depth: number): void;
    clear(mask: number): void;
    enable(cap: number): void;
    disable(cap: number): void;
    blendFunc(sfactor: number, dfactor: number): void;
    blendFuncSeparate(srcRGB: number, dstRGB: number, srcAlpha: number, dstAlpha: number): void;
    depthFunc(func: number): void;
    depthMask(flag: boolean): void;
    cullFace(mode: number): void;
    frontFace(mode: number): void;
    createShader(type: number): any;
    shaderSource(shader: any, source: string): void;
    compileShader(shader: any): void;
    getShaderParameter(shader: any, pname: number): any;
    getShaderInfoLog(shader: any): string | null;
    deleteShader(shader: any): void;
    createProgram(): any;
    attachShader(program: any, shader: any): void;
    linkProgram(program: any): void;
    getProgramParameter(program: any, pname: number): any;
    getProgramInfoLog(program: any): string | null;
    useProgram(program: any): void;
    deleteProgram(program: any): void;
    getAttribLocation(program: any, name: string): number;
    getUniformLocation(program: any, name: string): any;
    enableVertexAttribArray(index: number): void;
    disableVertexAttribArray(index: number): void;
    vertexAttribPointer(index: number, size: number, type: number, normalized: boolean, stride: number, offset: number): void;
    createBuffer(): any;
    bindBuffer(target: number, buffer: any): void;
    bufferData(target: number, data: ArrayBuffer | ArrayBufferView | number, usage: number): void;
    bufferSubData(target: number, offset: number, data: ArrayBuffer | ArrayBufferView): void;
    deleteBuffer(buffer: any): void;
    createTexture(): any;
    activeTexture(texture: number): void;
    bindTexture(target: number, texture: any): void;
    texImage2D(...args: any[]): void;
    texSubImage2D(...args: any[]): void;
    texParameteri(target: number, pname: number, param: number): void;
    generateMipmap(target: number): void;
    deleteTexture(texture: any): void;
    createFramebuffer(): any;
    bindFramebuffer(target: number, framebuffer: any): void;
    framebufferTexture2D(target: number, attachment: number, textarget: number, texture: any, level: number): void;
    checkFramebufferStatus(target: number): number;
    deleteFramebuffer(framebuffer: any): void;
    createRenderbuffer(): any;
    bindRenderbuffer(target: number, renderbuffer: any): void;
    renderbufferStorage(target: number, internalformat: number, width: number, height: number): void;
    framebufferRenderbuffer(target: number, attachment: number, renderbuffertarget: number, renderbuffer: any): void;
    deleteRenderbuffer(renderbuffer: any): void;
    uniform1i(location: any, x: number): void;
    uniform1f(location: any, x: number): void;
    uniform2f(location: any, x: number, y: number): void;
    uniform3f(location: any, x: number, y: number, z: number): void;
    uniform4f(location: any, x: number, y: number, z: number, w: number): void;
    uniform1fv(location: any, v: Float32Array | number[]): void;
    uniform2fv(location: any, v: Float32Array | number[]): void;
    uniform3fv(location: any, v: Float32Array | number[]): void;
    uniform4fv(location: any, v: Float32Array | number[]): void;
    uniformMatrix2fv(location: any, transpose: boolean, value: Float32Array | number[]): void;
    uniformMatrix3fv(location: any, transpose: boolean, value: Float32Array | number[]): void;
    uniformMatrix4fv(location: any, transpose: boolean, value: Float32Array | number[]): void;
    drawArrays(mode: number, first: number, count: number): void;
    drawElements(mode: number, count: number, type: number, offset: number): void;
    getError(): number;
    getParameter(pname: number): any;
    getExtension(name: string): any;
    flush(): void;
    finish(): void;
    [key: string]: any;
}

interface WebGLObject { readonly [key: string]: any; }
interface WebGLShader extends WebGLObject {}
interface WebGLProgram extends WebGLObject {}
interface WebGLBuffer extends WebGLObject {}
interface WebGLTexture extends WebGLObject {}
interface WebGLFramebuffer extends WebGLObject {}
interface WebGLRenderbuffer extends WebGLObject {}
interface WebGLVertexArrayObject extends WebGLObject {}
interface WebGLUniformLocation { readonly [key: string]: any; }

declare class WebGL2RenderingContext extends WebGLRenderingContext {
    createVertexArray(): any;
    bindVertexArray(array: any): void;
    deleteVertexArray(array: any): void;
    drawArraysInstanced(mode: number, first: number, count: number, instanceCount: number): void;
    drawElementsInstanced(mode: number, count: number, type: number, offset: number, instanceCount: number): void;
    vertexAttribDivisor(index: number, divisor: number): void;
    texStorage2D(target: number, levels: number, internalformat: number, width: number, height: number): void;
    blitFramebuffer(
        srcX0: number, srcY0: number, srcX1: number, srcY1: number,
        dstX0: number, dstY0: number, dstX1: number, dstY1: number,
        mask: number, filter: number
    ): void;
    [key: string]: any;
}

declare class Canvas implements NidiumEventEmitter {
    constructor(width?: number, height?: number);

    id: string;
    idx?: number;
    tagName: string;
    position: "relative" | "absolute" | "fixed" | string;
    display: "flex" | "none" | string;
    width: NidiumLength | undefined;
    minWidth: NidiumLength | undefined;
    maxWidth: NidiumLength | undefined;
    height: NidiumLength | undefined;
    minHeight: NidiumLength | undefined;
    maxHeight: NidiumLength | undefined;
    left: NidiumLength | undefined;
    right: NidiumLength | undefined;
    top: NidiumLength | undefined;
    bottom: NidiumLength | undefined;
    marginLeft: NidiumLength | undefined;
    marginRight: NidiumLength | undefined;
    marginTop: NidiumLength | undefined;
    marginBottom: NidiumLength | undefined;
    paddingLeft: NidiumLength | undefined;
    paddingRight: NidiumLength | undefined;
    paddingTop: NidiumLength | undefined;
    paddingBottom: NidiumLength | undefined;
    flexDirection: "row" | "column" | "row-reverse" | "column-reverse" | string;
    flexWrap: "nowrap" | "wrap" | "wrap-reverse" | string;
    justifyContent: "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly" | string;
    alignItems: "stretch" | "flex-start" | "center" | "flex-end" | "baseline" | string;
    alignContent: string;
    alignSelf: string;
    flexGrow: number;
    flexShrink: number;
    flexBasis: NidiumLength;
    /** A number of points, or a percentage ("10%"), read back as it was given */
    gap: number | string;
    rowGap: number | string;
    columnGap: number | string;
    aspectRatio: number;
    scale: number;
    scaleX: number;
    scaleY: number;
    rotate: number;
    translateX: number;
    translateY: number;
    originX: number;
    originY: number;
    scrollLeft: number;
    scrollTop: number;
    allowNegativeScroll: boolean;
    visible: boolean;
    hidden?: boolean;
    ownSurface: boolean;
    overflow: boolean;
    pointerEvents: boolean;
    /** What is drawn behind the canvas, in its box or around it */
    backgroundEffect: BackgroundEffect | null;
    scrollable: boolean;
    scrollableX: boolean;
    scrollableY: boolean;
    /** What a finger may scroll from here: a drag otherwise */
    touchAction?: "auto" | "none" | "pan-x" | "pan-y";
    coating: number;
    opacity: number;
    staticLeft: number;
    staticRight: number;
    staticTop: number;
    staticBottom: number;
    fluidHeight: boolean;
    fluidWidth: boolean;
    readonly clientWidth: number;
    readonly clientHeight: number;
    readonly clientLeft: number;
    readonly clientTop: number;
    readonly contentWidth: number;
    readonly contentHeight: number;
    readonly innerWidth: number;
    readonly innerHeight: number;
    readonly computed: NidiumDimensions;
    readonly inherit: Record<string, any>;
    ctx: CanvasRenderingContext2D | null;
    __left: number;
    __top: number;
    __windowRect?: NidiumRect;

    show(): void;
    hide(): void;
    isVisible?(): boolean;
    clear(): void;
    requestPaint(): void;
    setBox(
        background: string,
        borderColor: string,
        borderWidth: number,
        radius: number,
        shadowColor: string,
        shadowBlur: number,
        shadowOffsetX: number,
        shadowOffsetY: number
    ): void;
    /** What a box of CSS paints: no context, no paint event. Null for both: it isn't a box anymore */
    setBox(style: BoxStyle | null, paragraph?: Paragraph | null): void;
    /** The whole style of the layout, with the names and the meanings of CSS, or the one of another canvas */
    setLayout(style: NidiumBoxLayout | Canvas): void;
    /** One length of that style: 0 top, 1 right, 2 bottom, 3 left, 4 width, 5 height, 6 minWidth, 7 minHeight, 8 maxWidth, 9 maxHeight */
    setLayoutLength(which: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, value: NidiumLength | null | undefined): void;
    setLayoutPosition(left: number, top: number): void;
    clearBox?(): void;
    applyTailwind?(classes: string): number;
    setTransformFast?(tx: number, ty: number, sx: number, sy: number, rot: number, opacity: number): void;
    tailwindStats?(): { l1Hits: number; l1Misses: number; l1Entries: number; tokensCompiled: number };
    tailwindClearCache?(): void;
    setTransformsBatch?(data: Float32Array, stride?: 2 | 6): number;
    /** The size of a canvas without children is the one of this text */
    setMeasure(paragraph: Paragraph | null): void;
    setZoom(zoom: number): void;
    setScale(x: number, y?: number): void;
    setSize(width: number, height: number): void;
    setSurfaceSize(width: number, height: number): void;
    toDataURL(type?: string, quality?: number): string;
    removeFromParent(): void;
    bringToFront(): void;
    sendToBack(): void;
    getParent(): Canvas | null;
    getFirstChild(): Canvas | null;
    getLastChild(): Canvas | null;
    getNextSibling(): Canvas | null;
    getPrevSibling(): Canvas | null;
    getChildren(): Canvas[];
    getDimensions(): NidiumLayoutBox;
    getVisibleRect(): NidiumRect;
    setCoordinates(x: number, y: number): void;
    translate(x: number, y: number): void;
    add(child: Canvas): Canvas;
    addMultiple(...canvases: Canvas[]): void;
    insertBefore(child: Canvas, ref: Canvas | null): Canvas;
    insertAfter(child: Canvas, ref: Canvas | null): Canvas;
    inject(nml: string | NMLASTNode[]): void;
    empty(): Canvas[];
    replaceWith(nml: string | NMLASTNode[]): Canvas[];
    /** The one of its closest parent that has one, without it */
    cursor: NidiumCursor;
    getContext(type: "2d", options?: Record<string, any>): CanvasRenderingContext2D;
    getContext(type: "webgl" | "experimental-webgl", options?: NidiumWebGLContextOptions): WebGLRenderingContext;
    getContext(type: "webgl2", options?: NidiumWebGLContextOptions): WebGL2RenderingContext;
    /**
     * `pixelRatio`: the pixels of the texture per point of the canvas, from 0.125 to 8, stretched to the
     * canvas. The ones of the display by default: 3 on many phones, where a whole picture is better drawn with 2.
     */
    getContext(type: "webgpu", options?: { pixelRatio?: number; [name: string]: any }): GPUCanvasContext;
    getContext(type: string, options?: Record<string, any>): any;
    setContext(ctx: any): void;

    on(event: string, listener: (event: any) => any): this;
    addEventListener(event: string, listener: (event: any) => any): void;
    removeEventListener?(event: string, listener: (event: any) => any): void;
    emit(event: string, payload?: any): any;
}

// ============================================================================
// Elements & Styles (Nidium Framework)
// ============================================================================

interface NidiumElementStyle {
    opacity?: number;
    overflow?: boolean;
    scrollable?: boolean;
    scrollableX?: boolean;
    scrollableY?: boolean;
    touchAction?: "auto" | "none" | "pan-x" | "pan-y";
    scrollLeft?: number;
    scrollTop?: number;
    allowNegativeScroll?: boolean;
    width?: NidiumLength;
    height?: NidiumLength;
    minWidth?: NidiumLength;
    minHeight?: NidiumLength;
    maxWidth?: NidiumLength;
    maxHeight?: NidiumLength;
    coating?: number;
    position?: "relative" | "absolute" | "fixed" | string;
    display?: "flex" | "none" | string;
    top?: NidiumLength;
    left?: NidiumLength;
    right?: NidiumLength;
    bottom?: NidiumLength;
    visible?: boolean;
    pointerEvents?: boolean;
    /** 1 (grows from nothing), "2 0 100" (grow, shrink, basis), "auto" or "none", as in CSS */
    flex?: number | string;
    margin?: NidiumLength | number[];
    marginLeft?: NidiumLength;
    marginRight?: NidiumLength;
    marginTop?: NidiumLength;
    marginBottom?: NidiumLength;
    padding?: NidiumLength | number[];
    paddingLeft?: NidiumLength;
    paddingRight?: NidiumLength;
    paddingTop?: NidiumLength;
    paddingBottom?: NidiumLength;
    cursor?: NidiumCursor;
    flexDirection?: "row" | "column" | "row-reverse" | "column-reverse" | string;
    flexWrap?: "nowrap" | "wrap" | "wrap-reverse" | string;
    justifyContent?: "flex-start" | "center" | "flex-end" | "space-between" | "space-around" | "space-evenly" | string;
    alignItems?: "stretch" | "flex-start" | "center" | "flex-end" | "baseline" | string;
    alignContent?: string;
    alignSelf?: string;
    gap?: number | string;
    rowGap?: number | string;
    columnGap?: number | string;
    flexGrow?: number;
    flexShrink?: number;
    flexBasis?: NidiumLength;
    aspectRatio?: number;
    scale?: number;
    scaleX?: number;
    scaleY?: number;
    rotate?: number;
    translateX?: number;
    translateY?: number;
    originX?: number;
    originY?: number;
    backgroundColor?: NidiumColor;
    color?: NidiumColor;
    lineHeight?: number;
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: number | string;
    fontStyle?: string;
    textAlign?: CanvasTextAlign;
    borderColor?: NidiumColor;
    borderWidth?: number;
    borderTopWidth?: number;
    borderRightWidth?: number;
    borderBottomWidth?: number;
    borderLeftWidth?: number;
    radius?: number;
    shadowBlur?: number;
    shadowColor?: NidiumColor;
    shadowOffsetX?: number;
    shadowOffsetY?: number;
    /** Any number of shadows, as in CSS: "0 2px 4px rgba(0, 0, 0, 0.4), inset 0 1px 0 white", "none", or a list */
    boxShadow?: string | readonly { x: number; y: number; blur?: number; spread?: number; color?: NidiumColor; inset?: boolean }[];
    /** What the window shows under the element, filtered: "blur(20px) saturate(140%)", "none", or an effect */
    backdropFilter?: string | BackgroundEffect | null;
    nativePaint?: boolean;
    [key: string]: any;
}

declare class NidiumNode extends Canvas {
    constructor(attributes?: Record<string, any>);
    attributes: Record<string, any>;
    computedAttributes: Record<string, any>;
    nodeType?: number;
    nodeValue?: string;
    innerHTML: string;
    textContent: string;
    shadowRoot?: any;

    getNMLContent(self?: boolean): string;
    allowsChild(): boolean;
    removeChild(child: Canvas): void;
    addSubCanvas(child: Canvas): Canvas;
    appendChild(child: Canvas): Canvas;
    hasAttribute(attr: string): boolean;
    setAttribute(attr: string, value: any): void;
    getAttribute?(attr: string): any;
    cloneNode(deep?: boolean, shadowRoot?: any): NidiumNode;
    createTree(children?: NMLASTNode[] | null): any;
    onload?(): void;
}

declare class NidiumElement extends NidiumNode {
    style: NidiumElementStyle;
    processClasses(classes: string): void;
    processInlineStyle(style: string): void;
    paint?(ctx: CanvasRenderingContext2D, width: number, height: number): void;
    onpaint?(ctx: CanvasRenderingContext2D): void;
    paintBefore?(ctx: CanvasRenderingContext2D, width: number, height: number): void;
    paintAfter?(ctx: CanvasRenderingContext2D, width: number, height: number): void;
    [key: string]: any;
}

// ============================================================================
// TextLayout & Paragraph
// ============================================================================

interface NidiumTextStyleOptions {
    family?: string | string[];
    size?: number;
    /** 1 to 1000, 400 by default */
    weight?: number;
    italic?: boolean;
    color?: NidiumColor | number;
    /** In points */
    lineHeight?: number;
    letterSpacing?: number;
    wordSpacing?: number;
    baselineShift?: number;
    /** 1 under, 2 over, 4 through, or a sum */
    decoration?: number;
    decorationColor?: NidiumColor | number;
    decorationStyle?: "solid" | "double" | "dotted" | "dashed" | "wavy";
    decorationThickness?: number;
    background?: NidiumColor | number;
    /** Four entries per shadow: x, y, blur, color */
    shadows?: (number | NidiumColor)[];
}

/** The style of a text: it can't be changed, share it between paragraphs */
declare class TextStyle {
    constructor(options?: NidiumTextStyleOptions);
}

interface NidiumParagraphOptions {
    align?: "left" | "right" | "center" | "justify" | "start" | "end";
    rtl?: boolean;
    /** False: only at the line feeds of the text */
    wrap?: boolean;
    maxLines?: number;
    /** What ends the last line when text was left out */
    ellipsis?: string;
}

declare class Paragraph {
    constructor();
    /** Starts the content: what it had is dropped */
    begin(style: TextStyle, options?: NidiumParagraphOptions): void;
    text(text: string): void;
    push(style: TextStyle): void;
    pop(): void;
    placeholder(width: number, height: number, baseline?: number, align?: number): void;
    /** Its height for this width */
    layout(width: number): number;
    /** Seven numbers per line: start, end, left, top, width, height, baseline */
    lines(): any;
    rects(start: number, end: number): any;
    placeholders(): any;
    caret(offset: number): any;
    cluster(offset: number): any;
    offsetAt(x: number, y: number): number;
    readonly width: number;
    readonly height: number;
    /** maxLines left lines out */
    readonly truncated: boolean;
}

interface NidiumBoxShadow {
    x?: number;
    y?: number;
    blur?: number;
    spread?: number;
    color?: NidiumColor;
    inset?: boolean;
}

interface NidiumBoxStyleOptions {
    background?: NidiumColor;
    /** Points, or "50%" of the smallest side */
    radius?: number | string;
    /** One, or top, right, bottom, left */
    borderWidth?: number | readonly number[];
    borderColor?: NidiumColor | readonly NidiumColor[];
    /** Or six numbers per shadow: x, y, blur, spread, BoxStyle.color(...), 1 when it's inside */
    shadows?: readonly NidiumBoxShadow[] | Float64Array;
    outline?: { width?: number; offset?: number; color?: NidiumColor } | null;
    effect?: BackgroundEffect | null;
}

/** What a box paints: it can't be changed, share it between canvases */
declare class BoxStyle {
    constructor(options: NidiumBoxStyleOptions);
    /** The number of a color, 0xAARRGGBB */
    static color(text: string): number;
}

/** A layout with the names and the meanings of CSS. What isn't given has its initial value */
interface NidiumBoxLayout {
    position?: "static" | "relative" | "absolute" | "fixed" | "sticky";
    display?: "flex" | "none" | "contents";
    boxSizing?: "border-box" | "content-box";
    overflow?: "visible" | "hidden" | "scroll";
    flexDirection?: "row" | "column" | "row-reverse" | "column-reverse";
    flexWrap?: "nowrap" | "wrap" | "wrap-reverse";
    justifyContent?: string;
    alignItems?: string;
    alignSelf?: string;
    alignContent?: string;
    flexGrow?: number;
    flexShrink?: number;
    flexBasis?: NidiumLength;
    aspectRatio?: number;
    width?: NidiumLength;
    height?: NidiumLength;
    minWidth?: NidiumLength;
    minHeight?: NidiumLength;
    maxWidth?: NidiumLength;
    maxHeight?: NidiumLength;
    /** What a canvas without child has to show, in points: the least a row or a column makes of it when it has no minimum */
    minContentWidth?: number;
    minContentHeight?: number;
    rowGap?: NidiumLength;
    columnGap?: NidiumLength;
    top?: NidiumLength;
    right?: NidiumLength;
    bottom?: NidiumLength;
    left?: NidiumLength;
    marginTop?: NidiumLength;
    marginRight?: NidiumLength;
    marginBottom?: NidiumLength;
    marginLeft?: NidiumLength;
    paddingTop?: NidiumLength;
    paddingRight?: NidiumLength;
    paddingBottom?: NidiumLength;
    paddingLeft?: NidiumLength;
    borderTopWidth?: number;
    borderRightWidth?: number;
    borderBottomWidth?: number;
    borderLeftWidth?: number;
}

declare class TextLayout {
    constructor(options?: Record<string, any>);
    readonly width: number;
    readonly height: number;
    readonly length: number;
    readonly lineCount: number;
    readonly overflow: boolean;
    readonly layoutTime: number;
    readonly layoutLines: number;
    readonly layoutCount: number;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    minPieceWidth: number;
    maxJustify: number;

    setContent(content: string | any[]): void;
    setDefaultStyle(style: Record<string, any>): void;
    text(start?: number, end?: number): string;
    setFrames(frames: any[]): void;
    addExclusion(rect: NidiumRect): number;
    updateExclusion(id: number, rect: NidiumRect): void;
    removeExclusion(id: number): void;
    clearExclusions(): void;
    layout(): void;
    draw(ctx: CanvasRenderingContext2D, x?: number, y?: number): void;
    hitTest(x: number, y: number): number;
    caretRect(offset: number): NidiumRect;
    selectionRects(start: number, end: number): NidiumRect[];
    outline(): Path2D;
    moveCaret(offset: number, direction: string, unit?: string): number;
    resetGoal(): void;
    wordAt(offset: number): { start: number; end: number };
    lineAt(offset: number): { start: number; end: number };
    paragraphAt(offset: number): { start: number; end: number };
    lineOf(offset: number): number;
    lineInfo(line: number): any;
    boxes(): any[];
    replace(start: number, end: number, text: string, style?: Record<string, any>): void;
    format(start: number, end: number, style: Record<string, any>): void;
    styleAt(offset: number): Record<string, any>;
    undo(): boolean;
    redo(): boolean;
}

// ============================================================================
// Media: Image, Video, Audio, AudioContext, AudioNode, AudioNodeLink, Stream
// ============================================================================

declare class Image implements NidiumEventEmitter {
    constructor(src?: string);
    /** null gives its pixels back at once, instead of when the image is collected */
    src: string | File | ArrayBuffer | ArrayBufferView | null;
    readonly width: number;
    readonly height: number;
    onload?: (event: NidiumEvent) => void;
    onerror?: (event: NidiumEvent) => void;
    on(event: "load" | "error" | string, listener: (event: any) => void): this;
    addEventListener(event: string, listener: (event: any) => void): void;
    emit(event: string, payload?: any): any;
}

declare class AudioNodeLink {
    readonly __brand: "AudioNodeLink";
}

interface AudioProcessFrames {
    readonly size: number;
    readonly channels?: number;
    readonly data: Float32Array[];
    readonly input?: Float32Array[];
    readonly midi?: Array<{ data: Uint8Array; time?: number }>;
}

interface AudioThreadScope {
    console: NidiumConsole;
    DSP?: NidiumDSPLib;
    [key: string]: any;
}

declare class AudioNode implements NidiumEventEmitter {
    readonly type: string;
    readonly input: AudioNodeLink[];
    readonly output: AudioNodeLink[];
    position: number;
    readonly duration: number;
    readonly bitrate: number;
    readonly metadata: Record<string, any>;

    open(source: string | Stream): void;
    play(): void;
    pause(): void;
    stop(): void;
    close(): void;
    set(values: Record<string, any>): void;
    /** The value of a parameter exactly at |time| (seconds, see currentTime) */
    setAt(name: string, value: number, time: number): void;
    /** A linear ramp to |value|, from |startTime| (now) to |endTime| */
    rampTo(name: string, value: number, endTime: number, startTime?: number): void;
    /** Drops the changes of a parameter that aren't applied yet */
    cancel(name: string): void;
    /** What the audio thread measures: "cpu", "reduction"... */
    meter(name: string): number;
    set(key: string, value: any): void;
    get(key: string): any;
    send(message: any): void;
    assignInit(fn: (this: AudioNode, scope: AudioThreadScope) => void): void;
    assignSetter(fn: (this: AudioNode, key: string, value: any, scope: AudioThreadScope) => void): void;
    assignProcessor(fn: (this: AudioNode, frames: AudioProcessFrames, scope: AudioThreadScope) => void): void;
    assignSeek(fn: (this: AudioNode, position: number, scope: AudioThreadScope) => void): void;

    on(event: "message" | "ready" | "play" | "pause" | "end" | "seek" | "buffering" | "error" | string, listener: (event: any) => void): this;
    addEventListener(event: string, listener: (event: any) => void): void;
    emit(event: string, payload?: any): any;
}

/** The engine of require("Sound"), without audio: it renders in arrays. Its commands are the ones of SoundCore.js. */
declare class SoundEngine {
    constructor(sampleRate: number, options?: { voices?: number; modal?: number; spatial?: number; seed?: number });
    readonly sampleRate: number;
    /** What the limiter adds, in samples */
    readonly latency: number;
    cmd(command: Record<string, any> | Record<string, any>[]): void;
    process(left: Float32Array, right: Float32Array, frames: number, offset?: number): void;
    meter(): Record<string, any>;
    names(): Record<string, string[]>;
    time(): number;
}

declare class AudioContext {
    readonly bufferSize: number;
    readonly channels: number;
    readonly sampleRate: number;
    readonly latency: number;
    readonly underruns: number;
    readonly backend: string;
    /** The time of the graph in seconds: the start of the next block it computes */
    readonly currentTime: number;
    /** The time the graph takes to compute a block, over the duration of a block: its average, and its peak */
    readonly cpuLoad: number;
    readonly cpuPeak: number;
    /** What the nodes took, all the threads added, over the duration of a block */
    readonly cpuWork: number;
    /** The threads the last block was computed by */
    readonly threads: number;
    /** The most it can take: 1 is the audio thread alone, 0 gives the default back */
    maxThreads: number;
    volume: number;

    createNode(type: string, inputChannels: number, outputChannels: number): AudioNode;
    connect(output: AudioNodeLink, input: AudioNodeLink): void;
    disconnect(output: AudioNodeLink, input: AudioNodeLink): void;
    run(fn: (scope: AudioThreadScope) => void): void;
    load(path: string): void;
    pFFT(xArray: Float32Array | number[], yArray: Float32Array | number[], length: number, dir: -1 | 1): void;
}

interface NidiumAudioNamespace {
    getContext(bufferSize?: number, channels?: number, sampleRate?: number): AudioContext;
}

declare const Audio: NidiumAudioNamespace;

declare class Video implements NidiumEventEmitter {
    constructor(target?: Canvas | string);
    readonly canvas: Canvas;
    readonly width: number;
    readonly height: number;
    readonly shownFrames: number;
    readonly droppedFrames: number;
    readonly decoder: "gpu" | "gpu-copy" | "cpu" | string;
    position: number;
    readonly duration: number;
    readonly bitrate: number;
    readonly metadata: Record<string, any>;

    open(source: string | Stream): void;
    play(): void;
    pause(): void;
    stop(): void;
    close(): void;
    nextFrame(): void;
    prevFrame(): void;
    frameAt(seconds: number, keyframe?: boolean): void;
    setSize(width: number, height: number): void;
    getAudioNode(): AudioNode | null;
    on(event: "frame" | "ready" | "play" | "pause" | "stop" | "end" | "seek" | "buffering" | "error" | string, listener: (event: any) => void): this;
    /** `time`: the one of the picture that was drawn, in seconds */
    on(event: "frame", listener: (event: { video: Video; time: number }) => void): this;
    addEventListener(event: string, listener: (event: any) => void): void;
    removeEventListener(event: string, listener?: (event: any) => void): void;
    emit(event: string, payload?: any): any;
}

interface UIVideoPlayerStats {
    src: string;
    width: number;
    height: number;
    duration: number;
    position: number;
    bitrate: number;
    decoder: string;
    shownFrames: number;
    droppedFrames: number;
    fps: number;
    playing: boolean;
    ready: boolean;
    hasAudio: boolean;
    shader: string;
    shaderActive: boolean;
    metadata: Record<string, any> | null;
}

interface UIVideoPlayerElement extends NidiumElement {
    src: string;
    autoplay: boolean;
    loop: boolean;
    muted: boolean;
    volume: number;
    controls: boolean;
    hud: boolean;
    filter: "none" | "cinema" | "noir" | "vibrant" | "crt" | "edge" | string;
    exposure: number;
    contrast: number;
    saturation: number;
    accent: string;
    open(src: string): void;
    play(): void;
    pause(): void;
    toggle(): void;
    stop(): void;
    close(): void;
    seek(seconds: number): void;
    nextFrame(): void;
    prevFrame(): void;
    setVolume(v: number): void;
    setMuted(m: boolean): void;
    setShader(name: string): void;
    setGrade(grade: { exposure?: number; contrast?: number; saturation?: number }): void;
    getStats(): UIVideoPlayerStats;
}

declare class Stream {
    constructor(source: string, options?: Record<string, any>);
    readonly fileSize: number;
    seek(offset: number): void;
    start(): void;
    getNextPacket(): ArrayBuffer | null;
    onProgress?: (progress: number) => void;
    onavailabledata?: (data: ArrayBuffer) => void;
}

// ============================================================================
// File, FS, DB
// ============================================================================

interface FileReadOptions {
    encoding?: "utf8" | "utf-8" | "ascii" | "binary" | string;
}

interface FileStat {
    size: number;
    mtime?: number;
    isDir?: boolean;
    isFile?: boolean;
    [key: string]: any;
}

declare class File {
    constructor(path: string, options?: FileReadOptions);
    readonly filesize: number;
    readonly filename: string;

    open(mode: string, callback: (err: string | null) => void): void;
    /* Throws when it fails */
    openSync(mode: string): void;
    read(bytes: number, callback: (err: string | null, buffer: string | ArrayBuffer) => void): void;
    readSync(bytes?: number): string | ArrayBuffer;
    write(buffer: string | ArrayBuffer, callback: (err: string | null) => void): void;
    /* Throws when it fails */
    writeSync(buffer: string | ArrayBuffer): void;
    seek(offset: number, callback?: (err: string | null) => void): void;
    seekSync(offset: number): void;
    close(callback?: (err: string | null) => void): void;
    closeSync(): void;

    static read(path: string, options: FileReadOptions, callback: (err: string | null, buffer: string | ArrayBuffer) => void): void;
    static read(path: string, callback: (err: string | null, buffer: string | ArrayBuffer) => void): void;
    static readSync(path: string, options?: FileReadOptions): string;
    static statSync(path: string): FileStat | null;
    isDir(): boolean;
    rm(): void;
    /* A directory and all it has */
    rmrf(): void;
    listFiles(callback: (err: string | null, entries: FSDirEntry[]) => void): void;
}

interface FSDirEntry {
    name: string;
    type?: "dir" | "file" | "link" | "socket" | "unknown";
    isDir?: boolean;
    size?: number;
}

interface NidiumFS {
    readDir(dir: string, callback: (err: number | null, entry: FSDirEntry) => void): void;
}

declare const FS: NidiumFS;
declare const fs: NidiumFS;

/** A database of keys and values, from `require("DB")` or `import DB from "DB"`: there is no global of this name. */
interface DB {
    set(key: string, value: any): void;
    get<T = any>(key: string): T | undefined;
    delete(key: string): void;
    close(): void;
    drop(): void;
}

interface NidiumDBConstructor {
    new (path: string): DB;
}

// ============================================================================
// Networking: HTTP, HTTPServer, WebSocket, WebSocketServer, Socket, Thread
// ============================================================================

interface HTTPRequestOptions {
    method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS" | string;
    headers?: Record<string, string>;
    body?: string | ArrayBuffer | ArrayBufferView;
    data?: string | ArrayBuffer | ArrayBufferView;
    timeout?: number;
    followRedirects?: boolean;
}

interface HTTPResponseEvent {
    statusCode?: number;
    status?: number;
    headers?: Record<string, string>;
    data?: string | ArrayBuffer;
    body?: string | ArrayBuffer;
    text?: string;
    [key: string]: any;
}

declare class HTTP implements NidiumEventEmitter {
    constructor(url: string, callback?: (event: HTTPResponseEvent) => void);
    request(options?: HTTPRequestOptions): this;
    stop(): this;
    on(event: "response" | "error" | "headers" | "progress" | string, listener: (event: any) => void): this;
    addEventListener(event: string, listener: (event: any) => void): void;
    emit(event: string, payload?: any): any;

    static get(url: string, callback: (err: any, response: HTTPResponseEvent | null) => void): void;
}

interface HTTPRequest {
    readonly method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS" | "UNKNOWN" | string;
    readonly url: string;
    readonly data: string;
    readonly headers: Record<string, string>;
    readonly client: { ip?: string; port?: number; [key: string]: any };
}

interface HTTPServerResponse {
    writeHead(statusCode: number, headers?: Record<string, string>): void;
    write(data: string | ArrayBuffer | ArrayBufferView): void;
    end(data?: string | ArrayBuffer | ArrayBufferView): void;
}

declare class HTTPServer {
    constructor(ip: string, port: number, options?: Record<string, any>);
    onrequest?: (request: HTTPRequest, response: HTTPServerResponse) => void;
    ondata?: (request: HTTPRequest, data: string | ArrayBuffer) => void;
    onDisconnect?: (client: any) => void;
    close?(): void;
}

interface WebSocketOptions {
    /** false : the certificate of the server isn't verified */
    rejectUnauthorized?: boolean;
    /** Headers sent with the handshake (Authorization...) ; null and undefined are skipped */
    headers?: Record<string, string | number | null | undefined>;
}

declare class WebSocket {
    constructor(url: string, options?: WebSocketOptions);
    constructor(url: string, protocol: string, options?: WebSocketOptions);
    onopen?: (event?: any) => void;
    onmessage?: (event: { data: string | ArrayBuffer }) => void;
    onclose?: (event?: any) => void;
    onerror?: (event?: any) => void;
    send(data: string | ArrayBuffer | ArrayBufferView): number | null;
    ping(protocol?: string): void;
    close(code?: number, reason?: string): void;
}

declare class WebSocketServerClient {
    readonly ip?: string;
    send(data: string | ArrayBuffer | ArrayBufferView): number | null;
    close(code?: number, reason?: string): void;
}

interface WebSocketHandshakeRequest {
    method: string;
    url: string;
    headers: Record<string, string>;
}

declare class WebSocketServer {
    constructor(ip: string, port: number, protocol?: string);
    onopen?: (client: WebSocketServerClient, request: WebSocketHandshakeRequest) => void;
    onmessage?: (client: WebSocketServerClient, event: { data: string | ArrayBuffer }) => void;
    onclose?: (client: WebSocketServerClient) => void;
    onupgrade?: (request: WebSocketHandshakeRequest) => boolean | void;
    onrequest?: (request: HTTPRequest, response: HTTPServerResponse) => void;
    pump(timeoutMs?: number): number;
    close?(): void;
    static randomUUID(): string;
}

declare class SocketClient {
    readonly ip: string;
    onread?: (data: string | ArrayBuffer) => void;
    ondisconnect?: () => void;
    write(data: string | ArrayBuffer | ArrayBufferView): number;
    disconnect(): void;
}

declare class Socket {
    constructor(host: string, port: number);
    binary: boolean;
    timeout: number;
    readline: boolean;
    encoding: string;

    onconnect?: () => void;
    onaccept?: (client: SocketClient) => void;
    onread?: (data: string | ArrayBuffer) => void;
    ondrain?: () => void;
    onmessage?: (data: string | ArrayBuffer, details: { ip: string; port: number }) => void;
    ondisconnect?: () => void;

    listen(protocol?: "tcp" | "udp" | "tcp-lz4"): this;
    connect(options: { rejectUnauthorized?: boolean }): this;
    connect(protocol?: "tcp" | "udp" | "ssl" | "unix" | "tcp-lz4", options?: { rejectUnauthorized?: boolean }): this;
    connect(protocol: "tcp" | "udp" | "ssl" | "unix" | "tcp-lz4", localport: number, options?: { rejectUnauthorized?: boolean }): this;
    write(data: string | ArrayBuffer | ArrayBufferView): number;
    sendTo(ip: string, port: number, data: string | ArrayBuffer | ArrayBufferView): number;
    close(): void;
}

interface ThreadMessageEvent {
    data: any;
}

declare class Thread {
    constructor(scriptOrFn: string | ((...args: any[]) => any));
    start(...args: any[]): void;
    send?(message: any): void;
    onmessage?: (event: ThreadMessageEvent) => void;
    oncomplete?: (result?: any) => void;
}

// ============================================================================
// Reactivity Primitives (Global & "Reactive" module)
// ============================================================================

interface NidiumRef<T = any> {
    value: T;
    peek(): T;
    trigger(): void;
}

interface NidiumComputedRef<T = any> {
    readonly value: T;
    peek(): T;
}

interface NidiumWritableComputedRef<T = any> {
    value: T;
    peek(): T;
}

type NidiumMaybeRef<T> = T | NidiumRef<T> | NidiumComputedRef<T>;
type NidiumMaybeRefOrGetter<T> = NidiumMaybeRef<T> | (() => T);
type NidiumWatchStopHandle = () => void;
type NidiumOnCleanup = (cleanupFn: () => void) => void;

interface NidiumWatchOptions {
    immediate?: boolean;
    deep?: boolean;
    once?: boolean;
}

interface NidiumEffectScope {
    run<T>(fn: () => T): T;
    stop(): void;
}

type NidiumToRefs<T extends Record<string, any>> = {
    [K in keyof T]: NidiumWritableComputedRef<T[K]>;
};

declare function ref<T>(value: T): T extends NidiumRef<infer V> ? NidiumRef<V> : NidiumRef<T>;
declare function ref<T = any>(): NidiumRef<T | undefined>;
declare const shallowRef: typeof ref;

declare function computed<T>(getter: (previous?: T) => T): NidiumComputedRef<T>;
declare function computed<T>(options: { get: (previous?: T) => T; set: (value: T) => void }): NidiumWritableComputedRef<T>;

declare function isRef<T>(value: NidiumRef<T> | unknown): value is NidiumRef<T>;
declare function unref<T>(value: NidiumMaybeRef<T>): T;
declare function toValue<T>(source: NidiumMaybeRefOrGetter<T>): T;

declare function reactive<T extends object>(target: T): T;
declare function isReactive(value: unknown): boolean;
declare function toRaw<T>(value: T): T;
declare function toRefs<T extends Record<string, any>>(object: T): NidiumToRefs<T>;

declare function watch<T>(
    source: NidiumRef<T> | NidiumComputedRef<T> | (() => T),
    callback: (value: T, oldValue: T | undefined, onCleanup: NidiumOnCleanup) => void,
    options?: NidiumWatchOptions
): NidiumWatchStopHandle;
declare function watch<T extends object>(
    source: T,
    callback: (value: T, oldValue: T | undefined, onCleanup: NidiumOnCleanup) => void,
    options?: NidiumWatchOptions
): NidiumWatchStopHandle;
declare function watch<T extends readonly unknown[]>(
    sources: T,
    callback: (values: any[], oldValues: any[] | undefined, onCleanup: NidiumOnCleanup) => void,
    options?: NidiumWatchOptions
): NidiumWatchStopHandle;

declare function watchEffect(fn: (onCleanup: NidiumOnCleanup) => void | (() => void)): NidiumWatchStopHandle;
declare const effect: typeof watchEffect;

declare function untrack<T>(fn: () => T): T;
declare function batch<T>(fn: () => T): T;
declare function nextTick(): Promise<void>;
declare function nextTick<T>(fn: () => T): Promise<T>;
declare function nextRender(): Promise<void>;
declare function nextRender<T>(fn: () => T): Promise<T>;
declare function effectScope(): NidiumEffectScope;

// Global store & router helpers (from Store.js / Router.js)
declare function $store<T = any>(id: string): T | undefined;
declare const $router: import("Router").RouterInstance | null;

// ============================================================================
// <script setup> Component Macros (Available in .nts / .nc / .nml scripts)
// ============================================================================

type NidiumPropConstructor<T = any> =
    | (new (...args: any[]) => T)
    | (() => T);

interface NidiumPropOption<T = any> {
    type?: NidiumPropConstructor<T> | NidiumPropConstructor<T>[];
    default?: T | (() => T);
    required?: boolean;
}

/** What a prop is, from how it's declared: Number, { type: Number, default: 1 }. Lists and objects are any */
type NidiumPropType<P> =
    P extends { type: infer C } ? NidiumPropType<C> :
    P extends NumberConstructor ? number :
    P extends StringConstructor ? string :
    P extends BooleanConstructor ? boolean :
    P extends ArrayConstructor ? any[] :
    P extends FunctionConstructor ? (...args: any[]) => any :
    any;

type NidiumPropsSpec = string[] | Record<string, NidiumPropConstructor | NidiumPropConstructor[] | NidiumPropOption>;

declare function defineProps<T extends Record<string, any> = Record<string, any>>(): Readonly<T>;
declare function defineProps<const T extends readonly string[]>(props: T): Readonly<Record<T[number], any>>;
declare function defineProps<T extends Record<string, any>>(props: T): { readonly [K in keyof T]: NidiumPropType<T[K]> };

declare function defineEmits<T extends readonly string[]>(events?: T): (event: T[number], ...args: any[]) => void;
declare function defineEmits<T extends (...args: any[]) => void>(): T;

declare function emit(event: string, ...args: any[]): void;
declare function defineExpose(exposed: Record<string, any>): void;
declare function onMounted(fn: () => void): void;
declare function onUnmounted(fn: () => void): void;

declare const $el: NidiumElement;
declare const $slots: Record<string, boolean>;
declare const $props: Record<string, any>;
declare function $emit(event: string, ...args: any[]): void;

// ============================================================================
// UI Framework (src/Embed/framework/ui/)
// ============================================================================

interface NidiumUITheme {
    name: string;
    background: string;
    foreground: string;
    card: string;
    cardForeground: string;
    popover: string;
    popoverForeground: string;
    primary: string;
    primaryForeground: string;
    secondary: string;
    track: string;
    secondaryForeground: string;
    muted: string;
    mutedForeground: string;
    accent: string;
    accentForeground: string;
    destructive: string;
    destructiveForeground: string;
    success: string;
    warning: string;
    info: string;
    border: string;
    input: string;
    ring: string;
    shadow: string;
    radius: number;
    fontSize: number;
    fontFamily: string;
    fontFamilyStrong: string;
    fontFamilyMono: string;
    [key: string]: string | number;
}

interface NidiumUIFont {
    fontSize?: number;
    fontFamily?: string;
    fontStyle?: string;
    fontWeight?: number | string;
}

interface NidiumUIPropDef {
    type?: Function;
    default?: any;
    layout?: boolean;
}

declare class NidiumUIComponent extends NidiumElement {
    static readonly props: Record<string, NidiumUIPropDef | Function>;
    static readonly textProp: string | null;

    disabled: boolean;
    hovered: boolean;
    pressed: boolean;
    focused: boolean;
    wantsTab?: boolean;
    readonly interactive: boolean;
    readonly focusable: boolean;
    readonly acceptsText: boolean;

    constructor(attributes?: Record<string, any>);
    propChanged(name: string, value: any, old: any, initial: boolean): void;
    stateChanged(name: string, value: boolean): void;
    model<T = any>(name: string): NidiumWritableComputedRef<T>;
    cursorStyle(): NidiumCursor;
    measure(): void;
    paint(ctx: CanvasRenderingContext2D, width: number, height: number): void;
    paintFocusRing(ctx: CanvasRenderingContext2D, width: number, height: number, radius?: number): void;
    tween(key: string, target: number, ms?: number, ease?: (t: number) => number): number;
    onPointerDown(e: NidiumMouseEvent): void;
    onPointerMove(dx: number, dy: number, e: NidiumMouseEvent): void;
    onPointerUp(dx: number, dy: number, e: NidiumMouseEvent): void;
    onPress(e: NidiumEvent): void;
    onFocus(): void;
    onBlur(): void;
    onText(text: string): void;
    onKeyDown(e: NidiumKeyEvent): void;
}

type NidiumUIComponentConstructor<T extends NidiumUIComponent = NidiumUIComponent> = new (
    attributes?: Record<string, any>
) => T;

interface NidiumUI {
    R: typeof import("Reactive");
    themes: { dark: NidiumUITheme; light: NidiumUITheme; [name: string]: NidiumUITheme };
    theme: NidiumUITheme;
    setTheme(theme: string | Partial<NidiumUITheme>): void;
    bind(el: NidiumElement, tokens: Record<string, keyof NidiumUITheme | string>): NidiumWatchStopHandle;
    bind(el: NidiumElement, prop: string, getter: NidiumMaybeRefOrGetter<any>): NidiumWatchStopHandle;
    alpha(color: string, alpha: number): string;
    parseColor(color: string): [number, number, number, number];
    mix(a: string, b: string, t: number): string;
    measureText(text: string, font?: NidiumUIFont): number;
    setFont(ctx: CanvasRenderingContext2D, font?: NidiumUIFont): void;
    wrapText(text: string, width: number, font?: NidiumUIFont): string[];
    /** Canonical names accepted by drawIcon, <icon> and <ui-icon>. */
    iconNames(collection?: "lucide" | "ion" | "fa"): string[];
    drawIcon(ctx: CanvasRenderingContext2D, shape: string, x: number, y: number, size: number, color?: string): boolean;
    isInside(parent: Canvas, el: Canvas | null): boolean;
    contentMoved(container: Canvas): void;
    install(): void;
    drag(
        e: NidiumMouseEvent,
        move: (dx: number, dy: number, e: NidiumMouseEvent) => void,
        end?: (dx: number, dy: number, e: NidiumMouseEvent) => void
    ): void;
    onEscape(fn: (e: NidiumKeyEvent) => boolean | void): () => void;
    escape(e?: Partial<NidiumKeyEvent>): boolean;
    focus(el: NidiumUIComponent | null): void;
    blur(): void;
    focused(): NidiumUIComponent | null;
    focusNext(direction?: 1 | -1): void;
    keyboardFocus(): boolean;
    layer(): NidiumElement;
    bounds(el: Canvas): NidiumRect;
    windowRect(el: Canvas): NidiumRect;
    ease: {
        linear(t: number): number;
        out(t: number): number;
        inOut(t: number): number;
        spring(t: number): number;
    };
    Component: typeof NidiumUIComponent;
    define<T extends NidiumUIComponentConstructor>(name: string, cls: T): T;
    create<T extends NidiumUIComponent = NidiumUIComponent>(name: string, props?: Record<string, any>, text?: string): T;

    // Imperative overlays & helpers from framework/ui/*.js
    toast(title: string, options?: { description?: string; variant?: "default" | "success" | "warning" | "destructive" | "info" | string; duration?: number; action?: { label: string; onClick: () => void } }): any;
    dialog(options?: Record<string, any>): any;
    /** The modules of a QR code, without its margin: true is dark */
    qrMatrix(text: string): { size: number; get(x: number, y: number): boolean };
    drawer(options?: Record<string, any>): any;
    sheet(options?: Record<string, any>): any;
    menu(anchor: Canvas, items: any[], options?: Record<string, any>): any;
    contextMenu(el: Canvas, items: any[], options?: Record<string, any>): any;
    popover(anchor: Canvas, content: any, options?: Record<string, any>): any;
    tooltip(el: Canvas, text: string, options?: Record<string, any>): any;
    hoverCard(trigger: Canvas, content: any, options?: Record<string, any>): any;
    command(items: any[], options?: Record<string, any>): any;
    fuzzy(query: string, text: string): number;
    highlight(code: string, lang?: string): any;
    sortable(container: Canvas, options?: Record<string, any>): any;
    formatDate(d: Date): string;
    parseDate(s: string): Date | null;
    normalizeOptions(options: any[]): Array<{ value: any; label: string }>;
    markdown: { parse(text: string): any[]; inline(text: string): any[] };

    // Registered UI component constructors
    Accordion: NidiumUIComponentConstructor;
    AccordionItem: NidiumUIComponentConstructor;
    Alert: NidiumUIComponentConstructor;
    AspectRatio: NidiumUIComponentConstructor;
    Avatar: NidiumUIComponentConstructor;
    Badge: NidiumUIComponentConstructor;
    Breadcrumb: NidiumUIComponentConstructor;
    Button: NidiumUIComponentConstructor;
    Calendar: NidiumUIComponentConstructor;
    Card: NidiumUIComponentConstructor;
    CardContent: NidiumUIComponentConstructor;
    CardFooter: NidiumUIComponentConstructor;
    CardHeader: NidiumUIComponentConstructor;
    Carousel: NidiumUIComponentConstructor;
    Chart: NidiumUIComponentConstructor;
    Chart3d: NidiumUIComponentConstructor;
    Chat: NidiumUIComponentConstructor;
    Checkbox: NidiumUIComponentConstructor;
    CodeBlock: NidiumUIComponentConstructor;
    CodeEditor: NidiumUIComponentConstructor;
    Collapsible: NidiumUIComponentConstructor;
    ColorPicker: NidiumUIComponentConstructor;
    Combobox: NidiumUIComponentConstructor;
    ContextMenu: NidiumUIComponentConstructor;
    DataTable: NidiumUIComponentConstructor;
    DatePicker: NidiumUIComponentConstructor;
    Dialog: NidiumUIComponentConstructor;
    Drawer: NidiumUIComponentConstructor;
    DropdownMenu: NidiumUIComponentConstructor;
    Empty: NidiumUIComponentConstructor;
    Field: NidiumUIComponentConstructor;
    Globe: NidiumUIComponentConstructor;
    Grid: NidiumUIComponentConstructor;
    HoverCard: NidiumUIComponentConstructor;
    Icon: NidiumUIComponentConstructor;
    Input: NidiumUIComponentConstructor;
    InputOtp: NidiumUIComponentConstructor;
    Kanban: NidiumUIComponentConstructor;
    Kbd: NidiumUIComponentConstructor;
    Qrcode: NidiumUIComponentConstructor;
    List: NidiumUIComponentConstructor;
    ListItem: NidiumUIComponentConstructor;
    Markdown: NidiumUIComponentConstructor;
    Menubar: NidiumUIComponentConstructor;
    Navbar: NidiumUIComponentConstructor;
    NodeEditor: NidiumUIComponentConstructor;
    NumberInput: NidiumUIComponentConstructor;
    Pagination: NidiumUIComponentConstructor;
    Popover: NidiumUIComponentConstructor;
    Progress: NidiumUIComponentConstructor;
    Radio: NidiumUIComponentConstructor;
    RadioGroup: NidiumUIComponentConstructor;
    Rating: NidiumUIComponentConstructor;
    Resizable: NidiumUIComponentConstructor;
    RichText: NidiumUIComponentConstructor;
    ScrollArea: NidiumUIComponentConstructor;
    Select: NidiumUIComponentConstructor;
    Separator: NidiumUIComponentConstructor;
    Sheet: NidiumUIComponentConstructor;
    Sidebar: NidiumUIComponentConstructor;
    Skeleton: NidiumUIComponentConstructor;
    Slider: NidiumUIComponentConstructor;
    Sortable: NidiumUIComponentConstructor;
    Spinner: NidiumUIComponentConstructor;
    Stack: NidiumUIComponentConstructor;
    Stat: NidiumUIComponentConstructor;
    Stepper: NidiumUIComponentConstructor;
    Switch: NidiumUIComponentConstructor;
    Tab: NidiumUIComponentConstructor;
    Table: NidiumUIComponentConstructor;
    TabPanel: NidiumUIComponentConstructor;
    Tabs: NidiumUIComponentConstructor;
    Text: NidiumUIComponentConstructor;
    Textarea: NidiumUIComponentConstructor;
    Timeline: NidiumUIComponentConstructor;
    Toggle: NidiumUIComponentConstructor;
    ToggleGroup: NidiumUIComponentConstructor;
    Tooltip: NidiumUIComponentConstructor;
    Tree: NidiumUIComponentConstructor;
    VirtualList: NidiumUIComponentConstructor;
    [key: string]: any;
}

declare const UI: NidiumUI;

// ============================================================================
// DSP Library Types (shared by global AudioThreadScope and "DSP" module)
// ============================================================================

type NidiumOscShape = "sine" | "saw" | "square" | "pulse" | "triangle";
type NidiumSVFType =
    | "lowpass"
    | "highpass"
    | "bandpass"
    | "notch"
    | "peak"
    | "allpass"
    | "bell"
    | "lowshelf"
    | "highshelf";

interface NidiumDSPOscillator {
    shape: NidiumOscShape;
    freq: number;
    pw: number;
    phase: number;
    amp: number;
    reset(phase?: number): void;
    next(): number;
    process(out: Float32Array | number[], n?: number, add?: boolean): void;
}

interface NidiumDSPAdsr {
    value: number;
    stage: "idle" | "attack" | "decay" | "sustain" | "release";
    velocity: number;
    readonly active: boolean;
    set(attack: number, decay: number, sustain: number, release: number): void;
    gate(on: boolean, velocity?: number): void;
    reset(): void;
    next(): number;
    apply(buf: Float32Array | number[], n?: number): void;
}

interface NidiumDSPSvf {
    type: NidiumSVFType;
    freq: number;
    q: number;
    gain: number;
    set(freq: number, q?: number, gain?: number): void;
    next(v0: number): number;
    process(buf: Float32Array | number[], n?: number): void;
    reset(): void;
}

interface NidiumDSPOnePole {
    z: number;
    a: number;
    hp: boolean;
    set(freq: number): void;
    next(x: number): number;
    process(buf: Float32Array | number[], n?: number): void;
}

interface NidiumDSPDelay {
    readonly buffer: Float32Array;
    pos: number;
    readonly size: number;
    write(x: number): void;
    read(delay: number): number;
    readMs(ms: number): number;
    process(x: number, delay: number): number;
    clear(): void;
}

interface NidiumDSPAllpass {
    g: number;
    pos: number;
    next(x: number): number;
    process(buf: Float32Array | number[], n?: number): void;
    clear(): void;
}

interface NidiumDSPAllpass1 {
    a: number;
    z: number;
    setFreq(freq: number): void;
    next(x: number): number;
}

interface NidiumDSPFft {
    readonly size: number;
    forward(re: Float32Array | Float64Array | number[], im: Float32Array | Float64Array | number[]): void;
    inverse(re: Float32Array | Float64Array | number[], im: Float32Array | Float64Array | number[]): void;
    real(input: Float32Array | Float64Array | number[], re: Float32Array | Float64Array | number[], im: Float32Array | Float64Array | number[]): void;
    magnitudes(re: Float32Array | Float64Array | number[], im: Float32Array | Float64Array | number[], out: Float32Array | Float64Array | number[], windowSum?: number): void;
    window(name?: "hann" | "blackman-harris"): Float32Array;
}

interface NidiumDSPMidiMessage {
    type: "noteon" | "noteoff" | "cc" | "pitchbend" | "aftertouch" | "pressure" | "program" | "other";
    channel: number;
    note?: number;
    velocity?: number;
    controller?: number;
    value?: number;
    bend?: number;
}

interface NidiumDSPVoiceBase {
    note: number;
    velocity: number;
    gate: boolean;
    age: number;
    stolen: boolean;
    index: number;
    active?(): boolean;
}

interface NidiumDSPVoicePool<T extends Record<string, any> = Record<string, any>> {
    list: Array<T & NidiumDSPVoiceBase>;
    noteOn(note: number, velocity?: number): T & NidiumDSPVoiceBase;
    noteOff(note: number): (T & NidiumDSPVoiceBase) | null;
    allOff(): void;
    active(): Array<T & NidiumDSPVoiceBase>;
    forEach(fn: (voice: T & NidiumDSPVoiceBase, index: number) => void): void;
}

interface NidiumDSPLib {
    readonly sampleRate: number;
    readonly svfTypes: NidiumSVFType[];
    mtof(note: number): number;
    ftom(freq: number): number;
    dbToGain(db: number): number;
    gainToDb(g: number): number;
    clamp(x: number, lo: number, hi: number): number;
    polyBlep(t: number, dt: number): number;
    noise(seed?: number): { next(): number; process(out: Float32Array | number[], n?: number): void };
    smoother(ms?: number, initial?: number): {
        value: number;
        target: number;
        set(v: number): void;
        jump(v: number): void;
        next(): number;
    };
    midi(data: ArrayLike<number>): NidiumDSPMidiMessage;
    osc(shape?: NidiumOscShape, freq?: number): NidiumDSPOscillator;
    adsr(attack?: number, decay?: number, sustain?: number, release?: number): NidiumDSPAdsr;
    svf(type?: NidiumSVFType, freq?: number, q?: number, gain?: number): NidiumDSPSvf;
    onePole(freq?: number, highpass?: boolean): NidiumDSPOnePole;
    delay(maxSeconds?: number): NidiumDSPDelay;
    allpass(delay: number, g?: number): NidiumDSPAllpass;
    allpass1(coef?: number): NidiumDSPAllpass1;
    fft(n: number): NidiumDSPFft;
    voices<T extends Record<string, any> = Record<string, any>>(count: number, make?: (index: number) => T): NidiumDSPVoicePool<T>;
}

// ============================================================================
// require() Overloads for Built-in Modules
// ============================================================================

declare function require(id: "Reactive"): typeof import("Reactive");
declare function require(id: "Store"): typeof import("Store");
declare function require(id: "Router"): typeof import("Router");
declare function require(id: "Template"): typeof import("Template");
declare function require(id: "Tailwind"): typeof import("Tailwind");
declare function require(id: "Sound"): typeof import("Sound");
declare function require(id: "AssetNotice"): typeof import("AssetNotice").default;
declare function require(id: "DSP"): typeof import("DSP");
declare function require(id: "Elements"): typeof import("Elements");
declare function require(id: "DB"): NidiumDBConstructor;
declare function require(id: "File"): typeof File;
declare function require(id: "FS" | "fs"): NidiumFS;
declare function require(id: "HTTP"): typeof HTTP;
declare function require(id: "HTTPServer"): typeof HTTPServer;
declare function require(id: "WebSocket"): typeof WebSocket;
declare function require(id: "WebSocketServer"): typeof WebSocketServer;
declare function require(id: "Socket"): typeof Socket;
declare function require(id: "Thread"): typeof Thread;
declare function require(id: "OS"): NidiumOS;
declare function require(id: "VM"): NidiumVM;
declare function require(id: string): any;

// ============================================================================
// Built-in Module Declarations
// ============================================================================

declare module "Reactive" {
    export type Ref<T = any> = NidiumRef<T>;
    export type ComputedRef<T = any> = NidiumComputedRef<T>;
    export type WritableComputedRef<T = any> = NidiumWritableComputedRef<T>;
    export type MaybeRef<T> = NidiumMaybeRef<T>;
    export type MaybeRefOrGetter<T> = NidiumMaybeRefOrGetter<T>;
    export type WatchStopHandle = NidiumWatchStopHandle;
    export type OnCleanup = NidiumOnCleanup;
    export type WatchOptions = NidiumWatchOptions;
    export type EffectScope = NidiumEffectScope;
    export type ToRefs<T extends Record<string, any>> = NidiumToRefs<T>;

    export const IS_SIGNAL: unique symbol;

    export function ref<T>(value: T): T extends Ref<infer V> ? Ref<V> : Ref<T>;
    export function ref<T = any>(): Ref<T | undefined>;
    export const shallowRef: typeof ref;
    export const signal: typeof ref;

    export function computed<T>(getter: (previous?: T) => T): ComputedRef<T>;
    export function computed<T>(options: { get: (previous?: T) => T; set: (value: T) => void }): WritableComputedRef<T>;

    export function isRef<T>(value: Ref<T> | unknown): value is Ref<T>;
    export function unref<T>(value: MaybeRef<T>): T;
    export function toValue<T>(source: MaybeRefOrGetter<T>): T;

    export function reactive<T extends object>(target: T): T;
    export function isReactive(value: unknown): boolean;
    export function toRaw<T>(value: T): T;
    export function toRefs<T extends Record<string, any>>(object: T): ToRefs<T>;

    export function watch<T>(
        source: Ref<T> | ComputedRef<T> | (() => T),
        callback: (value: T, oldValue: T | undefined, onCleanup: OnCleanup) => void,
        options?: WatchOptions
    ): WatchStopHandle;
    export function watch<T extends object>(
        source: T,
        callback: (value: T, oldValue: T | undefined, onCleanup: OnCleanup) => void,
        options?: WatchOptions
    ): WatchStopHandle;
    export function watch<T extends readonly unknown[]>(
        sources: T,
        callback: (values: any[], oldValues: any[] | undefined, onCleanup: OnCleanup) => void,
        options?: WatchOptions
    ): WatchStopHandle;

    export function watchEffect(fn: (onCleanup: OnCleanup) => void | (() => void)): WatchStopHandle;
    export const effect: typeof watchEffect;

    export function untrack<T>(fn: () => T): T;
    export function batch<T>(fn: () => T): T;
    export function nextTick(): Promise<void>;
    export function nextTick<T>(fn: () => T): Promise<T>;
    export function effectScope(): EffectScope;
    /** `fn` is called when the scope that runs now is stopped. */
    export function onScopeDispose(fn: () => void): () => void;
}

declare module "Store" {
    export interface StorePersistOptions {
        key?: string;
        paths?: string[];
    }

    export interface StoreChange {
        key: string;
        old: any;
        value: any;
    }

    export interface StoreMutation {
        storeId: string;
        type: "direct" | "patch object" | "patch function" | "reset";
        payload?: any;
        action?: string;
        changes: StoreChange[];
    }

    export interface StoreSubscribeOptions {
        detached?: boolean;
        immediate?: boolean;
    }

    export interface StoreActionContext<S = any> {
        name: string;
        store: S;
        args: any[];
        after(callback: (result: any) => void): void;
        onError(callback: (error: any) => void): void;
    }

    export interface StoreBase<State extends Record<string, any> = Record<string, any>> {
        readonly $id: string;
        $state: State;
        $patch(partialState: Partial<State>): void;
        $patch(mutator: (state: State) => void): void;
        $reset(): void;
        $subscribe(
            callback: (mutation: StoreMutation, state: State) => void,
            options?: StoreSubscribeOptions
        ): () => void;
        $onAction(
            callback: (context: StoreActionContext<this>) => void,
            detached?: boolean
        ): () => void;
        $dispose(): void;
    }

    export type StoreGettersResult<G> = {
        readonly [K in keyof G]: G[K] extends (...args: any[]) => infer R ? R : never;
    };

    export type StoreGettersTree<State> = Record<string, (state: State, store?: any) => any>;

    export interface StoreOptions<
        State extends Record<string, any> = Record<string, any>,
        Getters extends StoreGettersTree<State> = {},
        Actions = {}
    > {
        id?: string;
        state?: () => State;
        getters?: Getters & StoreGettersTree<State> & ThisType<State & StoreGettersResult<Getters> & StoreBase<State>>;
        actions?: Actions & ThisType<State & StoreGettersResult<Getters> & Actions & StoreBase<State>>;
        persist?: boolean | string | StorePersistOptions;
    }

    export type UnwrapStoreSetup<T> = {
        [K in keyof T]: T[K] extends NidiumComputedRef<infer V>
            ? V
            : T[K] extends NidiumRef<infer V>
              ? V
              : T[K];
    };

    export type StoreDefinition<TStore> = {
        (): TStore;
        readonly $id: string;
    };

    export function defineStore<
        State extends Record<string, any> = Record<string, any>,
        Getters extends Record<string, (state: State, store?: any) => any> = {},
        Actions = {}
    >(
        id: string,
        options: StoreOptions<State, Getters, Actions>
    ): StoreDefinition<State & StoreGettersResult<Getters> & Actions & StoreBase<State>>;

    export function defineStore<TSetup extends Record<string, any>>(
        id: string,
        setup: () => TSetup
    ): StoreDefinition<UnwrapStoreSetup<TSetup> & StoreBase<Record<string, any>>>;

    export function defineStore<
        State extends Record<string, any> = Record<string, any>,
        Getters extends Record<string, (state: State, store?: any) => any> = {},
        Actions = {}
    >(
        options: StoreOptions<State, Getters, Actions> & { id: string }
    ): StoreDefinition<State & StoreGettersResult<Getters> & Actions & StoreBase<State>>;

    /** Creates a reactive store directly (alias / convenience wrapper around defineStore). */
    export function createStore<
        State extends Record<string, any> = Record<string, any>,
        Getters extends Record<string, (state: State, store?: any) => any> = {},
        Actions = {}
    >(
        id: string,
        options: StoreOptions<State, Getters, Actions>
    ): State & StoreGettersResult<Getters> & Actions & StoreBase<State>;
    export function createStore<TSetup extends Record<string, any>>(
        id: string,
        setup: () => TSetup
    ): UnwrapStoreSetup<TSetup> & StoreBase<Record<string, any>>;
    export function createStore<TState extends Record<string, any>>(
        initialState: TState
    ): TState & StoreBase<TState>;

    export function storeToRefs<T extends Record<string, any>>(store: T): {
        [K in keyof T]: T[K] extends (...args: any[]) => any ? never : NidiumWritableComputedRef<T[K]>;
    };

    // Tables: rows by the thousand, kept by columns in native memory (src/Embed/lib/Table.js)
    export type TableType = NumberConstructor | StringConstructor | BooleanConstructor
        | "number" | "double" | "float" | "int" | "boolean" | "bool" | "string" | "text";
    export type TableTypes = Record<string, TableType>;
    export type TableValue<T> = T extends StringConstructor | "string" | "text" ? string
        : T extends BooleanConstructor | "boolean" | "bool" ? boolean : number;
    export type TableRow<T extends TableTypes> = { -readonly [K in keyof T]: TableValue<T[K]> } & {
        /** Its place in the table, -1 once it was removed */
        readonly $index: number;
        remove(): void;
    };
    export type TableInput<T extends TableTypes> =
        | { [K in keyof T]?: TableValue<T[K]> | null }[]
        | { [K in keyof T]?: ArrayLike<TableValue<T[K]>> };
    type TableNumbers<T extends TableTypes> = { [K in keyof T]: TableValue<T[K]> extends string ? never : K }[keyof T] & string;

    export interface TableTests<V> {
        is?: V | null;
        not?: V | null;
        min?: V | null;
        max?: V | null;
        above?: V | null;
        below?: V | null;
        /** Texts only, whatever the case. An empty one asks nothing */
        contains?: string | null;
        startsWith?: string | null;
    }

    export interface TableQuery<T extends TableTypes> {
        where?: { [K in keyof T]?: TableValue<T[K]> | TableTests<TableValue<T[K]>> | null };
        /** "price", or "-price" from the greatest */
        sort?: (keyof T & string) | `-${keyof T & string}` | "" | null;
    }

    export interface TableRows<T extends TableTypes> extends Iterable<TableRow<T>> {
        readonly length: number;
        /** The $index of each row */
        readonly rows: Uint32Array;
        at(index: number): TableRow<T> | undefined;
        slice(from?: number, to?: number): TableRow<T>[];
        map<R>(fn: (row: TableRow<T>, index: number) => R): R[];
        sum(column: TableNumbers<T>): number;
        min(column: TableNumbers<T>): number;
        max(column: TableNumbers<T>): number;
        average(column: TableNumbers<T>): number;
    }

    export interface Table<T extends TableTypes> extends TableRows<T> {
        add(row: { [K in keyof T]?: TableValue<T[K]> | null }): TableRow<T>;
        add(rows: TableInput<T>): this;
        load(rows: TableInput<T>): this;
        remove(rows: TableRow<T> | TableRow<T>[] | TableRows<T>): void;
        clear(): void;
        /** The numbers of a column. Say changed(column) after writing in it */
        column(name: TableNumbers<T>): Float64Array | Float32Array | Int32Array | Uint8Array;
        changed(name: TableNumbers<T>): void;
        view(query?: TableQuery<T> | (() => TableQuery<T>)): TableRows<T>;
    }

    export function table<const T extends TableTypes>(types: T, rows?: TableInput<T>): Table<T>;

    export function useDB(db: DB): void;
    export function all(): Map<string, StoreBase<any>>;
    export function get<T = any>(id: string): T | undefined;
    export function snapshot(): Record<string, Record<string, any>>;
    export function onEvent(
        listener: (event: ({ kind: "mutation" } & StoreMutation | { kind: "action"; storeId: string; name: string; args: any[] }) & { time: number }) => void
    ): () => void;
    export function reset(): void;
}

declare module "Router" {
    export interface RouteRecord {
        path: string;
        name?: string;
        component?: any;
        title?: string;
        meta?: Record<string, any>;
        beforeEnter?: NavigationGuard;
        redirect?: string | ((to: RouteLocation) => string);
        children?: RouteRecord[];
    }

    export interface RouteLocation {
        path: string;
        fullPath: string;
        name: string | null;
        params: Record<string, string>;
        query: Record<string, string>;
        hash: string;
        meta: Record<string, any>;
        component: any;
        title: string | null;
        route: RouteRecord | null;
    }

    export interface RouteTargetObject {
        path?: string;
        name?: string;
        params?: Record<string, string | number>;
        query?: Record<string, string | number | boolean | null | undefined>;
        hash?: string;
    }

    export type RouteTarget = string | RouteTargetObject;

    export type NavigationGuardResult = void | boolean | RouteTarget;
    export type NavigationGuard = (to: RouteLocation, from: RouteLocation) => NavigationGuardResult;

    export interface RouterOptions {
        routes?: RouteRecord[];
        initial?: string;
    }

    export interface RoutePatternMatch {
        path: string;
        pattern: string;
        params: Record<string, string>;
    }

    export interface RouterInstance {
        readonly routes: RouteRecord[];
        readonly current: NidiumRef<RouteLocation>;
        readonly path: NidiumComputedRef<string>;
        readonly fullPath: NidiumComputedRef<string>;
        readonly params: NidiumComputedRef<Record<string, string>>;
        readonly query: NidiumComputedRef<Record<string, string>>;
        readonly name: NidiumComputedRef<string | null>;
        readonly meta: NidiumComputedRef<Record<string, any>>;
        readonly history: string[];
        readonly historyIndex: NidiumRef<number>;
        readonly canGoBack: NidiumComputedRef<boolean>;
        readonly canGoForward: NidiumComputedRef<boolean>;
        push(target: RouteTarget): boolean;
        replace(target: RouteTarget): boolean;
        back(): boolean;
        forward(): boolean;
        go(delta: number): boolean;
        beforeEach(guard: NavigationGuard): () => void;
        afterEach(hook: (to: RouteLocation, from: RouteLocation) => void): () => void;
        resolve(target: RouteTarget): RouteLocation;
        isActive(pathOrName: string): boolean;
        onChange(fn: (route: RouteLocation) => void): NidiumWatchStopHandle;
    }

    export function createRouter(options?: RouterOptions): RouterInstance;
    export function useRouter(): RouterInstance | null;
    export function matchRoute(pattern: string, path: string): RoutePatternMatch | null;
    export function matchRoute(routes: RouteRecord[], path: string): RouteLocation | null;
}

declare module "Template" {
    export interface ComponentDefinition {
        name: string;
        file: string | null;
        source: { template: string; setup: string; nss: string };
        styles: Record<string, NidiumElementStyle> | null;
        template: NMLASTNode[];
        props: Record<string, NidiumPropOption>;
        instances: Set<any>;
        imports: Set<any>;
    }

    export type ComponentClass = new (attributes?: Record<string, any>) => NidiumElement;

    export class Scope {
        vars: Record<string, any>;
        parent: Scope | null;
        readonly proxy: Record<string, any>;
        readonly raw: Record<string, any>;
        constructor(vars: Record<string, any>, parent?: Scope | null);
        find(key: string): Record<string, any> | null;
        child(vars: Record<string, any>): Scope;
    }

    export const stats: { moves: number; inserts: number };

    export function defineComponent(
        node: NMLASTNode | Record<string, any>,
        vars?: Record<string, any> | null,
        file?: string | null
    ): ComponentClass | null;
    export function definitionOf(name: string): ComponentDefinition | null;
    export function redefine(node: NMLASTNode): { name: string; kind: "style" | "remount" | "none"; instances: number } | null;
    export function restyleTree(root: Canvas): void;
    export function componentsOf(file: string): ComponentDefinition[];
    export function nextRender(): Promise<void>;
    export function nextRender<T>(fn: () => T): Promise<T>;
    export function evaluate(code: string, vars?: Record<string, any>): any;
    export function topLevelNames(code: string): string[];
    export function dispose(el: Canvas): void;
    export function handles(elements: NMLASTNode[]): boolean;
    export function walk(elements: NMLASTNode[], parent?: Canvas | null, shadowRoot?: any): NidiumNode[];
    export function withScope<T>(vars: Record<string, any>, fn: () => T): T;
}

declare module "Tailwind" {
    export const PALETTE: Record<string, Record<number, string>>;
    export function resolve(token: string): NidiumElementStyle | null;
    export function resolveClasses(classStr: string, el?: NidiumElement): NidiumElementStyle[];
}

declare module "Sound" {
    export interface SoundStartOptions {
        volume?: number;
        voices?: number;
        seed?: number;
        meter?: number;
        muteKey?: string | number;
        bufferSize?: number;
        sampleRate?: number;
    }

    export interface SoundParams {
        intensity?: number;
        material?: string;
        size?: number;
        note?: number;
        dur?: number;
        vel?: number;
        ov?: Record<string, any>;
        gain?: number;
        pan?: number;
        x?: number;
        y?: number;
        z?: number;
        rev?: number;
        bus?: "sfx" | "ui" | "music" | "amb" | string;
        level?: number;
        fade?: number;
        [key: string]: any;
    }

    export interface SoundLoopHandle {
        readonly id: string;
        readonly name: string;
        readonly playing: boolean;
        set(params: SoundParams): this;
        stop(fade?: number): void;
    }

    export interface SoundListenerParams {
        x?: number;
        y?: number;
        z?: number;
        fx?: number;
        fy?: number;
        fz?: number;
        ux?: number;
        uy?: number;
        uz?: number;
        unit?: number;
        ref?: number;
        rolloff?: number;
        doppler?: number;
    }

    export interface SoundMeterReport {
        peak: number;
        rms: number;
        bands: number[];
        voices: number;
        loops: number;
        blockMs: number;
        blockMaxMs: number;
        [key: string]: any;
    }

    export interface SoundCue {
        t: number;
        c: Record<string, any>;
    }

    export let available: boolean;
    export let ready: boolean;
    export let names: {
        hits: string[];
        loops: string[];
        ambiences: string[];
        scores: string[];
        patches: string[];
        materials: string[];
    };
    export let meter: SoundMeterReport | null;
    export let error: string | null;
    export let sampleRate: number;
    export let bufferSize: number;
    /**
     * The native engine plays (the default), set before start(). False: the one in JavaScript, which gives the
     * same samples and is the reference.
     */
    export let native: boolean;
    /** The engine in JavaScript runs at half of the rate of the output, set before start(): by default on iOS. */
    export let half: boolean;
    export let latency: number;
    export const muted: boolean;
    export let onready: (() => void) | undefined;

    export function start(options?: SoundStartOptions): boolean;
    export function suspend(): void;
    export function resume(): void;
    export function hit(name: string, params?: SoundParams): void;
    export function ui(name: string, params?: SoundParams): void;
    export function loop(name: string, params?: SoundParams): SoundLoopHandle;
    export function note(patch: string, note: number, params?: SoundParams): void;
    export function ambience(name: string | null, params?: SoundParams): void;
    export function score(name: string | null, level?: number, params?: SoundParams): void;
    export function listener(params: SoundListenerParams): void;
    export function patch(name: string, def: Record<string, any>): void;
    export function volume(v: number): void;
    export function bus(name: string, gain: number): void;
    export function mute(on?: boolean): void;
    export function muteKey(key: string | number): void;
    export function fx(name: "reverb" | "delay" | "chorus" | "master" | string, params: Record<string, any>): void;
    export function stopAll(fade?: number): void;
    export function seed(n: number): void;
    export function onmeter(fn: (report: SoundMeterReport) => void): () => void;
    export function timeline(cues: SoundCue[]): void;
    export function sync(t: number, playing?: boolean, tolerance?: number): void;

    export const cue: {
        hit(t: number, name: string, p?: SoundParams): SoundCue;
        note(t: number, patch: string, note: number, p?: SoundParams): SoundCue;
        score(t: number, name: string | null, level?: number): SoundCue;
        ambience(t: number, name: string | null, p?: SoundParams): SoundCue;
        loop(t: number, id: string, name: string, p?: SoundParams): SoundCue;
        set(t: number, id: string, p: SoundParams): SoundCue;
        stop(t: number, id: string, fade?: number): SoundCue;
    };
}

/** Tells who runs an application that the files its install.bat and install.sh fetch or make aren't there */
declare module "AssetNotice" {
    interface AssetNoticeOptions {
        /** The name of the application */
        name?: string;
        /** A path, or several places where the same file can be (one is enough) */
        files?: readonly (string | readonly string[])[];
        /** A panel over the whole window: nothing can be shown without them */
        required?: boolean;
        /** Where the install scripts are: the directory of the application by default */
        folder?: string;
        /** What is shown instead, or what is missing */
        detail?: string;
        /** The seconds a card stays, 20 by default: 0 keeps it */
        timeout?: number;
        /** What show() says is missing */
        missing?: readonly string[];
    }
    interface AssetNotice {
        /** True when every file is there; shows the notice otherwise */
        check(options: AssetNoticeOptions): boolean;
        missing(files: AssetNoticeOptions["files"]): string[];
        show(options: AssetNoticeOptions): void;
        /** The line to run on this platform */
        command(options?: AssetNoticeOptions): string;
        close(): void;
        readonly shown: boolean;
    }
    const AssetNotice: AssetNotice;
    export default AssetNotice;
}

declare module "DSP" {
    export type DSPLib = NidiumDSPLib;
    export type OscShape = NidiumOscShape;
    export type SVFType = NidiumSVFType;
    export type Oscillator = NidiumDSPOscillator;
    export type ADSREnvelope = NidiumDSPAdsr;
    export type SVFilter = NidiumDSPSvf;
    export type OnePoleFilter = NidiumDSPOnePole;
    export type DelayLine = NidiumDSPDelay;
    export type AllpassFilter = NidiumDSPAllpass;
    export type Allpass1Filter = NidiumDSPAllpass1;
    export type FFT = NidiumDSPFft;
    export type MIDIMessage = NidiumDSPMidiMessage;
    export type VoicePool<T extends Record<string, any> = Record<string, any>> = NidiumDSPVoicePool<T>;

    export const source: string;
    export function create(sampleRate?: number): NidiumDSPLib;
    export function inject(node: AudioNode, init?: (this: AudioNode, scope: AudioThreadScope) => void): AudioNode;
}

interface NidiumElementsModule {
    readonly NodeType: {
        ELEMENT_NODE: 1;
        TEXT_NODE: 3;
        PROCESSING_INSTRUCTION_NODE: 7;
        COMMENT_NODE: 8;
        DOCUMENT_NODE: 9;
        DOCUMENT_TYPE_NODE: 10;
        DOCUMENT_FRAGMENT_NODE: 11;
    };
    readonly Node: typeof NidiumNode;
    readonly Element: typeof NidiumElement;
    currentShadow: any;
    nativePaint: boolean;
    Create<T extends NidiumElement = NidiumElement>(
        tag: string,
        attributes?: Record<string, any> | string,
        shadowRoot?: any
    ): T;
    Exists(tag: string): boolean;
    Loader(attributes: { src?: string }): string | undefined;
    [tag: string]: any;
}

declare module "DB" {
    const DB: NidiumDBConstructor;
    export default DB;
}

declare module "BackButton" {
    /** A round button that goes back to the application that ran this one; null when there is none. */
    export function show(options?: {
        left?: number;
        top?: number;
        color?: string;
        background?: string;
        onBack?: () => boolean | void;
    }): { readonly canvas: Canvas | null; visible: boolean; remove(): void } | null;
}

declare module "Elements" {
    const Elements: NidiumElementsModule;
    export = Elements;
}

declare module "Navigator" {
    export default class Navigator extends NidiumElement {
        routes: Record<string, new (params?: any) => NidiumElement>;
        history: NidiumElement[];
        currentScene: NidiumElement | null;
        parentWidth: number;
        set(routes: Record<string, new (params?: any) => NidiumElement>): void;
        popHistory(url: string): NidiumElement | null;
        getCurrentScene(): NidiumElement | undefined;
        preload(url: string, params?: any): NidiumElement;
        load(url: string, params?: any): void;
        go(url: string, params?: any): void;
        push(nextScene: NidiumElement, duration?: number): void;
        back(callback?: () => void): boolean;
        reset(): void;
    }
}

// ============================================================================
// Animation
// ============================================================================

/** From 0 to 1, how far a value is at a time from 0 to 1 */
type NidiumEase = (time: number) => number;

type NidiumEaseName = "linear" | "in" | "out" | "inOut" |
    `${"in" | "out" | "inOut"}${"Quad" | "Cubic" | "Quart" | "Quint" | "Sine" | "Expo" | "Circ" | "Elastic" | "Back" | "Bounce"}`;

interface NidiumAnimateOptions {
    /** Milliseconds, of one way. 250 by default, or the time a spring takes to stop */
    duration?: number;
    /** Animate.ease.inOut by default */
    ease?: NidiumEase;
    /** Milliseconds before it starts */
    delay?: number;
    /** How many times it's played, or true for one that never ends */
    loop?: number | boolean;
    /** Each time, it goes there and comes back */
    reverse?: boolean;
    /** 2 is two times faster. 1 by default */
    speed?: number;
}

interface NidiumAnimation {
    /** True once it's at its end, false when it was stopped, or when others took all it had */
    readonly finished: Promise<boolean>;
    readonly playing: boolean;
    /** Milliseconds, of one way */
    readonly duration: number;
    pause(): void;
    resume(): void;
    /** What it animates stays where it is */
    stop(): void;
    /** What it animates goes to its end */
    finish(): void;
}

interface NidiumAnimate {
    /** Animates what |block| sets : the canvases, the elements, their styles, and the |objects| it's given */
    <T extends any[]>(block: (...objects: T) => void, ...objects: T): NidiumAnimation;
    <T extends any[]>(options: number | NidiumAnimateOptions, block: (...objects: T) => void, ...objects: T): NidiumAnimation;
    <T extends any[]>(options: number | NidiumAnimateOptions, ease: NidiumEase, block: (...objects: T) => void,
        ...objects: T): NidiumAnimation;
    /** Gives |change| a value that goes from one number to another, at each frame */
    value(from: number, to: number, options: number | NidiumAnimateOptions, change: (value: number) => void): NidiumAnimation;
    readonly ease: Readonly<Record<NidiumEaseName, NidiumEase>>;
    /** cubic-bezier() of CSS */
    bezier(x1: number, y1: number, x2: number, y2: number): NidiumEase;
    steps(count: number, atStart?: boolean): NidiumEase;
    spring(options?: { stiffness?: number; damping?: number }): NidiumEase;
}

declare const Animate: NidiumAnimate;

// ============================================================================
// Ambient Component & Asset Module Declarations (.nts, .nc, .nml, .nss)
// ============================================================================

declare module "*.nts" {
    const component: new (attributes?: Record<string, any>) => NidiumElement;
    export default component;
}

declare module "*.nc" {
    const component: new (attributes?: Record<string, any>) => NidiumElement;
    export default component;
}

declare module "*.nml" {
    const nml: any;
    export default nml;
}

declare module "*.nss" {
    const styles: Record<string, NidiumElementStyle>;
    export default styles;
}
