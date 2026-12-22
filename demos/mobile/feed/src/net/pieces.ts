/*
    The parts of a video, asked to the server that has it: the segments of a stream, the ranges of a
    file. A server that says it's asked too often is waited for, longer each time.
*/

import type { VideoFile } from "../sources/types.ts";
import { fetchNow, networkRate } from "./http.ts";
import type { Answer, Fetch } from "./http.ts";
import { chooseVariant, localPlaylist } from "./playlist.ts";
import type { LocalPlaylist } from "./playlist.ts";

const LARGEST = 24e6, LARGEST_PLAYLIST = 500000, TIMEOUT = 12000;
/* The start of the next video, read before it's asked */
const START = 768 * 1024, KEPT = 4;
const RETRIES = 5, LONGEST_WAIT = 8;
/* Under this rate (bytes per second) the light version of a file is asked */
const SLOW = 600000;

type Part = Answer<ArrayBuffer>;

/* Whoever wants a part: it says when it doesn't anymore */
export interface Reader {
    readonly wanted: boolean;
}

const ALWAYS: Reader = { wanted: true };

export const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/* Runs |ask| until it's answered: again when the server is busy, or when the connection was cut */
async function insist(reader: Reader, ask: () => Promise<Part>): Promise<Part> {
    for (let attempt = 1; ; attempt++) {
        const answer = await ask().catch(() => null);
        if (answer && (answer.status == 200 || answer.status == 206)) return answer;

        const busy = !answer || answer.status == 429 || answer.status >= 500;
        if (!busy || attempt > RETRIES || !reader.wanted) throw new Error("the video can't be read");
        await pause(Math.min(LONGEST_WAIT, Math.max(attempt, Number(answer?.headers["retry-after"]) || 0)) * 1000);
    }
}

/* {{{ Streams: a playlist, and its segments */
const playlists = new Map<string, Promise<LocalPlaylist>>();
const segments = new Map<string, Promise<Part>>();

function remember<T>(map: Map<string, Promise<T>>, key: string, most: number, make: () => Promise<T>): Promise<T> {
    const known = map.get(key);
    if (known) return known;
    const made = make();
    map.set(key, made);
    made.catch(() => map.delete(key));
    if (map.size > most) map.delete(map.keys().next().value!);
    return made;
}

export function playlistOf(url: string): Promise<LocalPlaylist> {
    const text = async (address: string): Promise<string> =>
        (await fetchNow<string>(address, { max: LARGEST_PLAYLIST }).answer).body;
    return remember(playlists, url, 20, async () => {
        const master = await text(url), variant = chooseVariant(master, url, networkRate());
        return localPlaylist(variant ? await text(variant) : master, variant || url);
    });
}

export async function segmentOf(url: string, reader: Reader): Promise<ArrayBuffer> {
    const kept = segments.get(url);
    if (kept) return (await kept).body;
    const whole = (): Promise<Part> => fetchNow<ArrayBuffer>(url, { binary: true, max: LARGEST, timeout: TIMEOUT }).answer;
    return (await insist(reader, whole)).body;
}
/* }}} */

/* {{{ Files: ranges of bytes */
const starts = new Map<string, Promise<Part>>();

export function fileOf(video: VideoFile): string {
    const rate = networkRate();
    return rate && rate < SLOW && video.low ? video.low : video.url;
}

function totalOf(headers: Record<string, string>): number {
    return Number(/\/(\d+)$/.exec(headers["content-range"] || "")?.[1]) || 0;
}

export interface FileReader extends Reader {
    /* The size of the whole file, before the first bytes */
    onSize(total: number): void;
    onData(data: ArrayBuffer): void;
    /* The request that runs, to stop it */
    fetch: Fetch<ArrayBuffer> | null;
}

/* Gives |size| bytes from |start| to a reader as they come, and answers how many there were */
export async function readFile(url: string, start: number, size: number, reader: FileReader): Promise<number> {
    let read = 0;
    const give = (data: ArrayBuffer, headers: Record<string, string>): void => {
        if (!read) reader.onSize(totalOf(headers));
        read += data.byteLength;
        reader.onData(data);
    };

    const kept = start == 0 ? await starts.get(url)?.catch(() => null) : null;
    if (kept) {
        give(kept.body, kept.headers);
        return read;
    }
    await insist(reader, () => {
        /* Cut in the middle: from there */
        const range = `bytes=${start + read}-${start + size - 1}`;
        reader.fetch = fetchNow<ArrayBuffer>(url, {
            headers: { Range: range }, binary: true, max: LARGEST, timeout: TIMEOUT,
            onData: (data, head) => {
                if (reader.wanted && head.status == 206) give(data, head.headers);
            }
        });
        return reader.fetch.answer;
    });
    return read;
}
/* }}} */

/* Reads the start of a video that will probably be asked next */
export async function prepare(video: VideoFile): Promise<void> {
    try {
        if (video.type == "hls") {
            const first = (await playlistOf(video.url)).segments[0];
            if (first) {
                await remember(segments, first, KEPT, () => fetchNow<ArrayBuffer>(first, { binary: true, max: LARGEST }).answer);
            }
        } else if (!video.sparing) {
            const url = fileOf(video), headers = { Range: `bytes=0-${START - 1}` };
            await remember(starts, url, KEPT, () => insist(ALWAYS, () => fetchNow<ArrayBuffer>(url, { headers, binary: true }).answer));
        }
    } catch (_error) {
        /* It will be asked again, and fail where it can be shown */
    }
}
