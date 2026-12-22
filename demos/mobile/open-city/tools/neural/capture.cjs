/*
 * node tools/neural/capture.cjs <directory> [--train 90] [--test 14] [--from 0] [--live 0 [--large]] : makes the
 * clips the network learns from, five at a time, each time in a hidden and silent nidium of its own that ends after. The directory has to be one the
 * application can write in: build/data by default. --live: the clips of the test, made by the network in the game,
 * by the one of Cinema with --large.
 */
const { execFileSync } = require("child_process");
const { mkdirSync, existsSync, readFileSync } = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../.."), CTL = process.env.NIDIUM_CTL || path.resolve(ROOT, "../../../tools/nidium-mcp/ctl.js");
const args = process.argv.slice(2), number = (name, or) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
const out = path.resolve(args[0] && !args[0].startsWith("--") ? args[0] : path.join(ROOT, "build/data")), AT_ONCE = 5;
const env = { ...process.env, NIDIUM_MUTE: "1", NIDIUM_HIDDEN_WINDOW: "1" };
const ctl = (...a) => execFileSync("node", [CTL, ...a], { env, encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((next) => setTimeout(next, ms));

async function film(first, last, kind) {
    const test = kind != "train", network = kind == "live";
    const id = ctl("launch", path.join(ROOT, "index.nml"), "--width", "1280", "--height", "800").split("\n").pop();
    try {
        for (let i = 0; i < 60 && ctl("eval", id, "$city.store.phase").split("\n").pop() != "1"; i++) await sleep(500);
        const order = JSON.stringify({ first, last, frames: test ? 24 : 20, samples: test ? 64 : 32, out, test, network, large: args.includes("--large") });
        ctl("eval", id, `import(${JSON.stringify(path.join(__dirname, "capture.ts"))}).then((m) => m.capture($city, ${order})).catch((e) => console.log("[capture] failed " + e + e.stack)); 1`);
        for (let i = 0; i < 400; i++) {
            await sleep(1000);
            const log = ctl("logs", id);
            if (log.includes("[capture] failed")) throw new Error(log);
            if (log.includes("[capture] done")) return;
        }
        throw new Error("the clips take too long");
    } finally { try { ctl("quit", id); } catch { /* It ended by itself */ } }
}

(async () => {
    mkdirSync(out, { recursive: true });
    for (const [kind, count] of [["test", number("--test", 14)], ["train", number("--train", 90)], ["live", number("--live", 0)]]) {
        for (let k = number("--from", 0); k < count; k += AT_ONCE) {
            const last = Math.min(count, k + AT_ONCE), list = path.join(out, `${kind}_${k}.json`);
            if (existsSync(list) && JSON.parse(readFileSync(list, "utf8")).length == last - k) continue;
            const t = Date.now();
            await film(k, last, kind);
            console.log(`${kind} ${k} to ${last - 1}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
        }
    }
})();
