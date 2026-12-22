/*
 * The application, with fingers as a hand would put them, its pages, and several sizes of the window.
 */
import type { ButtonName } from "../src/layout.ts";
import { CarMode, Driver } from "../src/physics/car.ts";
import type { Session } from "../src/session.ts";
import { Page } from "../src/store.ts";
import { PlaceKind } from "../src/world/places.ts";
import { report as line, skipped, until, wait } from "./report.ts";
import type { Report } from "./report.ts";

type Phase = "start" | "move" | "end";

export async function checkInterface(session: Session, report: Report): Promise<void> {
    const { store } = session, game = session.game!;
    const touch = (phase: Phase, id: number, x: number, y: number): void => window.touch(phase, id, x, y);
    const on = (name: ButtonName): { x: number; y: number } => store.hud.buttons[name];
    const tap = async (x: number, y: number): Promise<void> => {
        touch("start", 1, x, y);
        await wait(70);
        touch("end", 1, x, y);
        await wait(160);
    };
    game.place(-10.6, 34, Math.PI);
    await wait(300);

    const { stick } = store.hud, { x, z } = game.player;
    touch("start", 1, stick.x, stick.y);
    for (let k = 1; k < 6; k++) { touch("move", 1, stick.x, stick.y - k * 10); await wait(30); }
    await wait(900);
    report("the stick walks", Math.hypot(game.player.x - x, game.player.z - z) > 1, `${Math.hypot(game.player.x - x, game.player.z - z).toFixed(1)} m`);
    const yaw = game.camera.yaw;
    touch("start", 2, store.width * 0.6, store.height * 0.45);
    for (let k = 1; k < 6; k++) { touch("move", 2, store.width * 0.6 - k * 12, store.height * 0.45); await wait(20); }
    await wait(100);
    report("a second finger turns the view meanwhile", Math.abs(game.camera.yaw - yaw) > 0.1 && session.pad.stick.held);
    touch("end", 1, stick.x, stick.y); touch("end", 2, 0, 0);

    game.player.put(-7.6, 27.5, Math.PI);
    game.fleet.add(0, -5.3, 27.5, Math.PI, Driver.Nobody, CarMode.Physical);
    await until(() => store.canEnter, 2000);
    await tap(on("door").x, on("door").y);
    report("the button of the car gets in", await until(() => store.driving, 6000));
    touch("start", 1, on("go").x, on("go").y);
    await wait(1200);
    report("the pedal drives, the dial tells", store.speed > 15 && store.pressed.includes("go"), `${store.speed} km/h`);
    touch("move", 1, on("brake").x, on("brake").y);
    await wait(120);
    report("a thumb slides to the brake", session.pad.down.has("brake") && !session.pad.down.has("go"));
    touch("end", 1, on("brake").x, on("brake").y);

    await tap(on("menu").x, on("menu").y);
    report("the phone opens on the map", store.page === Page.Map);
    await wait(1300);
    const { frames } = session;
    await wait(500);
    report("nothing is drawn while it's open", session.frames == frames, `${session.frames - frames} pictures`);
    await tap(store.width / 2, store.height / 2);
    report("a tap on the map sets a waypoint", store.waypoint != "", store.waypoint);
    /* The mouse the system makes of a finger comes a frame later, here once the finger has left */
    touch("start", 1, store.width / 2, store.height / 2); touch("end", 1, store.width / 2, store.height / 2);
    await wait(400);
    report("a tap shorter than a frame counts once: it takes it away", store.waypoint == "", store.waypoint);
    for (const page of [Page.Work, Page.People, Page.Radio, Page.Settings]) { session.show(page); await wait(150); }
    session.show(Page.Camera);
    await wait(500);
    const facing = game.camera.yaw;
    touch("start", 1, store.width * 0.6, store.height * 0.4);
    for (let k = 1; k < 6; k++) { touch("move", 1, store.width * 0.6 - k * 12, store.height * 0.4); await wait(20); }
    touch("end", 1, 0, 0);
    await wait(100);
    void session.photos.take();
    report("the camera turns, and keeps a picture", await until(() => store.photos == 1, 4000) && Math.abs(game.camera.yaw - facing) > 0.05, session.photos.all[0]?.where);
    session.setHour(21.5);
    session.show(Page.None);
    await wait(400);
    report("and the game goes on", session.frames > frames + 5 && store.page === Page.None);

    game.player.released();
    const door = game.city.places.find((place) => place.kind == PlaceKind.Clothes)!, cash = game.cash = 500;
    game.place(door.x, door.z, door.yaw);
    report("a shop has its button", await until(() => store.service?.action == "Clothes", 3000));
    await tap(on("use").x, on("use").y);
    session.buy("wear:1");
    report("its counter sells", store.page === Page.Shop && game.cash < cash && store.shop!.offers.length > 4, store.shop?.name);
    session.show(Page.None);
    await checkSizes(session);
}

async function checkSizes(session: Session): Promise<void> {
    const { store } = session, { width, height } = store;
    for (const [w, h] of [[874, 402], [375, 667], [1280, 820], [402, 874]]) {
        const { innerWidth, innerHeight } = window;
        window.setSize(w, h);
        await wait(450);
        /* The system gives a phone's window its size: it stays what it was */
        const kept = window.innerWidth == innerWidth && window.innerHeight == innerHeight;
        if (kept && (innerWidth != w || innerHeight != h)) {
            skipped(`it follows the window to ${w} by ${h}`, `the window stays ${innerWidth} by ${innerHeight}`);
            continue;
        }
        const scene = session.game!.scene, { minimap } = store.hud, { frames } = session;
        await wait(150);
        line(`it follows the window to ${w} by ${h}`, store.width == w && store.height == h && Math.abs(scene.minimap.x - minimap.x + minimap.r) < 1 && session.frames > frames, store.resolution);
    }
    window.setSize(width, height);
    await wait(200);
}
