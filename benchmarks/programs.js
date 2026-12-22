/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The programs the versions run in, and the server of the pages of Chrome: what run.js and picture.js share */

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..");
export const WORK = join(HERE, ".work");

/* --name=value, or --name */
export const options = Object.fromEntries(process.argv.slice(2).map((arg) => {
    const [, name, value] = /^--([\w-]+)(?:=(.*))?$/.exec(arg) ?? [];
    if (!name) throw new Error(`${arg}: expected --name or --name=value`);
    return [name, value ?? true];
}));

/* {{{ The programs */

function firstOf(what, paths) {
    const found = paths.find((path) => path && existsSync(path));
    if (!found) throw new Error(`${what} wasn't found: ${paths.filter(Boolean).join(", ")}`);
    return found;
}

export const nidiumPath = () => firstOf("nidium", [process.env.NIDIUM, {
    win32: join(ROOT, "bin/nidium.exe"),
    darwin: join(ROOT, "bin/nidium.app/Contents/MacOS/nidium")
}[process.platform] ?? join(ROOT, "bin/nidium")]);

export const chromePath = () => firstOf("Chrome", [process.env.CHROME, ...{
    win32: ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .map((name) => process.env[name] && join(process.env[name], "Google/Chrome/Application/chrome.exe")),
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
}[process.platform] ?? ["/usr/bin/google-chrome", "/usr/bin/chromium"]]);

/*
    Starts a version of a benchmark with the options of the application, { name: value }. |how|:
    background (nidium: a window nobody sees), uncapped (Chrome: frames faster than the display),
    headless (Chrome: more arguments, for a picture)
*/
export function start(bench, version, options, how = {}) {
    /* A shop has its pictures on a server, whoever shows it */
    const given = bench.pictures ? { ...options, servers: hosts.map((host) => host.address().port).join() } : options;

    if (version.engine === "nidium") {
        const env = { ...process.env, NIDIUM_MUTE: "1" };
        if (how.background) env.NIDIUM_BACKGROUND = "1";
        return spawn(nidiumPath(), [join(HERE, bench.directory, version.page), ...Object.entries(given).map(([name, value]) => `--${name}=${value}`)],
            { env, stdio: ["ignore", "pipe", "pipe"] });
    }

    const url = `http://127.0.0.1:${server.address().port}/${bench.directory}/${version.page}?${new URLSearchParams(given)}`;

    return spawn(chromePath(), [
        `--user-data-dir=${join(WORK, "chrome")}`,
        ...(how.headless ? [...how.headless, url] : [`--app=${url}`]),
        /* The window has 16 by 44 more than its page */
        `--window-size=${bench.width + 16},${bench.height + 44}`, "--window-position=60,20",
        "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
        "--disable-component-update", "--disable-background-networking",
        /* A page that plays without a click, and as silent as nidium: the sound is made, nobody hears it */
        "--autoplay-policy=no-user-gesture-required", "--mute-audio",
        /* Measured whether another window covers it or not */
        "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
        "--disable-features=CalculateNativeWinOcclusion,Translate",
        ...(how.uncapped ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : [])
    ], { stdio: "ignore" });
}
/* }}} */

/* {{{ The pages of Chrome, and what they post: listen({ heard }) */
const TYPES = {
    ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg",
    ".mp4": "video/mp4", ".wav": "audio/wav", ".wgsl": "text/plain", ".json": "application/json"
};
let heard = () => {};

export function onMessage(listener) {
    heard = listener;
}

/* {{{ The pictures of the shop: /picture/<whose>-<number>.jpg, after the time a server that is near takes */
const LATENCY = Number(options.latency ?? 25);
const pictures = new Map();

function sendPicture(number, response) {
    if (!pictures.has(number)) {
        const file = join(HERE, "shop/pictures/jpg", `${number}.jpg`);
        pictures.set(number, existsSync(file) ? readFileSync(file) : null);
    }

    const body = pictures.get(number);

    setTimeout(() => {
        if (response.destroyed) return;
        response.writeHead(body ? 200 : 404, { "content-type": "image/jpeg", "cache-control": "no-store", "content-length": body?.length ?? 0 });
        response.end(body);
    }, LATENCY);
}
/* }}} */

function answer(request, response) {
    if (request.method === "POST") {
        let body = "";
        request.on("data", (part) => { body += part; });
        request.on("end", () => { response.end(); heard(JSON.parse(body)); });
        return;
    }

    const picture = /^\/picture\/(?:\d+-)*(\d+)\.jpg$/.exec(request.url);
    if (picture) {
        sendPicture(Number(picture[1]), response);
        return;
    }

    const file = resolve(HERE, "." + decodeURIComponent(new URL(request.url, "http://localhost").pathname));
    if (!file.startsWith(HERE + sep) || !TYPES[extname(file)] || !existsSync(file)) {
        response.writeHead(404).end();
        return;
    }

    /* A video is asked by parts */
    const body = readFileSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    const headers = { "content-type": TYPES[extname(file)], "cache-control": "no-store", "accept-ranges": "bytes" };
    if (range) {
        const from = Number(range[1]), to = range[2] ? Number(range[2]) : body.length - 1;
        response.writeHead(206, { ...headers, "content-range": `bytes ${from}-${to}/${body.length}`, "content-length": to - from + 1 });
        response.end(body.subarray(from, to + 1));
    } else {
        response.writeHead(200, { ...headers, "content-length": body.length });
        response.end(body);
    }
}

export const server = createServer(answer);
/* A browser has 6 connections per server at most: each list has a server of its own, in every version */
const hosts = [createServer(answer), createServer(answer), createServer(answer)];

export async function listen() {
    await Promise.all([server, ...hosts].map((host) => new Promise((listening) => host.listen(0, "127.0.0.1", listening))));
}

export function close() {
    for (const host of [server, ...hosts]) {
        host.close();
        host.closeAllConnections();
    }
}
/* }}} */
