/* The feeds of news media: RSS 2, RDF and Atom, as they write them */

import { link, picture } from "./address.ts";
import { amount, Collector } from "./collector.ts";
import { all, parseXml, textOf } from "./markup.ts";
import type { MarkupNode } from "./markup.ts";
import { fromHtml, tidy } from "./text.ts";
import type { Provider } from "./types.ts";

function pageOf(entry: MarkupNode, base: string): string | undefined {
    for (const node of entry.children) {
        if (node.name != "link") continue;
        const { rel = "alternate", href } = node.attributes;
        const url = link(node.text.trim() || (rel == "alternate" ? href : undefined), base);
        if (url) return url;
    }
    return link(textOf(entry, "guid", "id"));
}

interface Picture {
    image?: string;
    ratio?: number;
}

/* The largest picture the entry declares */
function declaredPicture(entry: MarkupNode, base: string): Picture {
    const media = [...all(entry, "media:content"), ...all(entry, "media:thumbnail"), ...entry.children.filter((c) => c.name == "enclosure")];
    let best: Picture = {}, width = 0;

    for (const { name, attributes } of media) {
        const kind = attributes.medium || attributes.type || (name == "media:thumbnail" ? "image" : "");
        const isImage = kind ? kind.startsWith("image") : /\.(jpe?g|png|webp)(\?|$)/i.test(attributes.url || "");
        const w = amount(attributes.width) || 1, h = amount(attributes.height);
        if (isImage && w > width) {
            best = { image: picture(attributes.url, base), ratio: h ? w / h : undefined };
            width = w;
        }
    }
    return best;
}

/* The BBC says how wide in the address: the same picture, larger */
function larger(image: string | undefined): string | undefined {
    return image?.replace("/ace/standard/240/", "/ace/standard/1024/");
}

export const articles: Provider = {
    label: "News site",
    minutes: 10,

    request: (source) => ({ url: source.target }),

    *read(body, context) {
        const out = new Collector(context);
        const root = yield* parseXml(body);
        const items = all(root, "item");

        for (const entry of items.length ? items : all(root, "entry")) {
            if (out.full) break;
            const url = pageOf(entry, context.source.target);
            if (!url) continue;

            const summary = fromHtml(textOf(entry, "description", "summary", "content", "content:encoded"), 1200);
            const { image, ratio } = declaredPicture(entry, url);
            const inText = (): string | undefined => summary.image || fromHtml(textOf(entry, "content:encoded"), 10).image;
            out.add({
                id: "rss:" + url,
                url,
                title: tidy(fromHtml(textOf(entry, "title"), 260).text, 240),
                text: summary.text,
                time: Date.parse(textOf(entry, "pubdate", "dc:date", "published", "updated")),
                image: larger(image || picture(inText(), url)),
                ratio
            });
            yield;
        }
        return out.finish();
    }
};
