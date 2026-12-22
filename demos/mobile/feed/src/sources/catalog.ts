/* The sources the app comes with, each checked. All can be turned off, and others added, in the app */

import type { Provider, Source, SourceKind } from "./types.ts";
import { articles } from "./articles.ts";
import { bluesky } from "./bluesky.ts";
import { commons } from "./commons.ts";
import { telescope } from "./telescope.ts";
import { x } from "./x.ts";
import { youtube } from "./youtube.ts";

export const PROVIDERS: Readonly<Record<SourceKind, Provider>> = { youtube, bluesky, x, articles, commons, telescope };

/* The videos agencies put on Commons are in a category per year */
const YEAR = new Date().getFullYear();

export const DEFAULT_SOURCES: readonly Source[] = [
    { id: "cm-nasa", name: "NASA", kind: "commons", target: `NASA videos in ${YEAR}`, topics: ["space"] },
    { id: "tl-webb", name: "ESA/Webb", kind: "telescope", target: "esawebb.org", topics: ["space", "science"] },
    { id: "tl-hubble", name: "ESA/Hubble", kind: "telescope", target: "esahubble.org", topics: ["space", "science"] },

    { id: "yt-aje", name: "Al Jazeera English", kind: "youtube", target: "UCNye-wNBqNL5ZzHSJj3l8Bg" },
    { id: "yt-dw", name: "DW News", kind: "youtube", target: "UCknLrEdhRCp1aegoMqRaCZg" },
    { id: "yt-f24", name: "FRANCE 24 English", kind: "youtube", target: "UCQfwfsi5VrQ8yKZ-UWmAEFg" },
    { id: "yt-nhk", name: "NHK World-Japan", kind: "youtube", target: "UCSPEjw8F2nQDtmUKPFNF7_A" },
    { id: "yt-bbc", name: "BBC News", kind: "youtube", target: "UC16niRr50-MSBwiO3YDb3RA" },
    { id: "yt-reuters", name: "Reuters", kind: "youtube", target: "UChqUTb7kYRX8-EiaN3XFrSQ" },
    { id: "yt-cna", name: "CNA", kind: "youtube", target: "UC83jt4dlz1Gjl58fzQrrKZg" },
    { id: "yt-abc", name: "ABC News Australia", kind: "youtube", target: "UCVgO39Bk5sMo66-6o6Spn6Q" },
    { id: "yt-pbs", name: "PBS NewsHour", kind: "youtube", target: "UC6ZFN9Tx6xh-skXCuRHCDpQ" },
    { id: "yt-esa", name: "European Space Agency", kind: "youtube", target: "UCIBaDdAbGlFDeS33shmlD0A", topics: ["space"] },
    { id: "yt-nasa", name: "NASA", kind: "youtube", target: "UCLA_DiR1FfKNvjuUpBHmylQ", topics: ["space"] },
    { id: "yt-nature", name: "Nature Video", kind: "youtube", target: "UC7c8mE90qCtu11z47U0KErg", topics: ["science"] },
    { id: "yt-f24fr", name: "FRANCE 24", kind: "youtube", target: "UCCCPCZNChQdGa9EkATeye4g", optional: true },
    { id: "yt-tagesschau", name: "tagesschau", kind: "youtube", target: "UC5NOEUbkLheQcaaRldYW5GA", optional: true },
    { id: "yt-ndtv", name: "NDTV", kind: "youtube", target: "UCZFMm1mMw0F81Z37aaEzTUA", optional: true },

    { id: "bs-f24", name: "FRANCE 24", kind: "bluesky", target: "france24.com" },
    { id: "bs-reuters", name: "Reuters", kind: "bluesky", target: "reuters.com" },
    { id: "bs-ap", name: "The Associated Press", kind: "bluesky", target: "apnews.com" },
    { id: "bs-guardian", name: "The Guardian", kind: "bluesky", target: "theguardian.com" },
    { id: "bs-aje", name: "Al Jazeera", kind: "bluesky", target: "aljazeera.com" },
    { id: "bs-nature", name: "Nature", kind: "bluesky", target: "nature.com", topics: ["science"] },
    { id: "bs-esa", name: "European Space Agency", kind: "bluesky", target: "esa.int", topics: ["space"] },
    { id: "bs-lemonde", name: "Le Monde", kind: "bluesky", target: "lemonde.fr", optional: true },

    { id: "rss-bbc", name: "BBC News", kind: "articles", target: "https://feeds.bbci.co.uk/news/world/rss.xml" },
    { id: "rss-aje", name: "Al Jazeera", kind: "articles", target: "https://www.aljazeera.com/xml/rss/all.xml" },
    { id: "rss-dw", name: "Deutsche Welle", kind: "articles", target: "https://rss.dw.com/rdf/rss-en-all" },
    { id: "rss-npr", name: "NPR", kind: "articles", target: "https://feeds.npr.org/1004/rss.xml" },
    { id: "rss-nasa", name: "NASA", kind: "articles", target: "https://www.nasa.gov/feed/", topics: ["space"] },
    { id: "rss-ars", name: "Ars Technica", kind: "articles", target: "https://feeds.arstechnica.com/arstechnica/index", topics: ["tech"] },
    { id: "rss-nyt", name: "The New York Times", kind: "articles", target: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml" },
    { id: "rss-lemonde", name: "Le Monde", kind: "articles", target: "https://www.lemonde.fr/rss/une.xml", optional: true },
    { id: "rss-elpais", name: "El Pa\u00eds", kind: "articles", target: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada", optional: true },
    { id: "rss-nhk", name: "NHK", kind: "articles", target: "https://www3.nhk.or.jp/rss/news/cat0.xml", optional: true },

    { id: "x", name: "X", kind: "x", target: "news has:media lang:en -is:retweet" }
];

/*
    What someone types to add a source: the id or the address of a YouTube channel, a Bluesky handle, or
    the address of a feed. Nothing when it's none of them.
*/
export function sourceFrom(typed: string): Source | null {
    const text = typed.trim();
    const channel = /(?:^|\/channel\/)(UC[\w-]{22})\b/.exec(text)?.[1];
    if (channel) {
        return { id: "yt-" + channel, name: "Channel " + channel.slice(0, 8), kind: "youtube", target: channel, custom: true };
    }
    const handle = /^(?:https:\/\/bsky\.app\/profile\/|@)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/i.exec(text)?.[1];
    if (handle) {
        return { id: "bs-" + handle, name: handle, kind: "bluesky", target: handle.toLowerCase(), custom: true };
    }
    if (/^https:\/\/[^\s/]+\.[^\s/]+/i.test(text)) {
        return { id: "rss-" + text, name: new URL(text).hostname.replace(/^www\./, ""), kind: "articles", target: text, custom: true };
    }
    return null;
}
