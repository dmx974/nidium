/*
    The small pictures of the interface: gallery covers, looks previewed on the picture, history steps. Kept
    as off screen canvases by name; the elements that show them are told by the store's counter.
*/
import type { Pipelines } from "../gpu/pipelines.ts";
import { Rig } from "../gpu/rig.ts";
import { readView, toCanvas } from "../gpu/textures.ts";
import type { Source } from "../gpu/textures.ts";
import { layoutOf } from "../model/geometry.ts";
import type { Settings } from "../model/settings.ts";

export const THUMB = 160;

export const thumbnails = new Map<string, Canvas>();

export class Developer {
    private rig: Rig | null = null;

    constructor(private readonly pipelines: Pipelines) {}

    /* The middle square of the edit, developed small. `look` previews one of the looks at full strength */
    async square(source: Source, settings: Settings, look?: number): Promise<Canvas> {
        const layout = layoutOf(settings.crop, source.width, source.height);
        const side = Math.min(layout.width, layout.height);
        const [x, y, w, h] = settings.crop.rect;
        const crop = { ...settings.crop, rect: [x + w * (1 - side / layout.width) / 2, y + h * (1 - side / layout.height) / 2, w * side / layout.width, h * side / layout.height] as [number, number, number, number] };
        const s: Settings = { ...settings, crop, blur: 0, lookStrength: look === undefined ? settings.lookStrength : 100 };
        const rig = this.rig ||= new Rig(this.pipelines, THUMB, THUMB);
        const gpu = this.pipelines.gpu;
        const encoder = gpu.createCommandEncoder();
        rig.render(encoder, s, source, layoutOf(crop, source.width, source.height), { noFrame: true, look });
        gpu.queue.submit([encoder.finish()]);
        return toCanvas(await readView(this.pipelines, rig.resultView, THUMB, THUMB));
    }
}
