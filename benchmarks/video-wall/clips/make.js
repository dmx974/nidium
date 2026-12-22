/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The clips of the wall: node video-wall/clips/make.js writes mp4/<number>.mp4 next to it, the ones that
    are missing. Chrome draws and encodes them, in a window nobody sees: nothing else is needed.
*/

import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { WORK, chromePath } from "../../programs.js";
import { CLIPS } from "../shared/clip.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const WALL = dirname(HERE);
const OUT = join(HERE, "mp4");
const PAGE = `<!DOCTYPE html><meta charset="utf-8"><script type="module" src="/clips/encode.js"></script>`;

const missing = Array.from({ length: CLIPS }, (_, clip) => clip).filter((clip) => !existsSync(join(OUT, `${clip}.mp4`)));
if (!missing.length) process.exit(0);

let ended;
const end = new Promise((resolve, reject) => { ended = { resolve, reject }; });

const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");

    if (request.method === "POST") {
        const clip = /^\/clip\/(\d+)$/.exec(pathname)?.[1];
        if (clip) {
            const file = join(OUT, `${clip}.mp4`);
            await pipeline(request, createWriteStream(`${file}.part`));
            renameSync(`${file}.part`, file);
            console.log(`clip ${Number(clip) + 1} of ${CLIPS}`);
        } else {
            let said = "";
            for await (const part of request) said += part;
            if (pathname === "/done") ended.resolve();
            else ended.reject(new Error(said));
        }
        response.end();
        return;
    }

    const file = resolve(WALL, "." + pathname);
    if (pathname === "/") {
        response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    } else if (file.startsWith(WALL + sep) && file.endsWith(".js") && existsSync(file)) {
        response.writeHead(200, { "content-type": "text/javascript" });
        createReadStream(file).pipe(response);
    } else {
        response.writeHead(404).end();
    }
});

mkdirSync(OUT, { recursive: true });
await new Promise((listening) => server.listen(0, "127.0.0.1", listening));

const chrome = spawn(chromePath(), [
    "--headless=new", `--user-data-dir=${join(WORK, "chrome-clips")}`, "--no-first-run", "--disable-extensions",
    `http://127.0.0.1:${server.address().port}/?clips=${missing.join()}`
], { stdio: "ignore" });
chrome.on("exit", () => ended.reject(new Error("Chrome ended before the clips were made")));

try {
    await end;
} finally {
    chrome.removeAllListeners("exit");
    chrome.kill();
    server.close();
    server.closeAllConnections();
}
