/* What every source gives, and what a kind of source is: the one interface the rest of the app knows */

export type Topic = "space" | "science" | "tech" | "climate" | "business" | "health" | "culture" | "sport" | "world";

export type SourceKind = "youtube" | "bluesky" | "x" | "articles" | "commons" | "telescope";

export interface VideoFile {
    /* "hls": a playlist and its segments. "file": one file, read by ranges */
    type: "hls" | "file";
    url: string;
    /* The same, smaller, for a slow network */
    low?: string;
    duration?: number;
    /* Its server limits how often it's asked: nothing is read before it's needed */
    sparing?: boolean;
}

export interface FeedItem {
    /* Unique among all the sources */
    id: string;
    /* The id of its source */
    source: string;
    origin: SourceKind;
    title: string;
    text?: string;
    time: number;
    /* The page of the item, opened in the browser of the system */
    url: string;
    image?: string;
    /* When |image| isn't there */
    imageAlt?: string;
    /* Width over height of the picture or of the video */
    ratio?: number;
    /* What plays here: a file under a free license, or the video of a post */
    video?: VideoFile;
    author: string;
    handle?: string;
    alt?: string;
    views?: number;
    likes?: number;
    replies?: number;
    license?: string;
    licenseUrl?: string;
    topics: Topic[];
}

export interface Source {
    id: string;
    name: string;
    kind: SourceKind;
    /* The channel, the account, the address or the words that are asked, according to the kind */
    target: string;
    topics?: Topic[];
    /* Off until someone turns it on */
    optional?: boolean;
    /* Added by hand */
    custom?: boolean;
}

export interface Request {
    url: string;
    headers?: Record<string, string>;
    /* Redirections that are followed: none for a request that has a secret */
    redirects?: number;
}

export interface ReadContext {
    source: Source;
    now: number;
    /* Items that are kept, the first ones of the answer */
    max: number;
}

export interface Provider {
    label: string;
    /* A source isn't asked again before */
    minutes: number;
    request(source: Source): Request;
    /* The answer of the server -> items, in small steps (see inSlices() in util/idle.ts) */
    read(body: string, context: ReadContext): Generator<void, FeedItem[]>;
}
