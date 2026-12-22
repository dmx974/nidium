/*
    The server of Tern.

        nidium-server server.ts [--port=9311] [--lan] [--host=127.0.0.1] [--data=<directory>] [--no-bots] [--quiet]

    It listens on this machine only unless --host says otherwise. There is no TLS, and an account is a nickname with a
    secret its first client was given: see the README before another machine can reach it.
*/

import OS from "OS";
import { startBots } from "./src/bots/index.ts";
import { postcard } from "./src/bots/postcard.ts";
import { Hub } from "./src/hub/hub.ts";
import type { Session } from "./src/hub/session.ts";
import { Disk, newName } from "./src/server/disk.ts";
import { readOptions } from "./src/server/options.ts";

const MAX_CLIENTS = 300;
const SWEEP_MS = 15000;

const options = readOptions(process.argv, __dirname);
const say = (text: string): void => {
    if (!options.quiet) {
        console.log("[tern] " + text);
    }
};

function openDisk(): Disk {
    try {
        return new Disk(options.data);
    } catch (e) {
        console.error("[tern] " + (e as Error).message);
        process.exit(1);
        throw e;
    }
}

const disk = openDisk();
const isLocal = /^(127\.|localhost$|::1$)/.test(options.host);
/* Where the other devices of the network find this server: asked each time, a laptop changes of network */
const addresses = (): string[] =>
    (isLocal ? [] : options.host == "0.0.0.0" ? OS.addresses() : [options.host]).map((host) => `${host}:${options.port}`);
const hub = new Hub({ store: disk, random: newName, addresses, log: (text) => console.error("[tern] " + text) });

const lines = disk.readLog();
if (lines.length) {
    const start = Date.now();
    const unreadable = hub.replay(lines);
    say(`history: ${hub.state.users.size} accounts, ${hub.state.chats.size} chats, ${lines.length} lines in `
        + `${Date.now() - start} ms` + (unreadable ? `, ${unreadable} that can't be read were left out` : ""));
}
disk.removeOrphans((id) => hub.state.files.has(id));

const server = new WebSocketServer(`ws://${options.host}:${options.port}/`, options.port);
const sessions = new Map<WebSocketServerClient, Session>();

server.onopen = (client) => {
    if (sessions.size >= MAX_CLIENTS) {
        client.close();
        return;
    }
    sessions.set(client, hub.connect({ send: (data) => void client.send(data), close: () => client.close() }));
};
server.onmessage = (client, event) => sessions.get(client)?.receive(event.data);
server.onclose = (client) => {
    sessions.get(client)?.close();
    sessions.delete(client);
};
/* Another program that finds this port gets a line, and nothing of what is here */
server.onrequest = () => "Tern: this port speaks WebSocket.\n";
setInterval(() => hub.sweep(), SWEEP_MS);

if (options.bots) {
    startBots(hub, { paint: () => postcard(Math.floor(Math.random() * 1e6)) });
}

const reach = isLocal
    ? "(this machine only)" : "(without TLS: whoever is on this network can read it)";
say(`listening on ws://${options.host}:${options.port} ${reach}`);
addresses().forEach((address) => say("the other devices of this network connect to " + address));
say("open index.nml, and more of them with --profile=<name> to talk to yourself. Ctrl+C stops the server");
