/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* A file .mp4 with one H.264 track, whose pictures all last the same time and are in the order they're shown */

const text = (value) => [...value].map((char) => char.charCodeAt(0));
const u16 = (value) => [value >> 8 & 255, value & 255];
const u32 = (value) => [value >>> 24, value >> 16 & 255, value >> 8 & 255, value & 255];
const zeros = (count) => new Array(count).fill(0);

function box(name, ...parts) {
    const content = parts.flat();
    return [...u32(content.length + 8), ...text(name), ...content];
}

const full = (name, flags, ...parts) => box(name, u32(flags), ...parts);
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

/* |samples|: [{ data: Uint8Array, key }], |avcc|: the description the encoder gave. Returns the parts of the file */
export function mp4({ width, height, rate, avcc, samples }) {
    const count = samples.length;
    const keys = samples.flatMap(({ key }, index) => key ? [index + 1] : []);
    const ftyp = box("ftyp", text("isom"), u32(0x200), text("isomiso2avc1mp41"));

    const moovAt = (offset) => box("moov",
        full("mvhd", 0, u32(0), u32(0), u32(rate), u32(count), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
        box("trak",
            full("tkhd", 3, u32(0), u32(0), u32(1), u32(0), u32(count), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width * 65536), u32(height * 65536)),
            box("mdia",
                full("mdhd", 0, u32(0), u32(0), u32(rate), u32(count), u16(0x55c4), u16(0)),
                full("hdlr", 0, u32(0), text("vide"), zeros(12), text("Video"), [0]),
                box("minf",
                    full("vmhd", 1, zeros(8)),
                    box("dinf", full("dref", 0, u32(1), full("url ", 1))),
                    box("stbl",
                        full("stsd", 0, u32(1), box("avc1", zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), u16(0xffff),
                            box("avcC", [...avcc]), box("colr", text("nclx"), u16(1), u16(1), u16(1), [0]))),
                        full("stts", 0, u32(1), u32(count), u32(1)),
                        full("stss", 0, u32(keys.length), keys.flatMap(u32)),
                        full("stsc", 0, u32(1), u32(1), u32(count), u32(1)),
                        full("stsz", 0, u32(0), u32(count), samples.flatMap(({ data }) => u32(data.length))),
                        full("stco", 0, u32(1), u32(offset)))))));

    const offset = ftyp.length + moovAt(0).length + 8;
    const bytes = samples.reduce((sum, { data }) => sum + data.length, 0);

    return [new Uint8Array([...ftyp, ...moovAt(offset), ...u32(bytes + 8), ...text("mdat")]), ...samples.map(({ data }) => data)];
}
