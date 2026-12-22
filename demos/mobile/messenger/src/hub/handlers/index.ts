/* What a client can ask, by the |t| of its request */

import type { Fields } from "../checks.ts";
import type { Session } from "../session.ts";
import * as chats from "./chats.ts";
import * as messages from "./messages.ts";
import * as people from "./people.ts";

export type Handler = (session: Session, request: Fields) => void;

export const handlers: Record<string, Handler> = {
    ping: people.ping,
    hello: people.hello,
    link: people.link,
    pair: people.pair,
    devices: people.devices,
    unlink: people.unlink,
    who: people.who,
    profile: people.profile,

    create: chats.create,
    join: chats.join,
    invite: chats.invite,
    leave: chats.leave,
    flag: chats.flag,
    mark: chats.mark,
    typing: chats.typing,

    send: messages.send,
    edit: messages.edit,
    del: messages.remove,
    react: messages.react,
    pin: messages.pin,
    range: messages.range,
    search: messages.search,
    get: messages.getFile
};
