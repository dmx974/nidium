/*
    What travels between the server and the application, as types. The texts are JSON, one object per frame, named by
    its |t|; the files are binary frames (wire.ts).
*/

export type ChatKind = "direct" | "group" | "channel";
export type MediaKind = "photo" | "voice";
export type MessageKind = "text" | MediaKind | "service" | "deleted";
export type Role = "owner" | "member";
/* What somebody is doing in a chat; "" when they stopped */
export type Activity = "text" | MediaKind | "";

export interface Media {
    id: string;
    size: number;
    mime: string;
    /* A picture: its size in pixels, and 16 colors (4 by 4) to show before it is there */
    w?: number;
    h?: number;
    thumb?: string;
    /* A voice: its seconds, and its loudness, one character (0 to v) per bar */
    dur?: number;
    wave?: string;
}

export interface Quote {
    seq: number;
    from: string;
    kind: MessageKind;
    text: string;
}

export interface Message {
    /* Its number in the chat (1, 2, 3... without holes), and the number of the last change of the chat it had */
    seq: number;
    rev: number;
    /* The id its author gave it: how a message that is sent twice is found */
    cid?: string;
    from: string;
    at: number;
    kind: MessageKind;
    text: string;
    edited?: number;
    media?: Media;
    reply?: Quote;
    fwd?: { from: string };
    /* Who reacted, by emoji */
    re?: Record<string, string[]>;
}

export interface Member {
    u: string;
    role: Role;
    /* The last message they read, and the last one one of their devices received */
    read: number;
    got: number;
}

export interface Person {
    id: string;
    nick: string;
    color: number;
    about: string;
    bot: boolean;
    on: boolean;
    seen: number;
}

/* How somebody keeps a chat: at the top (since when), silent, out of the way */
export interface ChatFlags {
    pin: number;
    mute: boolean;
    arch: boolean;
}

/* A chat as one of its members sees it */
export interface ChatInfo extends ChatFlags {
    id: string;
    kind: ChatKind;
    title: string;
    about: string;
    color: number;
    owner?: string;
    /* How many of its first messages are generated, not stored */
    gen: number;
    open: boolean;
    members: Member[];
    pins: number[];
    rev: number;
    last: number;
    read: number;
    unread: number;
}

/* A channel somebody can join */
export interface OpenChat {
    id: string;
    title: string;
    color: number;
    about: string;
    count: number;
}

export interface Hit {
    chat: string;
    m: Message;
}

/* A phone or a computer an account is used on */
export interface Device {
    id: string;
    name: string;
    /* When it was linked */
    at: number;
    on: boolean;
    /* The one that asks */
    isThis: boolean;
}

/* {{{ From the application */

export interface NewMessage {
    chat: string;
    cid: string;
    kind: MessageKind;
    text: string;
    reply?: number;
    fwd?: { chat: string; seq: number };
    media?: Partial<Media>;
}

/* The ones that have an answer; the answer has the same |q| */
export type Question =
    | { t: "create"; kind: ChatKind; title?: string; color?: number; members: string[] }
    | { t: "join"; chat: string }
    | { t: "who"; text: string }
    | { t: "search"; text: string; chat?: string }
    /* A code another device signs in with, once */
    | { t: "pair" }
    | { t: "devices" };

export type Request =
    | { t: "hello"; v: number; nick: string; token?: string; device?: string; color: number; have: Record<string, number> }
    /* A new device: the code another one shows, for the nickname and a secret of its own */
    | { t: "link"; v: number; code: string; device: string }
    | { t: "unlink"; id: string }
    | { t: "ping" }
    | ({ t: "send" } & NewMessage)
    | { t: "edit"; chat: string; seq: number; text: string }
    | { t: "del"; chat: string; seq: number }
    | { t: "react"; chat: string; seq: number; e: string }
    | { t: "pin"; chat: string; seq: number; on: boolean }
    | { t: "mark"; chat: string; read: number; got: number }
    | { t: "typing"; chat: string; what: Activity }
    | { t: "flag"; chat: string; pin?: boolean; mute?: boolean; arch?: boolean }
    | { t: "range"; chat: string; from: number; to: number }
    | { t: "get"; id: string; off: number }
    | { t: "invite"; chat: string; user: string }
    | { t: "leave"; chat: string }
    | { t: "profile"; color?: number; about?: string }
    | (Question & { q: number });

/* }}} */
/* {{{ From the server */

export interface Welcome { t: "welcome"; v: number; me: Person; token: string; now: number; people: Person[]; chats: string[] }
export interface ChatNews { t: "chat"; chat: ChatInfo; people?: Person[]; msgs: Message[]; reset: boolean }
export interface Marks { t: "marks"; chat: string; user: string; read: number; got: number; unread?: number }
export interface Update { t: "upd"; chat: string; m: Message; by?: string; e?: string }
export interface Uploaded { t: "up"; up: string; off?: number; code?: string; text?: string; id?: string; size?: number; mime?: string }
export interface Refusal { t: "err"; code: string; text: string; wait?: number; cid?: string; q?: number; of?: string }
export interface Created { t: "created"; q: number; chat: string }
export interface Found { t: "found"; q: number; hits: Hit[]; more: boolean }
export interface Known { t: "who"; q: number; people: Person[]; chats: OpenChat[] }

/* |until| is on the clock of the server. No address: it only listens to its own machine */
export interface PairCode { t: "pair"; q: number; code: string; until: number; addresses: string[] }
export interface Devices { t: "devices"; q: number; devices: Device[] }

export type Answer = Created | Found | Known | PairCode | Devices;

export type ServerEvent =
    | Welcome
    | ChatNews
    | { t: "ready" }
    | { t: "linked"; nick: string; token: string }
    /* A device was linked to this account, or taken away */
    | { t: "relinked"; device: string; on: boolean }
    | { t: "msg"; chat: string; m: Message }
    | { t: "ack"; chat: string; cid: string; m: Message }
    | Update
    | Uploaded
    | Refusal
    | Marks
    | { t: "range"; chat: string; from: number; to: number; msgs: Message[] }
    | { t: "typing"; chat: string; user: string; what: Activity }
    | { t: "pins"; chat: string; pins: number[] }
    | ({ t: "flags"; chat: string } & ChatFlags)
    | { t: "presence"; user: string; on: boolean; seen: number }
    | { t: "people"; people: Person[] }
    | { t: "left"; chat: string }
    | { t: "pong"; q?: number; now: number }
    | Answer;

/* }}} */
