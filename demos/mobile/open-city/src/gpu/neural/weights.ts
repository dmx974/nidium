/*
 * What the network learned, from a file of numbers of 16 bits that tools/neural/export.py writes: the layers in the order
 * of layersOf(), each one by matrices.
 */
import { layersOf, numbersOf } from "./layers.ts";
import type { Size } from "./layers.ts";

/* The files come with the game or not: what isn't there isn't offered */
export function hasWeights(size: Size): boolean {
    try { return !!File.statSync(pathOf(size)); } catch { return false; }
}

function pathOf(size: Size): string { return `src/gpu/neural/${size}.weights`; }

/* Null when the file isn't there or is of another network: the picture is then made without one */
export function readWeights(size: Size, half: boolean): Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer> | null {
    const count = layersOf(size).reduce((sum, layer) => sum + numbersOf(layer), 0), path = pathOf(size);
    if (!hasWeights(size)) return null;
    let data: string | ArrayBuffer;
    try {
        const file = new File(path);
        file.openSync("r");
        data = file.readSync();
        file.closeSync();
    } catch { return null; }
    if (typeof data == "string" || data.byteLength != count * 2) {
        console.log(`[neural] ${path} isn't the one of this network`);
        return null;
    }
    const numbers = new Uint16Array(data);
    return half ? numbers : Float32Array.from(numbers, wide);
}

function wide(h: number): number {
    const sign = h & 0x8000 ? -1 : 1, exponent = (h >> 10) & 31, part = h & 1023;
    return exponent == 0 ? sign * part * 2 ** -24 : sign * (1 + part / 1024) * 2 ** (exponent - 15);
}
