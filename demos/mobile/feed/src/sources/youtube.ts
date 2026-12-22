/*
    YouTube: the public Atom feed of a channel, which needs no key. An item is a link with its picture:
    the videos themselves are neither extracted nor downloaded, they open in the browser.
*/

import { amount, Collector } from "./collector.ts";
import { all, child, parseXml, textOf } from "./markup.ts";
import { tidy } from "./text.ts";
import type { Provider } from "./types.ts";

export const youtube: Provider = {
    label: "YouTube",
    minutes: 15,

    request: (source) => ({ url: "https://www.youtube.com/feeds/videos.xml?channel_id=" + source.target }),

    *read(body, context) {
        const out = new Collector(context);

        for (const entry of all(yield* parseXml(body), "entry")) {
            const id = textOf(entry, "yt:videoid");
            if (!/^[\w-]{6,20}$/.test(id)) continue;

            const group = child(entry, "media:group");
            const statistics = child(child(group, "media:community"), "media:statistics");
            out.add({
                id: "yt:" + id,
                title: tidy(textOf(entry, "title"), 220),
                text: tidy(textOf(group, "media:description"), 900, true),
                time: Date.parse(textOf(entry, "published")),
                url: "https://www.youtube.com/watch?v=" + id,
                image: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
                imageAlt: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                ratio: 16 / 9,
                views: amount(statistics?.attributes.views)
            });
            yield;
        }
        return out.finish();
    }
};
