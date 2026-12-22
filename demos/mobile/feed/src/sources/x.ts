/*
    X: "search recent posts" of its API v2, which needs a token of yours (a bearer token of a developer
    account). The site itself is never read. The token is given to the request in its header, to this
    API only, and a redirection isn't followed: it would carry the header elsewhere.
*/

import { link, picture } from "./address.ts";
import { amount, Collector } from "./collector.ts";
import { decodeEntities, tidy } from "./text.ts";
import type { Draft } from "./collector.ts";
import type { Provider } from "./types.ts";

interface User { id?: string; name?: string; username?: string }
interface Media {
    media_key?: string;
    type?: string;
    url?: string;
    preview_image_url?: string;
    width?: number;
    height?: number;
    duration_ms?: number;
    variants?: Array<{ content_type?: string; bit_rate?: number; url?: string }>;
}
interface Tweet {
    id?: string;
    text?: string;
    author_id?: string;
    created_at?: string;
    attachments?: { media_keys?: string[] };
    public_metrics?: { like_count?: number; reply_count?: number; impression_count?: number };
}
interface Answer { data?: Tweet[]; includes?: { users?: User[]; media?: Media[] } }

const API = "https://api.x.com";
const PARAMETERS = "max_results=20&tweet.fields=created_at,public_metrics,author_id,attachments&expansions=author_id,attachments.media_keys"
    + "&user.fields=name,username&media.fields=url,preview_image_url,type,width,height,variants,duration_ms";
const BEST_RATE = 5e6;

let api = API;
let readToken: () => string = () => "";

/* Where the token is asked, when a request is made and not before: nothing here keeps it */
export function setTokenReader(reader: () => string): void {
    readToken = reader;
}

/* The self test has a server of its own, on this machine and nowhere else */
export function useTestApi(port: number | null): void {
    api = port ? "http://127.0.0.1:" + port : API;
}

export class NeedsToken extends Error {
    constructor() {
        super("needs your token");
    }
}

function mediaOf(media: Media | undefined): Partial<Draft> {
    if (!media) return {};

    const files = (media.variants || [])
        .map((v) => ({ url: v.content_type == "video/mp4" ? link(v.url) : undefined, rate: v.bit_rate || 0 }))
        .filter((v): v is { url: string; rate: number } => !!v.url)
        .sort((a, b) => a.rate - b.rate);
    const best = files.findLast((v) => v.rate < BEST_RATE) || files[0];
    return {
        image: picture(media.type == "photo" ? media.url : media.preview_image_url),
        ratio: media.width && media.height ? media.width / media.height : undefined,
        video: best && {
            type: "file", url: best.url, low: files[0].url,
            duration: media.duration_ms ? Math.round(media.duration_ms / 1000) : undefined
        }
    };
}

export const x: Provider = {
    label: "X",
    minutes: 15,

    request(source) {
        const token = readToken();
        if (!token) throw new NeedsToken();
        return {
            url: `${api}/2/tweets/search/recent?${PARAMETERS}&query=${encodeURIComponent(source.target)}`,
            headers: { Authorization: "Bearer " + token },
            redirects: 0
        };
    },

    *read(body, context) {
        const out = new Collector(context);
        const { data, includes } = JSON.parse(body) as Answer;
        const users = new Map((includes?.users || []).map((u) => [u.id, u]));
        const media = new Map((includes?.media || []).map((m) => [m.media_key, m]));

        for (const tweet of Array.isArray(data) ? data : []) {
            const user = users.get(tweet.author_id), handle = String(user?.username || "");
            if (!/^\d+$/.test(String(tweet.id)) || !/^\w+$/.test(handle)) continue;

            const metrics = tweet.public_metrics || {};
            out.add({
                id: "x:" + tweet.id,
                title: tidy(decodeEntities(String(tweet.text || "")), 900, true),
                time: Date.parse(String(tweet.created_at)),
                url: `https://x.com/${handle}/status/${tweet.id}`,
                author: tidy(String(user?.name || handle), 60),
                handle: "@" + handle,
                likes: amount(metrics.like_count),
                replies: amount(metrics.reply_count),
                views: amount(metrics.impression_count),
                ...mediaOf((tweet.attachments?.media_keys || []).map((key) => media.get(key)).find(Boolean))
            });
            yield;
        }
        return out.finish();
    }
};
