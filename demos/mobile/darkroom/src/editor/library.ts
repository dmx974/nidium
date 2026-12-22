/*
    The pictures: the generated samples and the user's files. A picture becomes a GPU source when it is opened;
    the last two stay. Files are only read: nothing writes to them.
*/
import type { Pipelines } from "../gpu/pipelines.ts";
import { createSource, mipmaps, readPixels, texture, toCanvas } from "../gpu/textures.ts";
import type { Source } from "../gpu/textures.ts";
import { SCENES } from "../photos/index.ts";
import { Sampler } from "../photos/sampler.ts";
import type { PhotoInfo } from "../store.ts";

export const COVER = 360;
const MAX_SIDE = 6000;

export class Library {
    private readonly sampler: Sampler;
    private readonly images = new Map<string, Image>();
    private readonly sources = new Map<string, Source>();
    private files = 0;

    constructor(private readonly pipelines: Pipelines, private readonly maxSize: number) {
        this.sampler = new Sampler(pipelines);
    }

    get samples(): PhotoInfo[] {
        return SCENES.map((s) => ({ id: s.id, title: s.title, generated: true, width: s.w, height: s.h }));
    }

    /* The square cover of a picture, for the gallery */
    async cover(photo: PhotoInfo): Promise<Canvas> {
        const scene = SCENES.find((s) => s.id == photo.id);
        if (!scene) return this.fileCover(this.images.get(photo.id)!);
        const k = COVER / Math.min(scene.w, scene.h);
        const w = Math.round(scene.w * k), h = Math.round(scene.h * k);
        const gpu = this.pipelines.gpu;
        const whole = texture(gpu, w, h, "rgba8unorm");
        await this.sampler.render(scene, w, h, scene.thumb, whole);
        const pixels = await readPixels(gpu, whole);
        whole.destroy();
        const square = new Uint8Array(COVER * COVER * 4);
        const left = (w - COVER) >> 1, top = (h - COVER) >> 1;
        for (let y = 0; y < COVER; y++) {
            const from = ((y + top) * w + left) * 4;
            square.set(pixels.data.subarray(from, from + COVER * 4), y * COVER * 4);
        }
        return toCanvas({ width: COVER, height: COVER, data: square });
    }

    private fileCover(image: Image): Canvas {
        const canvas = new Canvas(8, 8);
        canvas.setSurfaceSize(COVER, COVER);
        const k = COVER / Math.min(image.width, image.height);
        canvas.getContext("2d").drawImage(image, (COVER - image.width * k) / 2, (COVER - image.height * k) / 2, image.width * k, image.height * k);
        return canvas;
    }

    async load(photo: PhotoInfo, progress: (done: number) => void): Promise<Source> {
        const cached = this.sources.get(photo.id);
        if (cached) return cached;
        const source = createSource(this.pipelines.gpu, photo.id, photo.width, photo.height);
        const scene = SCENES.find((s) => s.id == photo.id);
        if (scene) await this.sampler.render(scene, scene.w, scene.h, scene.samples, source.texture, progress);
        else this.upload(this.images.get(photo.id)!, source);
        mipmaps(this.pipelines, source);
        this.sources.set(photo.id, source);
        for (const [id, old] of this.sources) {
            if (this.sources.size <= 2) break;
            old.texture.destroy();
            this.sources.delete(id);
        }
        return source;
    }

    private upload(image: Image, source: Source): void {
        const canvas = new Canvas(8, 8);
        canvas.setSurfaceSize(source.width, source.height);
        canvas.getContext("2d").drawImage(image, 0, 0, source.width, source.height);
        this.pipelines.gpu.queue.copyExternalImageToTexture({ source: canvas }, { texture: source.texture }, [source.width, source.height]);
    }

    /* Reads a file the user chose. Larger than the GPU takes, it is scaled down, in memory only */
    decode(file: File): Promise<PhotoInfo> {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
                const k = Math.min(1, Math.min(this.maxSize, MAX_SIDE) / Math.max(image.width, image.height));
                const id = "file" + ++this.files;
                this.images.set(id, image);
                resolve({ id, title: String(file.filename).split(/[\\/]/).pop()!, generated: false, width: Math.round(image.width * k), height: Math.round(image.height * k) });
            };
            image.onerror = () => reject(new Error("Not a picture nidium can read"));
            file.openSync("r");
            image.src = file.readSync();
            file.closeSync();
        });
    }
}
