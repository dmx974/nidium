/* Somebody to talk to when one is alone. Each bot is an account of the hub with the "bot" mark */

import type { Hub } from "../hub/hub.ts";
import type { User } from "../hub/state.ts";
import type { Message } from "../protocol/types.ts";
import type { Postcard } from "./postcard.ts";
import { REACTIONS } from "../protocol/wire.ts";
import { Agent } from "./agent.ts";
import { buildHarbour, type Bots, type Harbour } from "./harbour.ts";
import * as lines from "./lines.ts";
import { hum, pick } from "./tune.ts";

export interface BotOptions {
    /* Paints a picture: a server and an application don't have the same means */
    paint(): Postcard | Promise<Postcard>;
    /* Whether they talk to each other while somebody is there */
    lively?: boolean;
}

const chance = (p: number): boolean => Math.random() < p;

/* Starts them, and returns what stops them */
export function startBots(hub: Hub, options: BotOptions): () => void {
    const { state } = hub;
    const bot = (nick: string, color: number, about: string): User =>
        state.nicks.get(nick.toLowerCase()) || hub.createUser(nick, { bot: true, color, about });
    const isDirect = (chat: string): boolean => state.chats.get(chat)?.kind == "direct";
    const isPerson = (m: Message): boolean => !state.users.get(m.from)?.bot;

    const bots: Bots = {
        marlow: bot("Marlow", 2, "Answers from a list of lines"),
        iris: bot("Iris", 1, "Paints a postcard for every message"),
        pico: bot("Pico", 4, "Answers with a hummed tune"),
        echo: bot("Echo", 5, "Repeats what it hears")
    };
    const crew = ["Wren", "Odile", "Tomas", "Ines", "Kofi"].map((nick, i) =>
        bot(nick, (i * 3 + 1) % 8, "Generated crew of the Long Haul"));
    const harbour = buildHarbour(hub, bots, crew);

    /* {{{ What each one does with what it hears */

    const marlow = new Agent(hub, bots.marlow, (chat, m) => {
        const text = m.text.toLowerCase();
        if (isDirect(chat)) {
            talk(chat, m, text);
        } else if (isPerson(m) && (text.includes("marlow") || chance(0.6))) {
            marlow.answer(chat, m, pick(lines.SMALL_TALK), chance(0.5) ? m.seq : undefined);
        }
    });

    function talk(chat: string, m: Message, text: string): void {
        const count = Math.min(200, Number(/^count (\d{1,3})/.exec(text)?.[1] || 0));
        if (count) {
            for (let i = 1; i <= count; i++) {
                setTimeout(() => marlow.send(chat, { text: i == count ? `That was ${count}.` : String(i) }), 500 + i * 60);
            }
        } else if (/^(hi|hello|hey|bonjour|salut|hola)\b/.test(text)) {
            marlow.answer(chat, m, "Hello! " + lines.HELP);
        } else if (/help|\?$/.test(text)) {
            marlow.answer(chat, m, lines.HELP);
        } else if (/^long/.test(text)) {
            marlow.answer(chat, m, lines.STORY);
        } else if (/^picture/.test(text)) {
            sendPicture(marlow, chat, m);
        } else {
            if (/react/.test(text) || chance(0.25)) {
                setTimeout(() => marlow.react(chat, m.seq, pick(REACTIONS)), 1200);
            }
            const line = m.kind == "photo" ? pick(lines.ABOUT_PICTURES)
                : m.kind == "voice" ? lines.ABOUT_VOICES : pick(lines.SMALL_TALK);
            marlow.answer(chat, m, line, chance(0.3) ? m.seq : undefined);
        }
    }

    const echo = new Agent(hub, bots.echo, (chat, m) => {
        if (isDirect(chat) && m.kind == "text") {
            echo.answer(chat, m, m.text);
        } else if (isDirect(chat)) {
            setTimeout(() => echo.send(chat, { fwd: { chat, seq: m.seq } }), 900);
        }
    });

    const iris = new Agent(hub, bots.iris, (chat, m) => {
        if (isDirect(chat) || (isPerson(m) && /iris|picture|photo/i.test(m.text))) {
            sendPicture(iris, chat, m);
        }
    });

    function sendPicture(who: Agent, chat: string, m: Message): void {
        who.begin(chat, m, "photo");
        setTimeout(async () => {
            const { bytes, w, h, thumb } = await options.paint();
            const id = await who.upload("photo", bytes);
            who.send(chat, { kind: "photo", text: chance(0.35) ? pick(lines.CAPTIONS) : "", media: { id, w, h, thumb } });
        }, 1100);
    }

    const pico = new Agent(hub, bots.pico, (chat, m) => {
        if (isDirect(chat) || (isPerson(m) && /pico|song|hum/i.test(m.text))) {
            pico.begin(chat, m, "voice");
            setTimeout(async () => {
                const { bytes, dur, wave } = await hum();
                const id = await pico.upload("voice", bytes);
                pico.send(chat, { kind: "voice", media: { id, dur, wave } });
            }, 900);
        }
    });

    /* }}} */

    hub.onuser = (user) => welcome(hub, user, bots, harbour);
    return options.lively === false ? () => {} : chatter(hub, { marlow, iris, pico, echo }, harbour);
}

/* A new account finds the chats of the harbour, something to read in them, and three bots that say hello */
function welcome(hub: Hub, user: User, bots: Bots, { group, notes, haul }: Harbour): void {
    for (const room of [haul, notes, group]) {
        hub.addMember(room, user, true);
        if (room !== haul) {
            hub.commit({ op: "flag", c: room.id, u: user.id, f: { read: Math.max(0, hub.state.last(room) - 3) } });
        }
    }
    const says = (from: User, texts: string[]): void => {
        const room = hub.createChat({ kind: "direct", title: "", members: [{ u: user.id }, { u: from.id }] });
        texts.forEach((text) => hub.post(room, { from: from.id, kind: "text", text }));
    };
    says(bots.pico, ["Send me anything, I'll hum something back 🎺"]);
    says(bots.iris, ["I'm Iris, a **bot** with a paintbox. Say anything and I paint a postcard"]);
    says(bots.marlow, [`Welcome aboard, ${user.nick}!`, "I'm Marlow, a **bot**. Say _hello_, or _help_"]);
}

/* The group lives while a person is there to see it */
function chatter(hub: Hub, agents: Record<lines.BotName, Agent>, { group, notes }: Harbour): () => void {
    let said = 0;

    function speak(): void {
        const seen = [...group.members.keys()].some((id) => {
            const user = hub.state.users.get(id);
            return user && !user.bot && user.online.size > 0;
        });
        if (seen) {
            const [who, text] = lines.CHATTER[said++ % lines.CHATTER.length];
            agents[who].begin(group.id, null, "text");
            setTimeout(() => agents[who].send(group.id, { text }), 1700);
            if (said % 9 == 0) {
                agents.marlow.send(notes.id, { text: lines.NOTES[said / 9 % lines.NOTES.length] });
            }
        }
        timer = setTimeout(speak, 14000 + Math.random() * 16000);
    }

    let timer = setTimeout(speak, 9000);
    return () => clearTimeout(timer);
}
