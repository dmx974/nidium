/*
    The devices of the accounts. One that is connected asks for a code, shows it (a QR code, or eight characters to type),
    and the new one gives it back for a secret of its own: the code is good once, for two minutes, and an account has one
    at a time. A device that is taken away is disconnected, and its secret opens nothing anymore.
*/

import type { Device } from "../protocol/types.ts";
import type { Hub } from "./hub.ts";
import type { Session } from "./session.ts";
import type { LinkedDevice, User } from "./state.ts";
import { LIMITS } from "../protocol/wire.ts";
import { Bucket, clean, refuse } from "./checks.ts";

const CODE_MS = 120000;
/* Without the ones that look like others: 0 and O, 1 and I, 5 and S, 2 and Z... Eight of them are 36 bits */
const LETTERS = "ABCDEFGHJKLMNPQRTUVWXY34";
const LENGTH = 8;

interface Invitation { user: User; until: number }

export class Links {
    private readonly codes = new Map<string, Invitation>();
    /* For the whole server: nobody finds a code by trying */
    private readonly tries = new Bucket(0.2, 12);

    constructor(private readonly hub: Hub) {}

    invite(user: User): { code: string; until: number } {
        if (user.devices.size >= LIMITS.devices) {
            refuse("full", `an account has ${LIMITS.devices} devices at most`);
        }
        const now = this.hub.now(), until = now + CODE_MS;
        for (const [code, invitation] of this.codes) {
            if (invitation.user === user || invitation.until < now) {
                this.codes.delete(code);
            }
        }
        const code = codeFrom(this.hub.random());
        this.codes.set(code, { user, until });
        return { code, until };
    }

    /* The account and the new device, for a code that is good */
    accept(session: Session, text: unknown, name: unknown): { user: User; device: LinkedDevice } {
        const { hub } = this;
        session.limit(this.tries.take(hub.now()));
        const code = clean(text, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
        const invitation = this.codes.get(code);
        if (!invitation || invitation.until < hub.now()) {
            refuse("code", "this code isn't good anymore: ask for another one");
        }
        const { user } = invitation;
        if (user.devices.size >= LIMITS.devices) {
            refuse("full", `an account has ${LIMITS.devices} devices at most`);
        }
        const device = { id: hub.random(), name: deviceName(name), token: hub.random(), at: hub.now() };
        hub.commit({ op: "link", u: user.id, d: device });
        this.codes.delete(code);
        hub.send(user, { t: "relinked", device: device.name, on: true });
        return { user, device };
    }

    remove(user: User, id: unknown): void {
        const device = typeof id == "string" ? user.devices.get(id) : undefined;
        if (!device) {
            refuse("gone", "this device isn't linked anymore");
        }
        this.hub.commit({ op: "unlink", u: user.id, id: device.id });
        for (const session of [...user.online]) {
            if (session.device == device.id) {
                session.end();
            }
        }
        this.hub.send(user, { t: "relinked", device: device.name, on: false });
    }

    list(session: Session): Device[] {
        const { me } = session;
        const on = new Set([...me.online].map((other) => other.device));
        return [...me.devices.values()]
            .map(({ id, name, at }) => ({ id, name, at, on: on.has(id), isThis: id == session.device }))
            .sort((a, b) => Number(b.isThis) - Number(a.isThis) || b.at - a.at);
    }
}

export const deviceName = (name: unknown): string => clean(name, LIMITS.device) || "A device";

/* |random| is 32 hexadecimal digits nobody can guess: four of them for a letter */
function codeFrom(random: string): string {
    const digits = random.replace(/[^0-9a-f]/g, "").padEnd(LENGTH * 4, "0");
    return Array.from({ length: LENGTH }, (_, i) => LETTERS[parseInt(digits.slice(i * 4, i * 4 + 4), 16) % LETTERS.length]).join("");
}
