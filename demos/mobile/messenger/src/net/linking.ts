/*
    What a device shows for another one to be linked, and what the other one does of it. The text of the QR code is a link
    that opens the application: nidium://tern/link?s=<address of the server>&c=<code>. An address and a code can be typed too.
*/

import { VERSION } from "../protocol/wire.ts";
import type { ServerEvent } from "../protocol/types.ts";
import type { KeyValue } from "./shelf.ts";
import { Shelf } from "./shelf.ts";
import { connectSocket, type Connect, type Transport } from "./transport.ts";

export const LINK = "nidium://tern/link";
export const DEFAULT_SERVER = "127.0.0.1:9311";

const MOST = 4;
/* Each address of a server that has several */
const TRY_MS = 5000;
const ADDRESS = /^[\w.-]{1,253}(:\d{1,5})?$/;

/* A server has an address on each of its networks: the new device may only reach one */
export interface Invitation { servers: string[]; code: string }

export function urlOf(server: string): string {
    const address = (server.trim() || DEFAULT_SERVER).replace(/\/+$/, "");
    return /^wss?:\/\//.test(address) ? address + "/" : `ws://${address}/`;
}

/* Where the client keeps what it knows of an account */
export const shelfOf = (store: KeyValue, url: string, nick: string): Shelf => new Shelf(store, `${url}|${nick.toLowerCase()}|`);

export const linkOf = ({ servers, code }: Invitation): string => `${LINK}?s=${servers.slice(0, MOST).join(",")}&c=${code}`;

/* null when it isn't one of ours: a link can come from anywhere */
export function readLink(text: string): Invitation | null {
    if (!text.trim().startsWith(LINK + "?")) {
        return null;
    }
    const fields = new URLSearchParams(text.trim().slice(LINK.length + 1));
    const servers = (fields.get("s") || "").split(",").slice(0, MOST), code = fields.get("c") || "";
    return servers.every((server) => ADDRESS.test(server)) && /^[A-Z0-9]{8}$/.test(code) ? { servers, code } : null;
}

/* Eight characters, as they are read: ABCD-EFGH */
export const spelled = (code: string): string => code.slice(0, 4) + "-" + code.slice(4);

/* What the server answered: another address wouldn't answer anything else */
class Answered extends Error {}

/*
    Gives the code to the server, at the first of its addresses that answers. The secret it gives for it is kept, and the
    client says hello with it.
*/
export async function linkDevice(
    { servers, code }: Invitation, device: string, store: KeyValue, connect: Connect = connectSocket
): Promise<{ server: string; nick: string }> {
    let why = new Error("No address to connect to");
    for (const server of servers) {
        try {
            const { nick, token } = await askSecret(server, code, device, connect);
            shelfOf(store, urlOf(server), nick).write("me", { me: null, token, people: [], chats: [] });
            return { server, nick };
        } catch (e) {
            why = e as Error;
            if (e instanceof Answered) {
                break;
            }
        }
    }
    throw why;
}

function askSecret(server: string, code: string, device: string, connect: Connect): Promise<{ nick: string; token: string }> {
    return new Promise((resolve, reject) => {
        let transport: Transport | null = null, isOver = false;
        const end = (then: () => void): void => {
            if (!isOver) {
                isOver = true;
                clearTimeout(timer);
                transport?.close();
                then();
            }
        };
        const timer = setTimeout(() => end(() => reject(new Error(`Nothing answers at ${server}`))), TRY_MS);

        transport = connect(urlOf(server), {
            open: () => transport?.send(JSON.stringify({ t: "link", v: VERSION, code, device })),
            message: (data) => {
                const event = typeof data == "string" ? JSON.parse(data) as ServerEvent : null;
                if (event?.t == "linked") {
                    end(() => resolve(event));
                } else if (event?.t == "err") {
                    end(() => reject(new Answered(event.text)));
                }
            },
            close: () => end(() => reject(new Error(`No server at ${server}`)))
        });
    });
}
