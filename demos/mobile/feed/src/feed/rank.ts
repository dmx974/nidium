/*
    The order of "For you", made on this device by rules anyone can read: how fresh an item is, what
    you liked before, whether you saw it already, and not the same source twice in a row. explain()
    gives the same numbers in words.
*/

import type { FeedItem, SourceKind, Topic } from "../sources/types.ts";
import type { Preferences } from "./library.ts";

const HOUR = 3600000;

/* After how many hours an item is worth half: news gets old faster than the video of a galaxy */
const HALF_LIFE: Readonly<Record<SourceKind, number>> = { bluesky: 6, x: 5, articles: 9, youtube: 14, commons: 120, telescope: 480 };

/* What plays, and what has a picture, comes a little before */
const PLAYS = 0.22, SHOWS = 0.1, SEEN = -1.2;
const PER_SOURCE_WEIGHT = 0.16, PER_TOPIC_WEIGHT = 0.12;
/* How much less an item is worth when its source, its kind or its topic was just shown */
const SAME_SOURCE = 0.5, SAME_KIND = 0.22, SAME_TOPIC = 0.1, MEMORY = 6;
/* Items among which the next one is chosen, and how many are chosen so: the ones after follow their score */
const WINDOW = 40, CHOSEN = 60;

export type Taste = Pick<Preferences, "seen" | "hidden" | "sourceWeights" | "topicWeights">;

export interface Score {
    fresh: number;
    source: number;
    topic: number;
    /* The topic that counts the most */
    bestTopic?: Topic;
    kind: number;
    seen: number;
    total: number;
}

export function scoreOf(item: FeedItem, taste: Taste, now: number): Score {
    const hours = Math.max(0, now - item.time) / HOUR;
    const fresh = Math.pow(0.5, hours / HALF_LIFE[item.origin]);
    const source = (taste.sourceWeights[item.source] || 0) * PER_SOURCE_WEIGHT;
    const weight = (topic: Topic): number => taste.topicWeights[topic] || 0;
    const bestTopic = [...item.topics].sort((a, b) => Math.abs(weight(b)) - Math.abs(weight(a)))[0];
    const topic = bestTopic ? weight(bestTopic) * PER_TOPIC_WEIGHT : 0;
    const kind = item.video ? PLAYS : item.image ? SHOWS : 0;
    const seen = item.id in taste.seen ? SEEN : 0;

    return { fresh, source, topic, bestTopic, kind, seen, total: fresh + source + topic + kind + seen };
}

export function byTime(items: readonly FeedItem[]): FeedItem[] {
    return [...items].sort((a, b) => b.time - a.time);
}

/* |before|: the items that are already there, which the first ones have to differ from */
export function rank(items: readonly FeedItem[], taste: Taste, now: number, before: readonly FeedItem[] = []): FeedItem[] {
    const scored = items
        .filter((item) => !(item.id in taste.hidden))
        .map((item) => ({ item, score: scoreOf(item, taste, now).total }))
        .sort((a, b) => b.score - a.score);
    const recent = before.slice(-MEMORY);
    const out: FeedItem[] = [];

    while (scored.length && out.length < CHOSEN) {
        let best = 0, bestScore = -Infinity;
        for (let i = 0; i < scored.length && i < WINDOW; i++) {
            const score = scored[i].score - repetition(scored[i].item, recent);
            if (score > bestScore) {
                best = i;
                bestScore = score;
            }
        }
        const [{ item }] = scored.splice(best, 1);
        out.push(item);
        recent.push(item);
        if (recent.length > MEMORY) recent.shift();
    }
    return out.concat(scored.map(({ item }) => item));
}

function repetition(item: FeedItem, recent: readonly FeedItem[]): number {
    let less = 0;
    recent.forEach((shown, i) => {
        /* The last one counts fully, the one before less */
        const near = 1 / (recent.length - i);
        if (shown.source == item.source || shown.author == item.author) less += SAME_SOURCE * near;
        if (shown.origin == item.origin) less += SAME_KIND * near;
        if (shown.topics[0] && shown.topics[0] == item.topics[0]) less += SAME_TOPIC * near;
    });
    return less;
}

/* Why an item is there, one short line per reason */
export function explain(item: FeedItem, sourceName: string, taste: Taste, now: number): string[] {
    const score = scoreOf(item, taste, now);
    const lines = [`Freshness ${Math.round(score.fresh * 100)}%: worth half after ${HALF_LIFE[item.origin]} hours`];

    if (score.source > 0.01) lines.push(`You like ${sourceName}`);
    if (score.source < -0.01) lines.push(`You asked for less of ${sourceName}`);
    if (score.bestTopic && score.topic > 0.01) lines.push(`You like ${score.bestTopic}`);
    if (score.bestTopic && score.topic < -0.01) lines.push(`You asked for less of ${score.bestTopic}`);
    if (item.video) lines.push("It has a video that plays here");
    else if (item.image) lines.push("It has a picture");
    if (score.seen) lines.push("You saw it already: it goes to the end next time");
    return lines;
}
