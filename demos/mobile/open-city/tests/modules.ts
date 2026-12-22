/*
 * The modules that need neither the game nor the picture.
 */
import { soundBank } from "../src/audio/engine/bank.ts";
import { islandMixer } from "../src/audio/engine/mixer.ts";
import { makeSongs } from "../src/audio/score.ts";
import { createScene } from "../src/gpu/scene.ts";
import { Random } from "../src/core/random.ts";
import { Fleet } from "../src/game/fleet.ts";
import { Driver } from "../src/physics/car.ts";
import { layoutHud } from "../src/layout.ts";
import type { ButtonName, HudLayout, Insets } from "../src/layout.ts";
import { clockText } from "../src/store.ts";
import { PLAN, Signal, signalState } from "../src/world/plan.ts";
import type { Report } from "./report.ts";

const RATE = 48000, BLOCK = 1024;

export function checkModules(report: Report): void {
    checkLayout(report);
    checkSignals(report);
    checkSound(report);
    checkParked(report);
    report("the clock is written in steps of five minutes", clockText(18.6) == "18:35" && clockText(0) == "00:00" && clockText(23.99) == "23:55");
}

/* Cars parked at the edge of a cell, a little off their spot: each one can be taken, once */
function checkParked(report: Report): void {
    const spots = Array.from({ length: 400 }, (_, k) => ({ x: 8 + k % 20 * 16, z: 4 + Math.floor(k / 20) * 16, yaw: 0 })), fleet = new Fleet(createScene(), new Random(7), spots), first = fleet.moving.length;
    let wrong = 0;
    for (let slot = first; slot < first + fleet.parkedCount; slot++) {
        const x = fleet.parkedX(slot), z = fleet.parkedZ(slot), car = fleet.wake(slot, Driver.Nobody);
        if (!car || fleet.wake(slot, Driver.Nobody) || fleet.findParked(x, z, 1) >= 0) wrong++;
        if (car) fleet.remove(car);
    }
    report("a parked car is taken once", wrong == 0, `${wrong} of ${fleet.parkedCount} wrong`);
}

/* On every screen the buttons are inside, big enough for a finger, and none is over another */
function checkLayout(report: Report): void {
    const upright: Insets = { top: 62, right: 0, bottom: 34, left: 0 }, turned: Insets = { top: 0, right: 62, bottom: 21, left: 62 }, none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const [width, height, insets] of [[402, 874, upright], [874, 402, turned], [375, 667, none], [1280, 820, none]] as const) {
        const wrong = layoutFault(layoutHud(width, height, insets), width, height, insets);
        report(`the controls have their place at ${width} by ${height}`, !wrong, wrong);
    }
}

function layoutFault(layout: HudLayout, width: number, height: number, insets: Insets): string {
    return groupFault(layout, ["go", "brake", "drift", "horn", "door", "use", "menu"], true, width, height, insets)
        || groupFault(layout, ["attack", "run", "jump", "crouch", "weapon", "aim", "use", "door", "menu"], false, width, height, insets);
}

/* What is there at the same time, at the wheel or on foot */
function groupFault({ buttons, stick, speed, minimap }: HudLayout, names: readonly ButtonName[], drives: boolean, width: number, height: number, insets: Insets): string {
    const spots = [...names.map((name) => ({ name: name as string, ...buttons[name] })), { name: "stick", ...stick }, { name: "minimap", ...minimap }];
    if (drives) spots.push({ name: "speed", ...speed });
    for (const a of spots) {
        if (a.x - a.r < insets.left || a.x + a.r > width - insets.right || a.y - a.r < insets.top || a.y + a.r > height - insets.bottom) return a.name + " is out of the screen";
        if (a.r < 22) return a.name + " is too small";
        for (const b of spots) if (a != b && Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r - 0.5) return `${a.name} is over ${b.name}`;
    }
    return "";
}

function checkSignals(report: Report): void {
    let both = 0, greens = 0;
    for (let t = 0; t < PLAN.CYCLE; t += 0.25) {
        const along = signalState(2, 3, 0, t), across = signalState(2, 3, 1, t);
        if (along != Signal.Red && across != Signal.Red) both++;
        if (along == Signal.Green) greens++;
    }
    report("two streets that cross are never both open", both == 0 && greens > 0);
}

/* Four seconds of each station and of a car, read instead of heard */
function checkSound(report: Report): void {
    const bank = soundBank(), out = Array.from({ length: 6 }, () => new Float32Array(BLOCK)), songs = makeSongs();
    while (bank.work(8000)) { /* All of it at once */ }
    const quiet = { driving: true, revs: 0, load: 0, slip: 0, speed: 0, siren: 0, sea: 0, wind: 0, rain: 0, horn: false, wet: 0, rotor: 0 };
    const levels = { master: 1, radio: 1, engine: 1, world: 1 };
    songs.forEach((song, k) => {
        report(`station ${k + 1} plays sounds the bank has`, song.notes.every((note) => note.sound in bank.samples && note.step < song.steps), `${song.notes.length} notes`);
    });
    for (const [name, station, now] of [["station 1", 0, quiet], ["station 2", 1, quiet], ["a car that drifts", -1, { ...quiet, revs: 0.8, load: 1, slip: 1, speed: 25, siren: 1, horn: true, rain: 1, sea: 1 }], ["a helicopter", -1, { ...quiet, rotor: 1, wind: 1 }]] as const) {
        const mixer = islandMixer(RATE, bank);
        mixer.command({ type: "songs", songs }); mixer.command({ type: "levels", levels }); mixer.command({ type: "tune", song: station }); mixer.command({ type: "follow", now });
        let sum = 0, peak = 0;
        const blocks = 4 * RATE / BLOCK, started = performance.now();
        for (let b = 0; b < blocks; b++) {
            mixer.process(out, BLOCK);
            for (let i = 0; i < BLOCK; i++) { const y = out[0][i]; sum += y * y; peak = Math.max(peak, Math.abs(y)); }
        }
        const loud = Math.sqrt(sum / blocks / BLOCK), cost = (performance.now() - started) / blocks;
        report(`${name} is heard, and not too loud`, loud > 0.02 && peak < 1.6, `rms ${loud.toFixed(3)}, peak ${peak.toFixed(2)}, ${cost.toFixed(2)} ms for ${(BLOCK / RATE * 1000).toFixed(0)}`);
    }
}
