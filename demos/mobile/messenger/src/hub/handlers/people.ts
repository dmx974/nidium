/* Accounts: a nickname, and the secret its first client was given */

import type { Session } from "../session.ts";
import type { User } from "../state.ts";
import { LIMITS, VERSION } from "../../protocol/wire.ts";
import { clean, cleanNick, isInt, isRecord, refuse, type Fields } from "../checks.ts";

export function ping(session: Session, o: Fields): void {
    session.send({ t: "pong", q: isInt(o.q, 0, 1e9) ? o.q : undefined, now: session.hub.now() });
}

/* { nick, token?, color, have: { chat: rev } } */
export function hello(session: Session, o: Fields): void {
    const { hub } = session;
    if (session.user) {
        refuse("bad", "hello was said");
    }
    if (o.v !== VERSION) {
        refuse("version", "this server speaks version " + VERSION);
    }
    const nick = cleanNick(o.nick) || refuse("nick", `a nickname has 2 to ${LIMITS.nick} letters or numbers`);
    const known = hub.state.nicks.get(nick.toLowerCase());
    const user = known ? signIn(known, o.token) : signUp(session, nick, o.color);

    session.user = user;
    if (!known) {
        hub.onuser?.(user);
    }
    welcome(session, user, isRecord(o.have) ? o.have : {});

    /* From here what is new comes by itself */
    const first = !user.online.size;
    user.online.add(session);
    session.send({ t: "ready" });
    if (first) {
        hub.presence(user);
    }
}

function signIn(user: User, token: unknown): User {
    if (user.bot || token !== user.token) {
        refuse("taken", "this nickname is taken");
    }
    if (user.online.size >= LIMITS.sessions) {
        refuse("many", "too many connections");
    }
    return user;
}

function signUp(session: Session, nick: string, color: unknown): User {
    const { hub } = session;
    if (hub.state.users.size >= LIMITS.users) {
        refuse("full", "this server has all the people it takes");
    }
    session.limit(session.names.take(hub.now()));
    return hub.createUser(nick, { color: isInt(color, 0, 7) ? color : 0 });
}

/* Who they know, then each of their chats with what changed since the last time */
function welcome(session: Session, user: User, have: Fields): void {
    const { state } = session.hub;
    session.send({
        t: "welcome",
        v: VERSION,
        me: state.person(user),
        token: user.token,
        now: session.hub.now(),
        people: [...session.hub.acquaintances(user)].map((p) => state.person(p)),
        chats: [...user.chats]
    });
    for (const id of user.chats) {
        const room = state.chats.get(id)!;
        const rev = Object.prototype.hasOwnProperty.call(have, id) ? have[id] : -1;
        session.send({ t: "chat", chat: state.info(room, room.members.get(user.id)!), ...state.changes(room, rev) });
    }
}

/* People and open channels by name */
export function who(session: Session, o: Fields): void {
    const { state } = session.hub;
    const { me } = session;
    const text = clean(o.text, LIMITS.title).toLowerCase();
    const people = [...state.users.values()]
        .filter((u) => u !== me && u.nick.toLowerCase().includes(text))
        .slice(0, 60)
        .map((u) => state.person(u));
    const chats = [...state.chats.values()]
        .filter((c) => c.open && !c.members.has(me.id) && c.title.toLowerCase().includes(text))
        .slice(0, 20)
        .map(({ id, title, color, about, members }) => ({ id, title, color, about, count: members.size }));

    session.send({ t: "who", q: isInt(o.q, 0, 1e9) ? o.q : 0, people, chats });
}

/* { color?, about? } */
export function profile(session: Session, o: Fields): void {
    const { hub, me } = session;
    const about = o.about === undefined ? me.about : clean(o.about, LIMITS.about);
    hub.commit({ op: "user", u: { id: me.id, color: isInt(o.color, 0, 7) ? o.color : me.color, about } });

    const people = [hub.state.person(me)];
    for (const user of hub.acquaintances(me)) {
        hub.send(user, { t: "people", people });
    }
}
