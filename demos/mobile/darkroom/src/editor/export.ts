/* Develops the whole picture at full size and writes it as a PNG, in the private storage or a chosen folder. */
import type { Pipelines } from "../gpu/pipelines.ts";
import { Rig } from "../gpu/rig.ts";
import { readView, toCanvas } from "../gpu/textures.ts";
import type { Source } from "../gpu/textures.ts";
import { layoutOf } from "../model/geometry.ts";
import type { Settings } from "../model/settings.ts";

export interface Exported {
    readonly path: string;
    readonly width: number;
    readonly height: number;
    readonly png: ArrayBuffer;
}

export async function develop(pipelines: Pipelines, maxSize: number, source: Source, settings: Settings, scale: number) {
    const layout = layoutOf(settings.crop, source.width, source.height);
    const k = Math.min(scale, maxSize / Math.max(layout.width, layout.height));
    const width = Math.max(1, Math.round(layout.width * k)), height = Math.max(1, Math.round(layout.height * k));
    const rig = new Rig(pipelines, width, height);
    const encoder = pipelines.gpu.createCommandEncoder();
    rig.render(encoder, settings, source, layout);
    pipelines.gpu.queue.submit([encoder.finish()]);
    const pixels = await readView(pipelines, rig.resultView, width, height);
    rig.destroy();
    return pixels;
}

export function encodePng(canvas: Canvas): ArrayBuffer {
    const url: string = canvas.toDataURL();
    const binary = atob(url.slice(url.indexOf(",") + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

export function writeFile(path: string, data: ArrayBuffer | string): void {
    const file = new File(path);
    file.openSync("w");
    file.writeSync(data);
    file.closeSync();
}

/* `folder` is one the user chose; without it the file goes to the private storage, which has no subfolders */
export async function exportPng(pipelines: Pipelines, maxSize: number, source: Source, settings: Settings, scale: number, folder: string | null, progress: (done: number) => void): Promise<Exported> {
    progress(0.1);
    const pixels = await develop(pipelines, maxSize, source, settings, scale);
    progress(0.6);
    const png = encodePng(toCanvas(pixels));
    progress(0.9);
    const name = "darkroom-" + source.id + "-" + Date.now().toString(36) + ".png";
    const path = folder ? folder.replace(/\/$/, "") + "/" + name : "private://" + name;
    writeFile(path, png);
    return { path, width: pixels.width, height: pixels.height, png };
}
