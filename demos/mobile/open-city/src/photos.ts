/*
 * The pictures taken with the phone: as they come from the renderer, in canvases the phone can show.
 */
import type { Picture } from "./gpu/renderer.ts";
import type { Session } from "./session.ts";

/* The longest side of a kept one, in pixels, and how many there are */
const SIDE = 1100, MOST = 12;

export interface Photo { readonly canvas: Canvas; readonly width: number; readonly height: number; readonly where: string }

export class Photos {
    readonly all: Photo[] = [];
    private busy = false;

    constructor(private readonly session: Session) {}

    async take(): Promise<void> {
        const { session, all } = this, { renderer, store } = session;
        if (!renderer || this.busy) return;
        this.busy = true;
        try {
            const waiting = renderer.capture();
            session.wake();
            all.unshift(develop(await waiting, `${store.street}, ${store.clock}`));
            all.length = Math.min(all.length, MOST);
            store.photos = all.length;
            session.sound.click();
            session.buzz("soft");
        } finally { this.busy = false; }
    }
}

function develop({ width, height, data }: Picture, where: string): Photo {
    const full = flat(width, height), into = full.getContext("2d"), image = into.createImageData(width, height);
    image.data.set(data);
    into.putImageData(image, 0, 0);
    const scale = Math.min(1, SIDE / Math.max(width, height)), w = Math.round(width * scale), h = Math.round(height * scale);
    const canvas = flat(w, h);
    canvas.getContext("2d").drawImage(full, 0, 0, w, h);
    return { canvas, width: w, height: h, where };
}

function flat(width: number, height: number): Canvas {
    const canvas = new Canvas(width, height);
    canvas.setSurfaceSize(width, height);
    return canvas;
}
