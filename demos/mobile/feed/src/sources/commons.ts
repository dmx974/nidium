/* Wikimedia Commons: videos under a free license, through its public API, with who made them */

import { link, picture } from "./address.ts";
import { Collector } from "./collector.ts";
import { fromHtml, tidy } from "./text.ts";
import type { Provider } from "./types.ts";

interface VideoInfo {
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    timestamp?: string;
    width?: number;
    height?: number;
    duration?: number;
    extmetadata?: Record<string, { value?: string }>;
    derivatives?: Array<{ src?: string; transcodekey?: string }>;
}

interface Page { pageid?: number; title?: string; videoinfo?: VideoInfo[] }
interface Answer { error?: { code?: string }; query?: { pages?: Page[] } }

const PARAMETERS = "action=query&format=json&formatversion=2&generator=categorymembers&gcmtype=file&gcmsort=timestamp&gcmdir=desc&gcmlimit=30"
    + "&prop=videoinfo&viprop=url|size|mime|extmetadata|derivatives|timestamp&viurlwidth=1280"
    + "&viextmetadatafilter=Artist|LicenseShortName|LicenseUrl|ImageDescription";
const SHORTEST = 6, LONGEST = 900, WIDEST = 2.5;

function isFree(license: string): boolean {
    return /^(public domain|cc|pd)/i.test(license) && !/\b(nc|nd)\b/i.test(license);
}

/* The versions Commons makes of a video, by the name of their size */
function filesOf(info: VideoInfo): { low?: string; high?: string } {
    const byKey = new Map((info.derivatives || []).map((d) => [String(d.transcodekey), link(d.src)]));
    const low = byKey.get("480p.vp9.webm") || byKey.get("360p.mpeg4.mov");
    return { low, high: byKey.get("720p.vp9.webm") || low };
}

/* "File:Some_name (reference of the archive).webm" -> "Some name" */
function titleOf(page: Page): string {
    const name = String(page.title || "").replace(/^File:/, "").replace(/\.\w{3,4}$/, "").replace(/_/g, " ");
    const reference = name.lastIndexOf(" (");
    return tidy(reference > 12 && name.endsWith(")") ? name.slice(0, reference) : name, 200);
}

function playable({ width = 0, height = 0, duration = 0 }: VideoInfo): boolean {
    return width > 0 && height > 0 && width / height <= WIDEST && duration >= SHORTEST && duration <= LONGEST;
}

export const commons: Provider = {
    label: "Wikimedia Commons",
    minutes: 60,

    request: (source) => ({
        url: `https://commons.wikimedia.org/w/api.php?${PARAMETERS}&gcmtitle=${encodeURIComponent("Category:" + source.target)}`
    }),

    *read(body, context) {
        const answer = JSON.parse(body) as Answer;
        if (answer.error) throw new Error(String(answer.error.code || "refused"));

        const out = new Collector(context);
        /* The same video is often there in several versions */
        const titles = new Set<string>();

        for (const page of answer.query?.pages || []) {
            const info = page.videoinfo?.[0];
            const url = link(info?.descriptionurl), title = titleOf(page), start = title.toLowerCase().slice(0, 40);
            if (!info || !url || !playable(info) || titles.has(start)) continue;

            const about = (name: string, max: number): string => fromHtml(String(info.extmetadata?.[name]?.value || ""), max).text;
            const license = about("LicenseShortName", 60), { low, high } = filesOf(info);
            if (!high || !isFree(license)) continue;

            titles.add(start);
            out.add({
                id: "cm:" + page.pageid,
                title,
                text: about("ImageDescription", 900),
                time: Date.parse(String(info.timestamp)),
                url,
                author: about("Artist", 80),
                license,
                licenseUrl: link(info.extmetadata?.LicenseUrl?.value),
                image: picture(info.thumburl),
                ratio: info.width! / info.height!,
                video: { type: "file", url: high, low, duration: Math.round(info.duration!), sparing: true }
            });
            yield;
        }
        return out.finish();
    }
};
