/* Writing, changing and reading messages */

import type { Hit, Media, MediaKind, Message, Quote } from "../../protocol/types.ts";
import type { Session } from "../session.ts";
import type { NewEntry, Room } from "../state.ts";
import { DOWNLOAD, LIMITS, REACTIONS, pack } from "../../protocol/wire.ts";
import { clean, isId, isInt, isRecord, refuse, type Fields } from "../checks.ts";

/* How long a search can take, and how many messages it gives */
const SEARCH_MS = 60;
const HITS_EVERYWHERE = 40;
const HITS_IN_CHAT = 200;

/* { chat, cid, kind, text, reply?: seq, fwd?: { chat, seq }, media? } */
export function send(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room, seat } = session.chat(o.chat);
    const cid = isId(o.cid) ? o.cid : refuse("bad", "a message needs an id");

    /* Sent again after a connection that was lost: it's there already */
    const known = room.known.get(me.id + ":" + cid);
    if (known) {
        session.send({ t: "ack", chat: room.id, cid, m: hub.state.message(room, known)! });
        return;
    }

    session.limit(session.posts.take(hub.now()));
    if (room.kind == "channel" && seat.role != "owner") {
        refuse("role", "only its owner writes in a channel");
    }
    if (room.messages.length >= LIMITS.messages) {
        refuse("full", "this chat is full");
    }

    const text = clean(o.text, LIMITS.text, true);
    const entry: NewEntry = { cid, from: me.id, at: hub.now(), kind: "text", text };
    if (isRecord(o.fwd)) {
        Object.assign(entry, forwarded(session, o.fwd));
    } else if (o.kind === "photo" || o.kind === "voice") {
        entry.kind = o.kind;
        entry.media = checkMedia(session, o.kind, isRecord(o.media) ? o.media : {});
    } else if (!text) {
        refuse("empty", "there is nothing in this message");
    }
    const reply = quote(session, room, o.reply);
    if (reply) {
        entry.reply = reply;
    }

    const message = hub.post(room, entry, session);
    session.send({ t: "ack", chat: room.id, cid, m: message });
}

function forwarded(session: Session, o: Fields): Partial<NewEntry> {
    const { room } = session.chat(o.chat);
    const source = session.message(room, o.seq);
    if (source.kind == "service") {
        refuse("bad", "this can't be forwarded");
    }
    const author = session.hub.state.users.get(source.from);
    const from = room.kind == "channel" ? room.title : author ? author.nick : "?";
    return { kind: source.kind, text: source.text, media: source.media, fwd: source.fwd || { from } };
}

/* What a client says of a file, checked: only one it can open, and nothing else than what is known */
function checkMedia(session: Session, kind: MediaKind, o: Fields): Media {
    const { state } = session.hub;
    const file = typeof o.id == "string" ? state.files.get(o.id) : undefined;
    if (!file || !state.canOpen(file, session.me)) {
        refuse("media", "this file isn't there");
    }
    if (file.mime.startsWith("audio/") != (kind == "voice")) {
        refuse("media", "not the right kind of file");
    }

    const media: Media = { id: file.id, size: file.size, mime: file.mime };
    if (kind == "photo") {
        media.w = isInt(o.w, 1, 20000) ? o.w : 1;
        media.h = isInt(o.h, 1, 20000) ? o.h : 1;
        if (typeof o.thumb == "string" && /^[0-9a-f]{96}$/.test(o.thumb)) {
            media.thumb = o.thumb;
        }
    } else {
        media.dur = typeof o.dur == "number" && o.dur > 0 && o.dur < 3600 ? Math.round(o.dur * 100) / 100 : 0;
        media.wave = typeof o.wave == "string" && /^[0-9a-v]{1,64}$/.test(o.wave) ? o.wave : "0";
    }
    return media;
}

/* One that was deleted meanwhile isn't quoted, and the message goes without it */
function quote(session: Session, room: Room, seq: unknown): Quote | null {
    const m = isInt(seq, 1, 1e9) ? session.hub.state.message(room, seq) : null;
    if (!m || m.kind == "deleted" || m.kind == "service") {
        return null;
    }
    return { seq: m.seq, from: m.from, kind: m.kind, text: clean(m.text, 90) };
}

export function edit(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room } = session.chat(o.chat);
    const message = session.message(room, o.seq);
    const text = clean(o.text, LIMITS.text, true);

    if (message.from != me.id || message.fwd || message.kind == "service") {
        refuse("role", "this message isn't yours");
    }
    if (!text && message.kind == "text") {
        refuse("empty", "there is nothing in this message");
    }
    if (text != message.text) {
        hub.commit({ op: "edit", c: room.id, seq: message.seq, text, at: hub.now() });
        update(session, room, message.seq);
    }
}

export function remove(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room, seat } = session.chat(o.chat);
    const message = session.message(room, o.seq);

    if (message.from != me.id && seat.role != "owner") {
        refuse("role", "this message isn't yours");
    }
    const pinned = room.pins.includes(message.seq);
    hub.commit({ op: "del", c: room.id, seq: message.seq });
    update(session, room, message.seq);
    if (pinned) {
        hub.tell(room, { t: "pins", chat: room.id, pins: room.pins });
    }
}

export function react(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room } = session.chat(o.chat);
    const message = session.message(room, o.seq);
    const e = typeof o.e == "string" && (o.e == "" || REACTIONS.includes(o.e)) ? o.e : refuse("bad", "not a reaction");

    if (message.kind == "service") {
        refuse("bad", "nothing to react to");
    }
    if (!e || !message.re?.[e]?.includes(me.id)) {
        hub.commit({ op: "re", c: room.id, seq: message.seq, u: me.id, e });
        update(session, room, message.seq, e);
    }
}

function update(session: Session, room: Room, seq: number, e?: string): void {
    const m = session.hub.state.message(room, seq)!;
    session.hub.tell(room, { t: "upd", chat: room.id, m, by: session.me.id, e });
}

export function pin(session: Session, o: Fields): void {
    const { hub } = session;
    const { room, seat } = session.chat(o.chat);
    const { seq } = session.message(room, o.seq);

    if (room.kind != "direct" && seat.role != "owner") {
        refuse("role", "only its owner pins in this chat");
    }
    hub.commit({ op: "pin", c: room.id, seq, on: !!o.on });
    hub.tell(room, { t: "pins", chat: room.id, pins: room.pins });
}

/* { from, to }: a part of the history */
export function range(session: Session, o: Fields): void {
    const { state } = session.hub;
    const { room } = session.chat(o.chat);
    const from = isInt(o.from, 1, 1e9) ? o.from : 0;

    if (!from || !isInt(o.to, from, from + LIMITS.range - 1)) {
        refuse("bad", "not a range");
    }
    session.send({ t: "range", chat: room.id, from, to: o.to, msgs: state.slice(room, from, o.to) });
}

/* { text, chat? }: the newest messages first, as far as a few dozen ms go */
export function search(session: Session, o: Fields): void {
    const { hub, me } = session;
    const text = clean(o.text, 60).toLowerCase();
    const inside = o.chat !== undefined;
    const rooms = inside ? [session.chat(o.chat).room] : [...me.chats].map((id) => hub.state.chats.get(id)!);
    const max = inside ? HITS_IN_CHAT : HITS_EVERYWHERE;
    const end = hub.now() + SEARCH_MS;
    const hits: Hit[] = [];
    let more = false;

    for (const room of text.length >= 2 ? rooms : []) {
        let found = 0;
        for (let seq = hub.state.last(room); seq >= 1; seq--) {
            const m = hub.state.message(room, seq)!;
            if (isSaid(m) && m.text.toLowerCase().includes(text)) {
                hits.push({ chat: room.id, m });
                found++;
            }
            if (found >= max || ((seq & 1023) == 0 && hub.now() > end)) {
                more = seq > 1;
                break;
            }
        }
    }
    hits.sort((a, b) => b.m.at - a.m.at);
    session.send({ t: "found", q: isInt(o.q, 0, 1e9) ? o.q : 0, hits: hits.slice(0, max), more });
}

const isSaid = (m: Message): boolean => m.kind != "deleted" && m.kind != "service";

/* { id, off }: a part of a file. A client asks for the next one when it has this one: a slow one asks slowly */
export function getFile(session: Session, o: Fields): void {
    const { state, store } = session.hub;
    const file = typeof o.id == "string" ? state.files.get(o.id) : undefined;
    if (!file || !state.canOpen(file, session.me)) {
        refuse("media", "this file isn't there");
    }
    const off = isInt(o.off, 0, file.size - 1) ? o.off : refuse("bad", "not in the file");
    const bytes = store.readFile(file.id, off, Math.min(LIMITS.chunk, file.size - off));
    if (!bytes) {
        refuse("media", "this file isn't there");
    }
    session.raw(pack(DOWNLOAD, { id: file.id, off, total: file.size }, new Uint8Array(bytes)));
}
