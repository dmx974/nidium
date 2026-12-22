/*
 * node tools/cars/bake.cjs : makes assets/cars.bin again, after a change of what the vehicles look like (src/gpu/meshes/cars,
 * src/gpu/shaders/vehicles, src/physics/car-types.ts). The meshes come from a hidden and silent nidium that ends after.
 */
const { execFileSync } = require("child_process");
const { existsSync, mkdirSync } = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../.."), CTL = process.env.NIDIUM_CTL || path.resolve(ROOT, "../../../tools/nidium-mcp/ctl.js"), OUT = path.join(ROOT, "build/cars"), FILE = path.join(ROOT, "assets/cars.bin");
const env = { ...process.env, NIDIUM_MUTE: "1", NIDIUM_HIDDEN_WINDOW: "1" };
const ctl = (...a) => execFileSync("node", [CTL, ...a], { env, encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((next) => setTimeout(next, ms));

const bake = (from) => execFileSync("node", ["--experimental-transform-types", "--no-warnings", path.join(__dirname, "bake.ts"), from, FILE], { stdio: "inherit" });

(async () => {
    /* The game doesn't start without one */
    if (!existsSync(FILE)) bake("-");
    mkdirSync(OUT, { recursive: true });
    const id = ctl("launch", path.join(ROOT, "index.nml"), "--width", "402", "--height", "874").split("\n").pop();
    try {
        const run = `(async () => { for (let i = 0; i < 200 && !$city.renderer; i++) await new Promise((next) => setTimeout(next, 100)); const m = await import(${JSON.stringify(path.join(__dirname, "capture.ts"))}); await m.capture($city.renderer.gpu, ${JSON.stringify(OUT)}); })().catch((e) => console.log("[cars] failed " + e + e.stack)); 1`;
        await sleep(1500);
        ctl("eval", id, run);
        for (let i = 0; ; i++) {
            await sleep(500);
            const log = ctl("logs", id);
            if (log.includes("[cars] failed") || i > 120) throw new Error(log);
            if (log.includes("[cars] done")) break;
        }
    } finally { try { ctl("quit", id); } catch { /* It ended by itself */ } }
    bake(OUT);
})();
