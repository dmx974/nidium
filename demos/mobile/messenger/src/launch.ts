/* What the command line says, and where the application keeps what it knows */

import DB from "DB";
import type { KeyValue } from "./net/shelf.ts";

const option = (name: string): string => {
    const start = `--${name}=`;
    return (process.argv as string[]).find((arg) => arg.startsWith(start))?.slice(start.length) || "";
};

export const launch = {
    /* Another person on the same machine: each profile has its own storage */
    profile: option("profile").replace(/[^\w-]/g, "").slice(0, 20),
    nick: option("nick"),
    server: option("server"),
    isTest: (process.argv as string[]).includes("--selftest")
};

/* A second window of the same profile, and the tests, keep nothing */
export function openStorage(): KeyValue {
    if (!launch.isTest) {
        try {
            return new DB("private://tern" + (launch.profile && "-" + launch.profile)) as KeyValue;
        } catch (e) {
            console.error("[tern] another window has this profile open, this one keeps nothing (--profile=<name> gives it its own)");
        }
    }
    return new Map<string, string | ArrayBuffer>();
}
