/* Bluesky: the public API, which needs no key. The posts of an account, with their pictures and videos */

import { link, picture } from "./address.ts";
import { amount, Collector } from "./collector.ts";
import type { Draft } from "./collector.ts";
import { tidy } from "./text.ts";
import type { Provider, VideoFile } from "./types.ts";

/* What is read of an answer. All of it can be missing, or something else */
interface Size { width?: number; height?: number }

interface Embed {
    playlist?: string;
    thumbnail?: string;
    aspectRatio?: Size;
    images?: Array<{ fullsize?: string; thumb?: string; alt?: string; aspectRatio?: Size }>;
    external?: { uri?: string; title?: string; thumb?: string };
    /* A post that quotes another: its own pictures */
    media?: Embed;
}

interface Post {
    uri?: string;
    author?: { handle?: string; displayName?: string };
    record?: { text?: string; createdAt?: string };
    embed?: Embed;
    likeCount?: number;
    replyCount?: number;
}

interface Answer {
    /* |reason|: it's the post of someone else, shown again */
    feed?: Array<{ post?: Post; reason?: unknown }>;
}

function shape(size: Size | undefined): number | undefined {
    return size?.width && size.height ? size.width / size.height : undefined;
}

/* The address a post ends with is the one its picture and its "Open" button lead to */
const LAST_ADDRESS = /\s*https?:\/\/\S+$/;

type Media = Pick<Draft, "image" | "ratio" | "alt"> & { video?: VideoFile; about?: string };

function mediaOf(embed: Embed): Media {
    const first = embed.images?.[0];
    const url = link(embed.playlist);

    if (url) return { image: picture(embed.thumbnail), ratio: shape(embed.aspectRatio), video: { type: "hls", url } };
    if (first) return { image: picture(first.fullsize || first.thumb), ratio: shape(first.aspectRatio), alt: tidy(String(first.alt || ""), 300) };
    if (embed.external) return { image: picture(embed.external.thumb), about: tidy(String(embed.external.title || ""), 200) };
    return {};
}

export const bluesky: Provider = {
    label: "Bluesky",
    minutes: 5,

    request: (source) => ({
        url: "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?limit=25&filter=posts_no_replies&actor="
            + encodeURIComponent(source.target)
    }),

    *read(body, context) {
        const out = new Collector(context);
        const { feed } = JSON.parse(body) as Answer;

        for (const { post, reason } of Array.isArray(feed) ? feed : []) {
            const handle = String(post?.author?.handle || ""), key = String(post?.uri || "").split("/").pop() || "";
            if (!post || reason || !/^[\w.-]+$/.test(handle) || !/^[\w-]+$/.test(key)) continue;

            const { about, ...media } = mediaOf(post.embed?.media || post.embed || {});
            const words = tidy(String(post.record?.text || ""), 900, true).replace(LAST_ADDRESS, "");
            out.add({
                id: "bs:" + key,
                /* A post has no title: it's what it says, else what it links to */
                title: words || about || media.alt || "",
                text: words ? about : undefined,
                time: Date.parse(String(post.record?.createdAt)),
                url: `https://bsky.app/profile/${handle}/post/${key}`,
                author: tidy(String(post.author?.displayName || handle), 60),
                handle: "@" + handle,
                likes: amount(post.likeCount),
                replies: amount(post.replyCount),
                ...media
            });
            yield;
        }
        return out.finish();
    }
};
