/*
    `nidium index.nml --selftest`: the pipeline checked with numbers on a chart. Neutral settings give the
    pixels back, each adjustment moves its patch the right way, an export reads back the same, undo is exact.
*/
import { develop, encodePng } from "../src/editor/export.ts";
import { engine } from "../src/editor/controller.ts";
import { toCanvas } from "../src/gpu/textures.ts";
import type { Pixels } from "../src/gpu/textures.ts";
import { LOOKS } from "../src/model/catalog.ts";
import { History } from "../src/model/history.ts";
import { copy, defaults, newMask } from "../src/model/settings.ts";
import type { Settings } from "../src/model/settings.ts";
import { chart, chartSource, measure, patch, H, W } from "./chart.ts";

let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
    if (!ok) failed++;
    console.log((ok ? "ok   " : "FAIL ") + name + (detail ? "  " + detail : ""));
}

function difference(a: Uint8Array, b: Uint8Array): number {
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
    return a.length == b.length ? max : 999;
}

const decode = (png: ArrayBuffer): Promise<Pixels> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
        const canvas = new Canvas(8, 8);
        canvas.setSurfaceSize(image.width, image.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0, image.width, image.height);
        const data = ctx.getImageData(0, 0, image.width, image.height).data;
        resolve({ width: image.width, height: image.height, data: new Uint8Array(data) });
    };
    image.onerror = () => reject(new Error("the PNG does not decode"));
    image.src = png;
});

async function run(): Promise<void> {
    const e = await engine();
    const pipelines = e.session.pipelines;
    const source = chartSource(pipelines);
    const render = (change?: (s: Settings) => void): Promise<Pixels> => {
        const s = defaults();
        change?.(s);
        return develop(pipelines, e.maxSize, source, s, 1);
    };

    const neutral = await render();
    const off = difference(neutral.data, chart());
    check("neutral settings give back the pixels", off <= 1, "max difference " + off + " of 255");

    type Probe = (p: Pixels) => number;
    const luma = (name: Parameters<typeof patch>[1]): Probe => (p) => patch(p, name).luma;
    const up = async (name: string, change: (s: Settings) => void, probe: Probe, by = 2) => {
        const before = probe(neutral), after = probe(await render(change));
        check(name, after - before >= by, before.toFixed(1) + " -> " + after.toFixed(1));
    };
    const down = (name: string, change: (s: Settings) => void, probe: Probe, by = 2) =>
        up(name, change, (p) => -probe(p), by);

    await up("exposure brightens", (s) => { s.exposure = 1; }, luma("grey"), 30);
    await up("contrast spreads dark and bright", (s) => { s.contrast = 60; }, (p) => patch(p, "bright").luma - patch(p, "dark").luma, 8);
    await down("highlights darken the bright", (s) => { s.highlights = -80; }, luma("bright"), 10);
    await up("shadows lift the dark", (s) => { s.shadows = 80; }, luma("dark"), 8);
    await up("whites push the bright", (s) => { s.whites = 80; }, luma("bright"), 8);
    await down("blacks deepen the dark", (s) => { s.blacks = -80; }, luma("dark"), 8);
    await up("warmth adds red over blue", (s) => { s.temp = 60; }, (p) => patch(p, "grey").r - patch(p, "grey").b, 15);
    await up("tint goes magenta", (s) => { s.tint = 60; }, (p) => patch(p, "grey").r - patch(p, "grey").g, 6);
    await up("vibrance colors the dull", (s) => { s.vibrance = 80; }, (p) => patch(p, "dull").chroma, 6);
    await up("saturation adds chroma", (s) => { s.saturation = 50; }, (p) => patch(p, "dull").chroma, 8);
    await down("saturation -100 is grey", (s) => { s.saturation = -100; }, (p) => patch(p, "red").chroma, 100);
    await up("clarity raises local contrast", (s) => { s.clarity = 100; }, (p) => measure(p, 0, 160, 256, 32).spread, 1);
    await up("dehaze adds contrast to haze", (s) => { s.dehaze = 80; }, (p) => patch(p, "bright").luma - patch(p, "haze").luma, 5);
    await down("vignette darkens a corner", (s) => { s.vignette = -90; }, (p) => measure(p, 0, 0, 32, 24).luma, 10);
    await up("grain adds noise", (s) => { s.grain = 100; }, (p) => patch(p, "grey").spread, 3);
    await up("sharpening steepens edges", (s) => { s.sharpen = 100; }, (p) => measure(p, 0, 160, 256, 32).spread, 1);
    await down("noise reduction smooths", (s) => { s.noise = 90; }, (p) => patch(p, "noisy").spread, 3);
    await up("the curve lifts the middle", (s) => { s.curves[0] = [[0, 0], [0.5, 0.7], [1, 1]]; }, luma("grey"), 25);
    await down("the red curve takes red away", (s) => { s.curves[1] = [[0, 0], [0.5, 0.3], [1, 1]]; }, (p) => patch(p, "grey").r, 25);
    await down("the mixer greys the reds", (s) => { s.mix[0].s = -100; }, (p) => patch(p, "red").chroma, 60);
    const mixed = await render((s) => { s.mix[0].s = -100; });
    check("the mixer leaves the blues", Math.abs(patch(mixed, "blue").chroma - patch(neutral, "blue").chroma) <= 2);
    await up("grading tints the shadows", (s) => { s.grade.shadows.x = -0.5; s.grade.shadows.y = 0.87; }, (p) => patch(p, "dark").b - patch(p, "dark").r, 4);
    await up("split toning warms the lights", (s) => { s.split.highAmount = 80; }, (p) => patch(p, "bright").r - patch(p, "bright").b, 6);
    await down("a mono look removes color", (s) => { s.look = LOOKS.findIndex((l) => l.name == "Soot"); }, (p) => patch(p, "red").chroma, 100);
    const none = await render((s) => { s.look = 2; s.lookStrength = 0; });
    check("a look at strength 0 is nothing", difference(none.data, neutral.data) <= 1);
    await up("a leak adds light", (s) => { s.leak = 1; s.leakAmount = 100; }, (p) => measure(p, 0, 0, 256, 192).luma, 3);
    await up("a print border is white", (s) => { s.border = 1; }, (p) => measure(p, 0, 0, 5, 5).luma, 100);
    await down("tilt shift blurs away from the focus", (s) => { s.blur = 1; s.blurY = 0.2; s.blurSize = 10; s.blurAmount = 100; }, (p) => measure(p, 0, 160, 256, 32).spread, 15);

    await up("a radial mask lights its center", (s) => { s.masks = [{ ...newMask("radial"), exposure: 1 }]; }, luma("center"), 25);
    await up("a linear mask darkens its side", (s) => { s.masks = [newMask("linear")]; }, (p) => patch(p, "center").luma - patch(p, "grey").luma, 10);
    await up("a brush paints where it went", (s) => {
        s.masks = [{ ...newMask("brush"), exposure: 1, strokes: [{ p: [0.45, 0.62, 0.5, 0.62, 0.55, 0.62, 0.5, 0.62], size: 0.3, erase: false }] }];
    }, luma("center"), 20);

    const square = await render((s) => { s.crop.aspect = "1:1"; s.crop.rect = [0.125, 0, 0.75, 1]; });
    check("a square crop is square", square.width == square.height, square.width + " x " + square.height);
    const turned = await render((s) => { s.crop.turn = 1; });
    check("a quarter turn swaps the sides", turned.width == H && turned.height == W);
    const half = await develop(pipelines, e.maxSize, source, defaults(), 0.5);
    check("half size is half", half.width == W / 2 && half.height == H / 2);

    const edit = defaults();
    edit.exposure = 0.4;
    edit.look = 5;
    edit.masks = [newMask("radial")];
    const out = await develop(pipelines, e.maxSize, source, edit, 1);
    const back = await decode(encodePng(toCanvas(out)));
    const gap = difference(back.data, out.data);
    check("export then import is the same", back.width == W && gap <= 1, "max difference " + gap);

    const history = new History(defaults());
    const first = JSON.stringify(history.go(0));
    history.push(edit, "Edit");
    const second = copy(edit);
    second.masks[0].c = [0.2, 0.3];
    history.push(second, "Move");
    check("undo comes back exactly", JSON.stringify(history.go(1)) == JSON.stringify(edit));
    check("undo to the start is exact", JSON.stringify(history.go(0)) == first);
    check("redo too", JSON.stringify(history.go(2)) == JSON.stringify(second));
    check("an unchanged edit adds no step", history.push(second, "Same") === null);
    const original = await render();
    check("the source is untouched", difference(original.data, neutral.data) == 0);

    check("WebGPU reported no error", e.errors.length == 0, e.errors[0] ?? "");
}

export function selftest(): void {
    run().catch((error: Error) => check("the self test ran", false, error.message + "\n" + error.stack))
        .then(() => {
            console.log(failed ? "SELFTEST FAIL (" + failed + ")" : "SELFTEST PASS");
            window.quit();
        });
}
