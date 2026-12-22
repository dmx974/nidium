/* The readers alone, on texts: what they take, and what they refuse */

import { PROVIDERS, sourceFrom } from "../src/sources/catalog.ts";
import { topicsOf } from "../src/sources/topics.ts";
import type { FeedItem, SourceKind } from "../src/sources/types.ts";
import { rank } from "../src/feed/rank.ts";
import { ATOM, feedOf, HOSTILE } from "./fixtures.ts";

export type Check = (what: string, passed: boolean, seen?: unknown) => void;

function read(kind: SourceKind, body: string): FeedItem[] {
    const steps = PROVIDERS[kind].read(body, { source: { id: "t", name: "Test", kind, target: "" }, now: Date.now(), max: 25 });
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
    }
}

function throws(work: () => unknown): boolean {
    try {
        work();
        return false;
    } catch (_error) {
        return true;
    }
}

export function testReaders(check: Check): void {
    const [video] = read("youtube", ATOM);
    check("a channel: title, views, address", video?.title == "A launch, seen from the coast" && video.views == 12345
        && video.url == "https://www.youtube.com/watch?v=abcdefghijk", video);

    const articles = read("articles", feedOf("one", 9));
    check("a feed: every item, the latest first", articles.length == 9 && articles[0].time > articles[8].time, articles.length);
    check("a feed: text only, no markup and no script", articles[0].title.endsWith("a tag & more") && articles[0].text == "Summary 1",
        [articles[0].title, articles[0].text]);

    const hostile = read("articles", HOSTILE);
    check("a hostile feed: only the http(s) address of a public host", hostile.length == 1 && hostile[0].url == "https://example.com/good",
        hostile.map((item) => item.url));
    check("text that isn't the answer of a server is refused", throws(() => read("x", "<html>")) && throws(() => read("bluesky", "{")));

    check("a source from what is typed", sourceFrom("@nature.com")?.kind == "bluesky" && sourceFrom("https://example.com/feed.xml")?.kind == "articles"
        && sourceFrom("UCLA_DiR1FfKNvjuUpBHmylQ")?.kind == "youtube" && sourceFrom("file:///etc/passwd") === null);
    check("topics from words", topicsOf("The rocket went to orbit").includes("space"));

    const taste = { seen: {}, hidden: {}, sourceWeights: {}, topicWeights: {} };
    const other = articles.map((item) => ({ ...item, id: "o" + item.id, source: "other", author: "Other" }));
    const order = rank([...articles, ...other], taste, Date.now());
    check("two sources take turns", order.slice(1, 8).every((item, i) => item.source != order[i].source), order.map((item) => item.source).join(" "));
    const seen = rank(articles, { ...taste, seen: { [articles[0].id]: 1 } }, Date.now());
    check("what was seen goes to the end", seen.at(-1)?.id == articles[0].id);
}
