/*
    The video feeds of ESA/Webb and ESA/Hubble. Their license (CC BY 4.0) is the one of the two sites,
    and the files of a video have the name of its page.
*/

import { link } from "./address.ts";
import { Collector } from "./collector.ts";
import { all, parseXml, textOf } from "./markup.ts";
import { fromHtml, tidy } from "./text.ts";
import type { Provider } from "./types.ts";

const LONGEST = 900;

interface Site { credit: string; files: string }

const SITES: Readonly<Record<string, Site>> = {
    "esawebb.org": { credit: "ESA/Webb, NASA, CSA", files: "https://cdn.esawebb.org/archives/videos/" },
    "esahubble.org": { credit: "ESA/Hubble, NASA", files: "https://cdn.esahubble.org/archives/videos/" }
};

/* "1:02:03" or "62" in seconds */
function seconds(text: string): number {
    return text.split(":").reduce((sum, n) => sum * 60 + (Number(n) || 0), 0);
}

export const telescope: Provider = {
    label: "ESA telescope",
    minutes: 360,

    request: (source) => ({ url: `https://${source.target}/videos/feed/` }),

    *read(body, context) {
        const site = SITES[context.source.target];
        const out = new Collector(context);

        for (const entry of all(yield* parseXml(body), "item")) {
            const url = link(textOf(entry, "link")), id = url?.split("/").filter(Boolean).pop() || "";
            const duration = seconds(textOf(entry, "itunes:duration"));
            if (!site || !url || !/^[a-z0-9_-]+$/i.test(id) || duration > LONGEST) continue;

            out.add({
                id: "tl:" + id,
                title: tidy(fromHtml(textOf(entry, "title"), 220).text, 200),
                text: fromHtml(textOf(entry, "description"), 900).text,
                time: Date.parse(textOf(entry, "pubdate")),
                url,
                author: site.credit,
                license: "CC BY 4.0",
                licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
                image: `${site.files}videoframe/${id}.jpg`,
                ratio: 16 / 9,
                video: { type: "file", url: `${site.files}hd_1080p25_screen/${id}.mp4`, duration: duration || undefined }
            });
            yield;
        }
        return out.finish();
    }
};
