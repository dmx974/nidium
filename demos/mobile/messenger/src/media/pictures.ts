/* The pictures that were decoded, by the id of their file. The last ones used are kept */

import type { Files } from "../net/files.ts";

const KEPT = 24;

export class Pictures {
    private readonly images = new Map<string, Image>();

    constructor(private readonly files: Files, private readonly ready: (id: string) => void) {}

    /* null: it isn't here yet, and |ready| tells when it is */
    get(id: string): Image | null {
        const image = this.images.get(id);
        if (image) {
            this.images.delete(id);
            this.images.set(id, image);
            return image.width ? image : null;
        }
        const file = this.files.get(id);
        if (file) {
            this.decode(id, file);
        }
        return null;
    }

    private decode(id: string, file: ArrayBuffer): void {
        const image = new Image();
        image.on("load", () => this.ready(id));
        image.on("error", () => console.error(`[tern] the picture ${id} can't be read`));
        image.src = file;
        this.images.set(id, image);
        if (this.images.size > KEPT) {
            this.images.delete(this.images.keys().next().value!);
        }
    }

    /* The file of a message that waited has another name once the server has it */
    rename(from: string, to: string): void {
        const image = this.images.get(from);
        if (image && from != to) {
            this.images.delete(from);
            this.images.set(to, image);
        }
    }
}
