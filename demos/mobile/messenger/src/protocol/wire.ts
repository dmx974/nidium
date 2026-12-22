/*
    What the server and the application agree on. A file travels in binary frames: one byte of type, one of version, the
    length of a header (16 bits, big endian), the header (JSON), the bytes.
*/

export const VERSION = 1;

/* The server enforces all of these; the application reads them so as not to be refused */
export const LIMITS = {
    nick: 20,
    about: 80,
    title: 40,
    text: 4000,
    cid: 40,
    /* The JSON of one message, and the bytes of one binary frame (its header not included) */
    frame: 24 * 1024,
    chunk: 64 * 1024,
    photo: 6 * 1024 * 1024,
    voice: 2 * 1024 * 1024,
    /* All the files of the server, and its history */
    media: 1024 * 1024 * 1024,
    log: 512 * 1024 * 1024,
    users: 500,
    chats: 2000,
    members: 200,
    messages: 200000,
    range: 100,
    pins: 20,
    sessions: 12,
    /* The devices of one account, and the length of their names */
    devices: 8,
    device: 30
} as const;

export const REACTIONS: readonly string[] = ["❤️", "👍", "😂", "🔥", "😮", "😢", "👏", "🎉"];

export const UPLOAD = 1;
export const DOWNLOAD = 2;

export interface UploadHeader {
    up: string;
    off: number;
    total: number;
    kind: string;
}

export interface DownloadHeader {
    id: string;
    off: number;
    total: number;
}

export interface Frame {
    type: number;
    header: Record<string, unknown>;
    bytes: Uint8Array;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function pack(type: number, header: UploadHeader | DownloadHeader, bytes: Uint8Array): ArrayBuffer {
    const head = encoder.encode(JSON.stringify(header));
    const out = new Uint8Array(4 + head.length + bytes.length);

    out[0] = type;
    out[1] = VERSION;
    out[2] = head.length >> 8;
    out[3] = head.length & 255;
    out.set(head, 4);
    out.set(bytes, 4 + head.length);

    return out.buffer as ArrayBuffer;
}

/* null when it isn't one of ours */
export function unpack(buffer: ArrayBuffer): Frame | null {
    if (buffer.byteLength < 4) {
        return null;
    }

    const u = new Uint8Array(buffer);
    const length = (u[2] << 8) | u[3];
    if (u[1] !== VERSION || length > 2048 || 4 + length > u.length) {
        return null;
    }

    try {
        const header: unknown = JSON.parse(decoder.decode(u.subarray(4, 4 + length)));
        if (!header || typeof header != "object" || Array.isArray(header)) {
            return null;
        }
        return { type: u[0], header: header as Record<string, unknown>, bytes: u.subarray(4 + length) };
    } catch (e) {
        return null;
    }
}

/* What a file is by its first bytes: what a client says of it isn't enough */
export function sniff(u: Uint8Array): string {
    const tag = (at: number, text: string): boolean =>
        u.length >= at + 4 && String.fromCharCode(u[at], u[at + 1], u[at + 2], u[at + 3]) == text;

    if (u.length > 24 && tag(0, "\x89PNG")) {
        return "image/png";
    }
    if (u.length > 24 && u[0] == 0xff && u[1] == 0xd8 && u[2] == 0xff) {
        return "image/jpeg";
    }
    if (tag(0, "RIFF") && tag(8, "WEBP")) {
        return "image/webp";
    }
    if (tag(0, "RIFF") && tag(8, "WAVE")) {
        return "audio/wav";
    }
    return "";
}
