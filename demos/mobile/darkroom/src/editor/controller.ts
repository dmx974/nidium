/*
    What links the interface to the GPU: it watches the store and drives the renderer, the library and the
    thumbnails. Components only read the store and call these functions.
*/
import { sharedDevice } from "../gpu/device.ts";
import { Pipelines } from "../gpu/pipelines.ts";
import { LOOKS } from "../model/catalog.ts";
import { copy } from "../model/settings.ts";
import { useStore } from "../store.ts";
import type { PhotoInfo } from "../store.ts";
import { exportPng } from "./export.ts";
import type { Exported } from "./export.ts";
import { Library } from "./library.ts";
import { loadPresets, savePresets } from "./presets.ts";
import { Session } from "./session.ts";
import { Developer, thumbnails } from "./thumbnails.ts";

const { watch } = require("Reactive");
const store = useStore();

export interface Engine {
    readonly session: Session;
    readonly library: Library;
    readonly developer: Developer;
    readonly maxSize: number;
    readonly errors: string[];
}

let starting: Promise<Engine> | null = null;

export function engine(): Promise<Engine> {
    return starting ||= sharedDevice().then((device) => {
        const pipelines = new Pipelines(device);
        return {
            session: new Session(device, pipelines), library: new Library(pipelines, device.maxSize),
            developer: new Developer(pipelines), maxSize: device.maxSize, errors: device.errors
        };
    });
}

/* Jobs on the GPU that take a while run one after the other: covers, looks, history steps */
let queue: Promise<unknown> = Promise.resolve();
function later(job: () => Promise<unknown>): Promise<unknown> {
    return queue = queue.then(job).catch((e: Error) => console.log("Darkroom: " + e.message + "\n" + e.stack));
}

function publish(name: string, canvas: Canvas): void {
    thumbnails.set(name, canvas);
    store.thumbs++;
}

export async function start(): Promise<void> {
    const e = await engine();
    store.presets = loadPresets();
    store.photos = e.library.samples;
    for (const photo of store.photos) addCover(e, photo);

    watch(() => store.revision, () => {
        e.session.change(copy(store.settings));
    });
    watch(() => [store.tool, store.split, store.holding, store.scopes, store.mask, store.showMask, store.settings.masks.length].join(), () => show(e), { immediate: true });
    watch(() => store.presets.map((p) => p.name).join(), () => savePresets(copy(store.presets)));
    watch(() => store.step + ":" + store.steps.length + ":" + store.loading, () => captureStep(e));
    watch(() => store.tool + ":" + store.step + ":" + store.loading, () => previewLooks(e));
}

const addCover = (e: Engine, photo: PhotoInfo) => later(async () => publish("cover:" + photo.id, await e.library.cover(photo)));

function show(e: Engine): void {
    const tool = store.tool;
    e.session.show({
        cropping: tool == "crop", split: store.split, holding: store.holding, clipping: store.scopes == 2,
        histogram: store.scopes > 0 && tool != "crop",
        mask: tool == "masks" && store.showMask && store.settings.masks.length ? store.mask : -1
    });
}

export async function open(photo: PhotoInfo): Promise<void> {
    const e = await engine();
    e.session.close();
    for (const key of thumbnails.keys()) if (!key.startsWith("cover:")) thumbnails.delete(key);
    looksKey = "";
    store.start(photo);
    /* After the covers already asked for, and before anything else */
    await later(async () => {
        const source = await e.library.load(photo, (done) => { store.loading = done; });
        if (store.photo?.id != photo.id || store.screen != "editor") return;
        e.session.open(source);
        store.ready();
    });
}

export function close(): void {
    store.screen = "gallery";
    engine().then((e) => e.session.close());
}

function captureStep(e: Engine): void {
    const step = store.steps[store.step];
    if (!step || store.loading !== null || thumbnails.has("step:" + step.id)) return;
    const settings = copy(store.settings);
    later(async () => {
        if (e.session.source) publish("step:" + step.id, await e.developer.square(e.session.source, settings));
    });
}

let looksKey = "";

/* The looks, previewed with the current picture and settings, one at a time */
function previewLooks(e: Engine): void {
    if (store.tool != "looks" || store.loading !== null || !e.session.source) return;
    const settings = copy(store.settings);
    const key = JSON.stringify({ ...settings, look: 0, lookStrength: 0 }) + e.session.source.id;
    if (key == looksKey) return;
    looksKey = key;
    for (let i = -1; i < LOOKS.length; i++) {
        later(async () => {
            if (key == looksKey && e.session.source) publish("look:" + i, await e.developer.square(e.session.source, settings, i));
        });
    }
}

export async function openFile(): Promise<void> {
    const e = await engine();
    window.openFileDialog(["png", "jpg", "jpeg", "webp", "bmp", "gif"], (files) => {
        if (!files?.length) return;
        e.library.decode(files[0]).then((photo) => {
            store.photos = [...store.photos, photo];
            addCover(e, photo);
            open(photo);
        }).catch((error: Error) => store.say(error.message));
    });
}

export async function exportPhoto(scale: number, folder: string | null = null): Promise<Exported | null> {
    const e = await engine();
    const source = e.session.source;
    if (!source || store.exporting !== null) return null;
    store.exporting = 0;
    store.exported = "";
    try {
        const out = await exportPng(e.session.pipelines, e.maxSize, source, copy(store.settings), scale, folder, (done) => { store.exporting = done; });
        store.exported = out.path + " (" + out.width + " x " + out.height + ")";
        return out;
    } catch (error) {
        store.say("Export failed: " + (error as Error).message);
        return null;
    } finally {
        store.exporting = null;
    }
}

export function exportToFolder(): void {
    window.openDirDialog((list) => {
        if (list?.length) exportPhoto(1, list[0].filename);
    });
}
