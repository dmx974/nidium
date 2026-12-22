/*
 * nidium index.nml --selftest: plays with everything, as fingers do, and reads back what the GPU made of it. It
 * takes about a minute.
 */
import { synthesize } from "../src/audio/synth.ts";
import { frequency, NOTES, TUNINGS } from "../src/audio/tuning.ts";
import { PANEL_PADDING } from "../src/layout.ts";
import { useSession, type Session } from "../src/session.ts";
import { INFOS } from "../src/store.ts";
import { LiquidWorld } from "../src/worlds/liquid/liquid.ts";
import { check, until, verdict, wait } from "./report.ts";
import { runUnits } from "./units.ts";

/** The declaration of nidium leaves the pixels out */
type Picture = NidiumScreenData & { readonly data: Uint8ClampedArray };

/** How different the points of the window are: a picture that is black or of one color has nothing */
function contrast(): number {
    const { data } = document.getScreenData() as Picture, step = 4 * 997;
    let sum = 0, squares = 0, count = 0;
    for (let i = 0; i < data.length; i += step) {
        const light = data[i] + data[i + 1] + data[i + 2];
        sum += light;
        squares += light * light;
        count++;
    }
    return Math.round(Math.sqrt(squares / count - (sum / count) ** 2));
}

async function show(session: Session, world: number): Promise<boolean> {
    const { store, stage } = session;
    await until(() => !stage.waving);
    store.setWorld(world);
    return until(() => stage.index == world && stage.world !== null && !stage.waving);
}

async function testWorlds(session: Session): Promise<void> {
    const { store, stage } = session;
    for (const world of [1, 2, 3, 0]) {
        const { title, presets, knobs, pad } = INFOS[world];
        check(`${title}: a wave brings it`, await show(session, world));
        for (let preset = 0; preset < presets.length; preset++) {
            store.setPreset(preset);
            for (const { key } of [...knobs, pad.x, pad.y]) {
                store.setValue(key, Math.random());
            }
            await wait(450);
            check(`${title}: ${presets[preset].name}`, contrast() > 12, `contrast ${contrast()}`);
        }
        session.reset();
        store.setPreset(0);
        await wait(300);
        check(`${title}: nothing was lost`, stage.world?.lost === 0, stage.world?.detail);
    }
}

/** A minute of the liquid with four fingers that jump everywhere, as fast as the GPU goes */
async function testViolence(session: Session): Promise<void> {
    const { stage } = session, world = stage.world, queue = stage.device?.queue;
    if (!(world instanceof LiquidWorld) || !queue) {
        check("the liquid is there", false);
        return;
    }
    const touches = [1, 2, 3, 4].map((id) => stage.touches.start(100 + id, Math.random(), Math.random()));
    const frames = 60 * 30;
    for (let i = 0; i < frames; i++) {
        for (const touch of touches) {
            if (touch && Math.random() < 0.2) {
                touch.tx = Math.random() * 1.4 - 0.2;
                touch.ty = Math.random() * 1.4 - 0.2;
            }
        }
        stage.advance(1 / 30, 8);
        if (i % 4 == 3) {
            await queue.onSubmittedWorkDone();
        }
        if (i % 450 == 449) {
            session.store.setPreset(Math.floor(i / 450) % 4);
        }
    }
    touches.forEach((touch) => touch && stage.touches.end(touch));
    const at = await world.positions(), [width, height, depth] = world.tray;
    let wrong = 0;
    for (let i = 0; i < at.length; i += 4) {
        const inside = at[i] >= 0 && at[i] <= width && at[i + 1] >= 0 && at[i + 1] <= height && at[i + 2] >= 0 && at[i + 2] <= depth;
        wrong += inside ? 0 : 1;            // what isn't a number isn't inside either
    }
    check("a minute of violence: every particle is a number, in the tray", wrong == 0 && world.lost == 0, `${at.length / 4} particles, ${wrong} wrong`);
}

async function testFingers(session: Session): Promise<void> {
    const { store, stage } = session, x = store.width / 2, y = store.height * 0.45;
    window.touch("start", 1, x, y);
    await wait(60);
    check("a finger on the matter hides the interface", store.playing && stage.touches.playing);
    for (let i = 0; i < 60; i++) {
        window.touch("move", 1, x + 120 * Math.sin(i / 6), y + 160 * Math.cos(i / 5));
        await wait(16);
    }
    check("it's heard", session.instrument.level > 0.1, session.instrument.level.toFixed(2));
    check("the matter moves", (stage.world?.speed ?? 0) > 0.02, stage.world?.speed.toFixed(3));
    window.touch("end", 1, x, y);
    check("the interface comes back", await until(() => !store.playing, 3));

    /* From the right edge, slowly, all the way */
    const first = stage.index;
    window.touch("start", 1, store.width - 4, y);
    for (let i = 0; i <= 30; i++) {
        window.touch("move", 1, store.width * (1 - i / 34), y);
        await wait(16);
    }
    check("a finger from the edge brings the next world", stage.index == (first + 1) % INFOS.length);
    window.touch("end", 1, store.width * 0.1, y);
    await until(() => !stage.waving);
    check("which stays when it's let go", stage.index == (first + 1) % INFOS.length && store.world == stage.index);

    window.touch("start", 1, 4, y);
    window.touch("move", 1, 30, y);
    await wait(120);
    window.touch("end", 1, 20, y);
    await until(() => !stage.waving);
    check("a wave that is let go too early goes back", stage.index == (first + 1) % INFOS.length);
}

/** The controls, as a finger finds them: a drag on the first knob, another on the pad */
async function testControls(session: Session): Promise<void> {
    const { store } = session, { layout } = store, { knobs, pad } = store.info;
    store.tuning = true;
    await wait(700);
    const bottom = store.height - layout.bottom, left = (store.width - layout.panelWidth) / 2 + PANEL_PADDING;
    const drag = async (x: number, y: number, dx: number, dy: number): Promise<void> => {
        window.touch("start", 1, x, y);
        for (let i = 1; i <= 15; i++) {
            window.touch("move", 1, x + dx * i / 15, y + dy * i / 15);
            await wait(16);
        }
        window.touch("end", 1, x + dx, y + dy);
        await wait(250);
    };
    const values = store.values[store.world], turned = values[knobs[0].key], [x, y] = [values[pad.x.key], values[pad.y.key]];
    await drag(left + layout.pad + 45, bottom - 100, 0, -66);
    check("a finger turns a knob", values[knobs[0].key] > turned + 0.15, `${turned.toFixed(2)} to ${values[knobs[0].key].toFixed(2)}`);
    await drag(left + 30, bottom - 80, 50, -40);
    check("and moves the pad", values[pad.x.key] != x && values[pad.y.key] != y);
    check("the matter didn't feel it", !store.playing);
    store.tuning = false;
    session.reset();
    await wait(300);
    check("the reset puts them back", Math.abs(store.values[store.world][knobs[0].key] - knobs[0].initial) < 0.001);
}

/** The sizes a rotation gives, one per frame, there and back */
async function testResizes(session: Session): Promise<void> {
    const { store, stage } = session, width = store.width, height = store.height;
    for (let world = 0; world < INFOS.length; world++) {
        await show(session, world);
        for (const [from, to] of [[0, 1], [1, 0]]) {
            for (let i = 0; i <= 20; i++) {
                const at = from + (to - from) * i / 20;
                window.setSize(Math.round(width + (height - width) * at), Math.round(height + (width - height) * at));
                await wait(16);
            }
            await wait(250);
        }
        check(`${INFOS[world].title}: turned and turned back`, store.width == width && contrast() > 12 && stage.world?.lost === 0, `contrast ${contrast()}`);
    }
}

/** How much of |frequency| there is in half a second of samples */
function strength(samples: Float32Array, start: number, frequency: number, rate: number): number {
    const count = rate / 2, turn = 2 * Math.PI * frequency / rate;
    let x = 0, y = 0;
    for (let i = 0; i < count; i++) {
        const soft = 1 - Math.cos(2 * Math.PI * i / count);
        x += samples[start + i] * soft * Math.cos(turn * i);
        y += samples[start + i] * soft * Math.sin(turn * i);
    }
    return Math.hypot(x, y);
}

async function testSound(session: Session): Promise<void> {
    const gpu = session.stage.device;
    if (!gpu) {
        return;
    }
    for (const { id, title } of INFOS) {
        const { data, note, pad } = await synthesize(gpu, TUNINGS[id], 48000);
        const peak = data.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
        check(`${title}: the notes are loud enough, and never too loud`, peak > 0.2 && peak < 1.2, peak.toFixed(2));
        const out = Array.from({ length: NOTES }, (_, i) => i).filter((i) => {
            const at = i * note + 4800, wanted = frequency(TUNINGS[id], i);
            return strength(data, at, wanted, 48000) < 4 * Math.max(strength(data, at, wanted * 1.03, 48000), strength(data, at, wanted / 1.03, 48000));
        });
        check(`${title}: in tune`, out.length == 0, out.join());
        const seam = Math.abs(data[note * NOTES] - data[note * NOTES + pad - 1]);
        check(`${title}: the pad has no seam`, seam < 0.05, seam.toFixed(3));
    }
}

async function testLoss(session: Session): Promise<void> {
    const { stage } = session, lost = stage.device;
    lost?.device.destroy();
    const back = await until(() => stage.device !== null && stage.device !== lost && stage.world !== null, 12);
    await wait(1500);
    check("another device is asked when it's lost", back && contrast() > 12, `contrast ${contrast()}`);
}

export async function run(): Promise<void> {
    const session = useSession(), { store, stage } = session;
    try {
        runUnits();
        check("the matter is there", await until(() => store.ready), stage.quality.level);
        await wait(600);
        check("the first picture shows something", contrast() > 12, `contrast ${contrast()}`);
        await testWorlds(session);
        await testViolence(session);
        await testFingers(session);
        await testControls(session);
        await testResizes(session);
        await testSound(session);
        check("the GPU refused nothing", stage.device?.errorCount === 0, stage.device?.errorCount);
        await testLoss(session);
        check("nor after", stage.device?.errorCount === 0, stage.device?.errorCount);
    } catch (error) {
        check(`an exception: ${error instanceof Error ? error.stack : error}`, false);
    }
    verdict();
    stage.close();
    setTimeout(() => window.quit(), 100);
}
