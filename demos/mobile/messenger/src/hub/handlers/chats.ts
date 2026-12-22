/* Making chats, joining and leaving them, and how each one keeps theirs */

import type { ChatFlags } from "../../protocol/types.ts";
import type { Session } from "../session.ts";
import type { Room, User } from "../state.ts";
import { LIMITS } from "../../protocol/wire.ts";
import { clean, isInt, refuse, type Fields } from "../checks.ts";

const questionOf = (o: Fields): number => (isInt(o.q, 0, 1e9) ? o.q : 0);

/* { kind, title?, color?, members: ids } */
export function create(session: Session, o: Fields): void {
    const { hub, me } = session;
    if (hub.state.chats.size >= LIMITS.chats) {
        refuse("full", "this server has all the chats it takes");
    }
    session.limit(session.posts.take(hub.now(), 3));

    const ids: unknown[] = Array.isArray(o.members) ? [...new Set(o.members.slice(0, LIMITS.members))] : [];
    const people = ids.map((id) => hub.state.users.get(String(id))).filter((u): u is User => !!u);
    let room: Room;

    if (o.kind == "direct") {
        room = openDirect(session, people[0] || refuse("user", "nobody has this name"));
    } else if (o.kind === "group" || o.kind === "channel") {
        const title = clean(o.title, LIMITS.title) || refuse("empty", "a name is missing");
        room = hub.createChat({
            kind: o.kind,
            title,
            color: isInt(o.color, 0, 7) ? o.color : 0,
            owner: me.id,
            open: o.kind == "channel",
            members: [{ u: me.id, role: "owner" }, ...people.filter((u) => u !== me).map((u) => ({ u: u.id }))]
        });
        hub.post(room, { from: me.id, kind: "service", text: `${me.nick} created the ${o.kind}` });
        hub.introduce(room);
    } else {
        refuse("bad", "not a kind of chat");
    }
    session.send({ t: "created", q: questionOf(o), chat: room.id });
}

function openDirect(session: Session, other: User): Room {
    const { hub, me } = session;
    const known = hub.state.direct(me, other);
    if (known) {
        return known;
    }
    const self = other === me;
    const members = self ? [{ u: me.id }] : [{ u: me.id }, { u: other.id }];
    const room = hub.createChat({ kind: "direct", title: "", self, members });
    hub.introduce(room);
    return room;
}

export function join(session: Session, o: Fields): void {
    const { hub, me } = session;
    const room = hub.state.chats.get(String(o.chat));
    if (!room || !room.open) {
        refuse("chat", "this chat isn't open");
    }
    if (room.members.size >= LIMITS.members) {
        refuse("full", "this chat is full");
    }
    hub.addMember(room, me, room.kind == "channel");
    session.send({ t: "created", q: questionOf(o), chat: room.id });
}

export function invite(session: Session, o: Fields): void {
    const { hub } = session;
    const { room, seat } = session.chat(o.chat);
    if (room.kind == "direct" || seat.role != "owner") {
        refuse("role", "only its owner invites in this chat");
    }
    if (room.members.size >= LIMITS.members) {
        refuse("full", "this chat is full");
    }
    hub.addMember(room, hub.state.users.get(String(o.user)) || refuse("user", "nobody has this name"));
}

export function leave(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room } = session.chat(o.chat);
    if (room.kind == "direct") {
        refuse("bad", "a direct chat is archived, not left");
    }
    hub.commit({ op: "leave", c: room.id, u: me.id });
    hub.post(room, { from: me.id, kind: "service", text: me.nick + " left" });
    hub.send(me, { t: "left", chat: room.id });
    hub.introduce(room);
}

/* { pin?, mute?, arch? }: at the top, silent, out of the way */
export function flag(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room, seat } = session.chat(o.chat);
    const f: Partial<ChatFlags> = {};
    if (o.pin !== undefined) f.pin = o.pin ? hub.now() : 0;
    if (o.mute !== undefined) f.mute = !!o.mute;
    if (o.arch !== undefined) f.arch = !!o.arch;

    hub.commit({ op: "flag", c: room.id, u: me.id, f });
    const { pin, mute, arch } = hub.state.info(room, seat);
    hub.send(me, { t: "flags", chat: room.id, pin, mute, arch });
}

/* { read, got }: numbers that only go up */
export function mark(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room, seat } = session.chat(o.chat);
    const last = hub.state.last(room);
    const read = isInt(o.read, 0, 1e9) ? Math.max(seat.read, Math.min(o.read, last)) : seat.read;
    const got = Math.max(seat.got, read, isInt(o.got, 0, 1e9) ? Math.min(o.got, last) : 0);

    if (read == seat.read && got == seat.got) {
        return;
    }
    hub.commit({ op: "mark", c: room.id, u: me.id, read, got });
    if (room.members.size <= 50) {
        hub.tell(room, { t: "marks", chat: room.id, user: me.id, read, got }, me);
    }
    /* What is read on one device is read on the others */
    hub.send(me, { t: "marks", chat: room.id, user: me.id, read, got, unread: hub.state.unread(room, seat) });
}

export function typing(session: Session, o: Fields): void {
    const { hub, me } = session;
    const { room, seat } = session.chat(o.chat);
    if (room.kind == "channel" && seat.role != "owner") {
        return;
    }
    if (session.trusted || !session.typing.take(hub.now())) {
        const what = o.what === "voice" || o.what === "photo" ? o.what : o.what ? "text" : "";
        hub.tell(room, { t: "typing", chat: room.id, user: me.id, what }, session);
    }
}
