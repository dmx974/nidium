/* A picture the person chose, made ready to be sent: small enough, with its 16 colors */

import { LIMITS } from "../protocol/wire.ts";

export interface PictureFile {
    bytes: ArrayBuffer;
    w: number;
    h: number;
    thumb: string;
}

const LONGEST = 1600;

const load = (source: string | ArrayBuffer): Promise<Image> => new Promise((resolve, reject) => {
    const image = new Image();
    image.on("load", () => resolve(image));
    image.on("error", () => reject(new Error("it isn't a picture that can be read")));
    image.src = source;
});

export function sheet(w: number, h: number): Canvas {
    const canvas = new Canvas(1, 1);
    /* In pixels, whatever the display has */
    canvas.setSurfaceSize(w, h);
    return canvas;
}

function draw(image: Image | Canvas, w: number, h: number): Canvas {
    const canvas = sheet(w, h);
    canvas.getContext("2d")!.drawImage(image, 0, 0, w, h);
    return canvas;
}

/* The colors of a picture reduced to 4 by 4, in hexadecimal */
export function thumbOf(image: Image | Canvas): string {
    const { data } = draw(image, 4, 4).getContext("2d")!.getImageData(0, 0, 4, 4);
    let thumb = "";
    for (let i = 0; i < 64; i++) {
        thumb += i % 4 == 3 ? "" : data[i].toString(16).padStart(2, "0");
    }
    return thumb;
}

export function bytesOf(dataUrl: string): ArrayBuffer {
    const text = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    return Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer;
}

export async function readPicture(path: string): Promise<PictureFile> {
    const file = await new Promise<ArrayBuffer>((resolve, reject) => {
        File.read(path, (error, content) => error ? reject(new Error(String(error))) : resolve(content as ArrayBuffer));
    });
    const image = await load(file);
    const thumb = thumbOf(image);
    if (file.byteLength <= LIMITS.photo && Math.max(image.width, image.height) <= LONGEST) {
        return { bytes: file, w: image.width, h: image.height, thumb };
    }
    /* Smaller until it can be sent */
    for (let longest = LONGEST; longest > 300; longest *= 0.7) {
        const scale = Math.min(1, longest / Math.max(image.width, image.height));
        const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
        const bytes = bytesOf(draw(image, w, h).toDataURL("image/png"));
        if (bytes.byteLength <= LIMITS.photo) {
            return { bytes, w, h, thumb };
        }
    }
    throw new Error("it's too big");
}
