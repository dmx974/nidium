/* The modules that only compute: no window, no GPU. */
import { hitAt, noteAt } from "../src/audio/fingers.ts";
import { frequency, NOTES, TUNINGS } from "../src/audio/tuning.ts";
import { Quality } from "../src/engine/quality.ts";
import { TurnWatch } from "../src/engine/turn.ts";
import { Wave } from "../src/engine/wave.ts";
import { Touches } from "../src/input/touches.ts";
import { layoutOf } from "../src/layout.ts";
import { WORLDS } from "../src/worlds/index.ts";
import { trayOf } from "../src/worlds/liquid/liquid.ts";
import { check } from "./report.ts";

function testTurn(): void {
    const watch = new TurnWatch();
    watch.follow(402, 874, 0);
    /* What a rotation the system animates gives, a size per frame */
    const turns = [0.25, 0.5, 0.75, 1].map((at, i) => watch.follow(402 + 472 * at, 874 - 472 * at, 2000 + i * 16));
    check("a phone that turns is told once, when it arrives", turns.join() == "0,0,0,1", turns.join());
    check("and once more when it turns back", watch.follow(402, 874, 5000) == 2);
    check("a window that is resized didn't turn", watch.follow(500, 700, 9000) == 0);
}

function testWave(): void {
    const free = new Wave(0, 1, 1, false), held = new Wave(0, 1, 1, true);
    let frames = 0;
    while (free.step(1 / 60) === null && frames < 600) {
        frames++;
    }
    check("a wave arrives by itself", frames > 20 && frames < 180, `${frames} frames`);
    held.follow(0.5);
    for (let i = 0; i < 120; i++) {
        held.step(1 / 60);
    }
    check("a wave that is held stays under the finger", Math.abs(held.at - 0.5) < 0.01);
    held.release(false);
    let end = held.step(1 / 60);
    for (let i = 0; i < 300 && !end; i++) {
        end = held.step(1 / 60);
    }
    check("and goes back when it's let go", end == "returned");
}

function testQuality(): void {
    const quality = new Quality(null, false);
    quality.cost = 30;
    let level = null;
    for (let i = 0; i < 300 && level === null; i++) {
        level = quality.next(1 / 60, false);
    }
    check("too slow a machine gets less", level === 1);
    quality.cost = 2;
    quality.pace = 8;
    const later = Array.from({ length: 1200 }, () => quality.next(1 / 60, false));
    check("and isn't given again what was too much", later.every((next) => next === null));
}

function testTouches(): void {
    const touches = new Touches(), path = (): number => 1;
    const found = [1, 2, 3, 4, 5].map((id) => touches.start(id, 0.5, 0.5));
    check("four fingers are felt, a fifth isn't", found.slice(0, 4).every(Boolean) && found[4] === null);
    for (let i = 0; i < 120; i++) {
        touches.update(1 / 60, i / 60, path);
    }
    check("the invisible fingers leave to someone", touches.attract == 0);
    found.forEach((touch) => touch && touches.end(touch));
    for (let i = 0; i < 60 * 25; i++) {
        touches.update(1 / 60, i / 60, path);
    }
    check("and come back once nobody plays", touches.attract > 0.9 && !touches.playing);
}

function testLayout(): void {
    const sizes = [[402, 874, 62, 0, 34, 0], [874, 402, 0, 62, 21, 62], [375, 667, 20, 0, 0, 0], [320, 568, 20, 0, 0, 0], [1280, 820, 0, 0, 0, 0]];
    for (const [width, height, top, right, bottom, left] of sizes) {
        const layout = layoutOf(width, height, { top, right, bottom, left });
        const inside = layout.panelWidth + layout.right + layout.left <= width + 1;
        const controls = layout.pad + 3 * layout.knob + 28 <= layout.panelWidth;
        check(`the panel fits ${width} by ${height}`, inside && controls && layout.knob >= 44);
    }
}

function testNotes(): void {
    check("up is higher", noteAt(1) == 0 && noteAt(0) == NOTES - 1 && noteAt(0.4) > noteAt(0.6));
    const left = hitAt(3, 0, 0.7), right = hitAt(3, 1, 0.7);
    check("the side is where it's heard", left[1] > left[2] && right[2] > right[1]);
    const rising = Object.values(TUNINGS).every((tuning) =>
        Array.from({ length: NOTES - 1 }, (_, i) => frequency(tuning, i + 1) > frequency(tuning, i)).every(Boolean));
    check("the scales rise", rising);
}

function testWorlds(): void {
    const complete = WORLDS.every(({ info }) => info.presets.length == 4 && info.knobs.length == 3
        && [...info.knobs, info.pad.x, info.pad.y].every(({ initial }) => initial >= 0 && initial <= 1));
    check("each world has its presets and its controls", complete);
    const volume = (box: readonly number[]): number => box[0] * box[1] * box[2];
    const upright = volume(trayOf(402, 874, 100000)), lying = volume(trayOf(874, 402, 100000));
    check("a tray that turns keeps its volume", Math.abs(upright / lying - 1) < 1e-6);
}

export function runUnits(): void {
    testTurn();
    testWave();
    testQuality();
    testTouches();
    testLayout();
    testNotes();
    testWorlds();
}
