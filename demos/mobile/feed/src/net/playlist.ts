/* The playlists of HLS: which version of a video, and the addresses of its segments */

import { link } from "../sources/address.ts";

interface Variant {
    url: string;
    /* Bits per second */
    bandwidth: number;
}

function lines(text: string): string[] {
    return text.split("\n").map((line) => line.trim());
}

/* The versions of a master playlist, the lightest first. None when it's the playlist of one version */
function variantsOf(text: string, base: string): Variant[] {
    const all = lines(text), variants: Variant[] = [];

    all.forEach((line, i) => {
        if (!line.startsWith("#EXT-X-STREAM-INF:")) return;
        const url = link(all.slice(i + 1).find((next) => next && next[0] != "#"), base);
        const bandwidth = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1]) || 0;
        if (url) variants.push({ url, bandwidth });
    });
    return variants.sort((a, b) => a.bandwidth - b.bandwidth);
}

/* The best version for a network of |rate| bytes per second (0: not known yet) */
export function chooseVariant(master: string, base: string, rate: number): string | undefined {
    const variants = variantsOf(master, base);
    const fits = rate ? variants.filter((v) => v.bandwidth < rate * 8 * 0.7) : variants;
    return (fits.at(-1) || variants[0])?.url;
}

export interface LocalPlaylist {
    /* The playlist with a name of ours for each segment: "0.ts", "1.ts"... */
    text: string;
    segments: string[];
}

export function localPlaylist(text: string, base: string): LocalPlaylist {
    const segments: string[] = [];
    const local = lines(text).map((line) => {
        const url = line && line[0] != "#" ? link(line, base) : undefined;
        return url ? `${segments.push(url) - 1}.ts` : line;
    });
    return { text: local.join("\n"), segments };
}
