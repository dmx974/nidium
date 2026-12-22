/*
 * --selftest : the physics, every level with a computed player, then the application itself, driven by fingers
 * as a thumb would, through its screens and at several sizes. It writes in a storage of its own.
 */

import { Bot } from "./bot.ts";
import { checkPhysics, type Report } from "./physics.ts";
import { checkLevels } from "./levels.ts";
import type { Session } from "../src/session.ts";

let failed = 0;

const report: Report = (name, ok, detail = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  [" + detail + "]" : ""}`);
};

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/* Waits for something to be true, 8 seconds at most */
async function until(what: () => boolean, limit = 8000): Promise<boolean> {
    for (let t = 0; t < limit; t += 50) {
        if (what()) return true;
        await wait(50);
    }
    return what();
}

async function tap(x: number, y: number): Promise<void> {
    window.touch("start", 1, x, y);
    await wait(60);
    window.touch("end", 1, x, y);
    await wait(120);
}

/* A thumb that pushes forward for |ms| */
async function push(x: number, y: number, ms: number): Promise<void> {
    window.touch("start", 1, x, y);
    for (let i = 1; i <= 5; i++) {
        await wait(30);
        window.touch("move", 1, x, y - i * 14);
    }
    await wait(ms);
    window.touch("end", 1, x, y - 70);
    await wait(100);
}

async function screens(session: Session): Promise<void> {
    const { store, stage } = session;
    const w = window.innerWidth, h = window.innerHeight;
    report("the picture starts on the title", await until(() => store.screen === "title" && stage.frames > 10));

    await tap(w / 2, h / 2);
    report("a tap goes to the map", store.screen === "map");

    session.start(0);
    await wait(400);
    const marble = session.level.run!.sim.marble, before = marble.z;
    await push(w / 2, h * 0.75, 900);
    report("a thumb drag rolls the marble", marble.z < before - 1, `${(before - marble.z).toFixed(1)} m`);

    const ground = marble.y;
    let high = ground;
    await tap(w / 2, h * 0.75);
    for (let i = 0; i < 8; i++) {
        await wait(40);
        high = Math.max(high, marble.y);
    }
    report("a tap jumps", high > ground + 0.4, `${(high - ground).toFixed(2)} m`);

    session.pause();
    await wait(200);
    const still = stage.frames;
    await wait(500);
    report("a paused game draws nothing", store.screen === "pause" && stage.frames <= still + 1, `${stage.frames - still} frames`);
    session.resume();
    await wait(200);
    report("and goes on", store.screen === "play" && stage.frames > still + 3);

    session.restart();
    await wait(100);
    report("restart is instant", session.level.run!.sim.time < 0.5 && Math.abs(marble.z - before) < 0.5);

    let bot: Bot | null = null;
    session.level.autoplay = (run) => {
        if (bot?.sim !== run.sim) bot = new Bot(run.sim);
        bot.think();
        return { x: bot.tx, z: bot.tz };
    };
    report("the goal shows the result", await until(() => store.screen === "finish", 30000),
        `${store.result.time.toFixed(1)} s`);
    session.next();
    await wait(300);
    report("next level", store.screen === "play" && store.level === 1);
    session.level.autoplay = null;

    session.showMap();
    await wait(300);
    for (const [width, height] of [[874, 402], [375, 667], [1280, 820], [402, 874]]) {
        window.setSize(width, height);
        await wait(500);
        const k = stage.renderer!.width / stage.renderer!.height;
        report(`the layout follows ${width}x${height}`, store.width === width && store.height === height && Math.abs(k - width / height) < 0.02,
            `picture ${stage.renderer!.width}x${stage.renderer!.height}`);
    }

    session.start(12);
    await wait(600);
    report("the endless way", store.screen === "play" && !!session.level.run!.world.endless);

    // The settings, and what is kept
    const volume = store.settings.volume;
    session.setVolume(0.31);
    session.setQuality("low");
    await wait(300);
    const kept = session.progress.stored()?.settings;
    report("settings are kept", kept?.volume === 0.31 && kept.quality === "low", `${kept?.volume} ${kept?.quality}`);
    session.setVolume(volume);
    session.setQuality("auto");

    session.progress.finish(0, 9.5, 7, [1, 2, 3]);
    report("times, stars and ghost are kept", session.progress.stored()?.levels?.[0]?.stars === 7 && session.progress.ghost(0) !== null);
    report("WebGPU reported no error", stage.renderer!.errors === 0, `${stage.renderer!.errors}`);
}

export async function selftest(session: Session): Promise<void> {
    try {
        checkPhysics(report);
        await checkLevels(report);
        await screens(session);
    } catch (e) {
        report("no exception", false, (e as Error).message + "\n" + (e as Error).stack);
    }
    console.log(failed ? `SELFTEST FAIL (${failed})` : "SELFTEST PASS");
    window.quit();
}
