/*
    nidium index.nml --selftest

    Drives the application as a person does, with fingers and keys, against the server and the bots of the demo mode. It
    keeps nothing, never opens a real microphone, and doesn't touch the settings of who runs it. The server and the
    clients have their own tests (tests/run.sh).
*/

import { useSession } from "../src/session.ts";
import { check, verdict } from "./checks.ts";
import { wait } from "./fingers.ts";
import * as chats from "./screens/chats.ts";
import * as files from "./screens/files.ts";
import * as history from "./screens/history.ts";
import * as messages from "./screens/messages.ts";
import * as sizes from "./screens/sizes.ts";

export async function run(): Promise<void> {
    const errors: string[] = [];
    (globalThis as { _onuncaught?: (error: unknown) => void })._onuncaught = (error) => {
        errors.push(String((error as Error)?.stack || error));
    };
    try {
        window._systemEvent("safearea", 62, 0, 34, 0);
        window.setSize(402, 874);
        await wait(400);
        for (const { steps } of [chats, messages, files, history, sizes]) {
            for (const step of steps) {
                await step();
            }
        }
    } catch (e) {
        errors.push((e as Error).stack || String(e));
    }
    check("no exception", !errors.length, errors.join("\n") || "");
    useSession().leave();
    console.log(verdict());
    window.quit();
}
