/*
 * The application: it makes the city, runs the frames, and tells the store what there is to show.
 */
import { Sound } from "./audio/sound.ts";
import { onAir } from "./audio/stations.ts";
import { AimMark } from "./aim-mark.ts";
import { CONTACTS } from "./game/contacts.ts";
import type { Contact } from "./game/contacts.ts";
import { Game } from "./game/game.ts";
import { JOBS } from "./game/jobs.ts";
import type { Weather } from "./game/clock.ts";
import type { Progress } from "./game/profile.ts";
import { SERVICE } from "./game/services.ts";
import { PEOPLE } from "./game/story/cast.ts";
import { MISSIONS } from "./game/story/story.ts";
import { buildCatalog } from "./gpu/meshes/catalog.ts";
import type { Quality, Reconstruction } from "./gpu/quality.ts";
import { Renderer } from "./gpu/renderer.ts";
import { createScene } from "./gpu/scene.ts";
import { createControls, releaseControls } from "./input/controls.ts";
import { readInput, readLook } from "./input/input.ts";
import { Keyboard } from "./input/keyboard.ts";
import { TouchPad } from "./input/touch-pad.ts";
import type { ButtonName } from "./layout.ts";
import { listen } from "./listening.ts";
import { tellNews } from "./news.ts";
import type { Haptic } from "./news.ts";
import { Photos } from "./photos.ts";
import { Shape } from "./physics/car-types.ts";
import { readSave, writeSave } from "./save.ts";
import { Page, Phase, useGame } from "./store.ts";
import type { GameStore, Settings } from "./store.ts";
import { tellStore } from "./telling.ts";
import { showsButton } from "./touches.ts";
import { buildCity } from "./world/city.ts";
import { drawMap } from "./world/map-picture.ts";
import { placeName } from "./world/names.ts";
import type { Place } from "./world/places.ts";

const SEED = 20;
/* Seconds between two writes of the store, and what is drawn after a change while the game waits */
const TELL = 0.12, SETTLE = 0.9;
const LONGEST_STEP = 0.05;

/* How long the button that starts a lost mission again stays */
const RETRY = 25;

/* What the wait is told to be while the graphics are made */
const STEPS = ["Lighting the sky", "Paving the streets", "Filling the sea", "Parking the cars", "Dressing the people", "Turning on the lamps"] as const;

export class Session {
    readonly store: GameStore = useGame();
    readonly controls = createControls();
    readonly keys = new Keyboard();
    readonly pad: TouchPad;
    readonly sound = new Sound();
    game: Game | null = null;
    renderer: Renderer | null = null;
    /* The island as a picture, for the phone */
    map: Canvas | null = null;
    /* Called when a finger moved the stick: its picture follows at once */
    stickMoved: () => void = () => {};
    /* A test doesn't touch what the player saved, and has no use for the story */
    saves = true;
    tells = true;
    readonly aim = new AimMark();
    readonly photos = new Photos(this);
    /* The pictures drawn since the start */
    frames = 0;
    private canvas: Canvas | null = null;
    private last = 0;
    private untilTold = 0;
    private untilRest = 0;
    private running = false;
    private readonly kept: Progress;
    /* The counter the player stands at */
    private counter: Place | null = null;
    private lostAt = -Infinity;

    constructor() {
        const kept = readSave(), { store } = this;
        this.kept = kept.progress;
        store.$patch({ cash: kept.progress.cash, done: kept.progress.jobs, fares: kept.progress.fares, station: kept.station, settings: kept.settings });
        this.pad = new TouchPad(store.hud, (name) => showsButton(store, name), (name) => this.press(name), () => {
            this.stickMoved();
            this.tellPressed();
            if (this.pad.looksOnly) this.wake();
        });
        this.pad.sensitivity = kept.settings.sensitivity;
        this.sound.setVolumes(kept.settings.volumes, kept.settings.muted);
        this.sound.tune(kept.station);
    }

    /* Makes everything, a slice at a time, and starts */
    async open(stage: NidiumElement): Promise<void> {
        const { store } = this, canvas = this.canvas = new Canvas(store.width, store.height);
        canvas.position = "relative"; canvas.left = canvas.top = 0;
        canvas.opacity = 0;
        stage.add(canvas);
        const say = async (progress: number, step: string): Promise<void> => {
            store.$patch({ progress, step });
            await new Promise<void>((next) => setTimeout(next, 0));
        };
        await say(0.02, "Raising the island");
        const catalog = buildCatalog(7), builder = buildCity(catalog, SEED);
        let made = builder.next();
        while (!made.done) {
            await say(0.04 + made.value * 0.08, made.value < 0.5 ? "Planting palms" : "Building hotels");
            made = builder.next();
        }
        const scene = createScene(), city = made.value;
        this.map = drawMap(city);
        await say(0.12, STEPS[0]);
        this.renderer = await Renderer.create(canvas, catalog, city, (done) => store.$patch({ progress: 0.12 + done * 0.86, step: STEPS[Math.min(STEPS.length - 1, Math.floor(done * STEPS.length))] }));
        const game = this.game = new Game(scene, city, this.controls, tellNews(this));
        game.restore(this.kept);
        this.renderer.quality.level = store.settings.quality;
        this.renderer.setReconstruction(store.settings.reconstruction);
        this.resize();
        await say(1, "Welcome to the island");
        store.phase = Phase.Playing;
        this.tell();
        game.story.open = this.saves;
        if (this.tells && !game.story.done.size) game.story.begin(MISSIONS[0]);
        this.wake();
        canvas.opacity = 1;
    }

    resize(): void {
        const { store, canvas, game } = this;
        this.pad.layout = store.hud;
        this.pad.release();
        if (!canvas || !game) return;
        canvas.width = store.width; canvas.height = store.height;
        const { x, y, r } = store.hud.minimap, { minimap } = game.scene;
        minimap.x = x - r; minimap.y = y - r;
        this.wake();
    }

    /* Frames run while the game does; when it waits, only until the picture is steady */
    wake(): void {
        this.untilRest = SETTLE;
        if (this.running || !this.game) return;
        this.running = true;
        this.last = performance.now();
        requestAnimationFrame(this.frame);
    }

    show(page: Page): void {
        const { store, game } = this;
        this.pad.release();
        this.keys.release();
        releaseControls(this.controls);
        this.pad.looksOnly = page == Page.Camera;
        store.page = page;
        if (game) game.scene.lens.look = page == Page.Camera ? store.look : 0;
        this.sound.pause(page != Page.None, page == Page.Radio);
        this.tell();
        this.save();
        this.wake();
    }

    press(name: ButtonName): void {
        const { controls } = this;
        this.buzz("light");
        if (name == "menu") this.show(Page.Map);
        else if (name == "door") controls.enter = true;
        else if (name == "use") this.use();
        else if (name == "jump" || name == "crouch" || name == "aim") controls[name] = true;
        else if (name == "weapon") controls.nextWeapon = true;
        else if (name == "skip") this.game?.story.skip();
    }

    /* What the service button says */
    use(): void {
        const { game } = this;
        if (!game || !this.store.service) return;
        const { cab, player, services } = game, { action } = this.store.service, place = services.here;
        if (action == "Retry") this.retry();
        else if (action == "End shift") cab.stop();
        else if (action == "Shift") cab.start(player);
        else if (place) { this.counter = place; this.readShop(); this.show(Page.Shop); }
        this.tell();
    }

    buy(id: string): void {
        const { game, counter, store } = this;
        if (!game || !counter) return;
        const said = game.services.buy(counter, id);
        if (!said) { this.buzz("error"); return; }
        this.sound.chime(true);
        this.buzz("success");
        store.say(counter.name, said, "good");
        this.readShop();
        if (id == "sleep") this.show(Page.None);
        else { this.save(); this.tell(); this.wake(); }
    }

    /* The mission that was lost, from where it starts */
    retry(): void {
        const { game } = this, mission = game?.story.next;
        if (!game || !mission || game.story.runs || game.leaving) return;
        this.lostAt = -Infinity;
        this.show(Page.None);
        game.leaveFor(() => {
            game.heat.clear();
            game.place(mission.start.x, mission.start.z, game.player.yaw);
            game.story.begin(mission);
        });
    }

    call(contact: Contact): void {
        const { game, store } = this;
        if (!game) return;
        const { name } = PEOPLE[contact.who], price = contact.price(game), said = game.cash < price ? "Call me when you can pay for it." : contact.call(game);
        if (said && game.cash >= price) game.cash -= price;
        store.say(name, said ?? "Not now. Really, not now.", said ? "good" : "bad");
        this.show(Page.None);
    }

    setHour(hour: number): void { this.game?.clock.setHour(hour); this.store.hour = hour; this.wake(); }
    setWeather(weather: Weather): void { this.game?.clock.setWeather(weather, true); this.store.weather = weather; this.wake(); }
    setTimeRuns(runs: boolean): void { if (this.game) this.game.clock.speed = runs ? 1 : 0; this.store.timeRuns = runs; }
    setQuality(quality: Quality): void { this.renderer?.setQuality(quality); this.set({ quality }); this.wake(); }
    setReconstruction(reconstruction: Reconstruction): void { this.renderer?.setReconstruction(reconstruction); this.set({ reconstruction }); this.wake(); }
    /* Before on the left of it, after on the right; under 0: only after */
    setSplit(split: number): void { if (this.renderer) this.renderer.split = split; this.store.split = split; this.wake(); }
    setLook(look: number): void { this.store.look = look; if (this.game) this.game.scene.lens.look = look; this.wake(); }
    tune(station: number): void { this.store.station = station; this.sound.tune(station); }

    set(part: Partial<Settings>): void {
        const { store } = this;
        store.settings = { ...store.settings, ...part };
        this.pad.sensitivity = store.settings.sensitivity;
        this.sound.setVolumes(store.settings.volumes, store.settings.muted);
    }

    /* On the marker of a job when it's near the finger */
    setWaypoint(x: number, z: number, near: number): void {
        const { game } = this;
        if (!game) return;
        const job = JOBS.find((other) => Math.hypot(other.start.x - x, other.start.z - z) < near);
        game.waypoint = game.waypoint && Math.hypot(game.waypoint.x - x, game.waypoint.z - z) < near ? null : job ? { name: job.title, x: job.start.x, z: job.start.z } : { name: placeName(x, z), x, z };
        this.buzz("light");
        this.tell();
    }

    guideTo(name: string, x: number, z: number): void {
        if (!this.game) return;
        this.game.waypoint = { name, x, z };
        this.show(Page.Map);
    }

    giveUp(): void {
        this.game?.giveUp("Another time, then.");
        this.show(Page.None);
    }

    /* The story from its first scene; money and clothes stay */
    startOver(): void {
        const { game } = this;
        if (!game) return;
        game.giveUp("From the start, then.");
        game.story.done.clear();
        this.tune(Math.min(this.store.station, onAir([]).length - 1));
        this.retry();
    }

    save(): void {
        const { store, game } = this;
        if (this.saves && game) writeSave({ progress: { ...game.progress(), jobs: store.done, fares: store.fares }, station: store.station, settings: store.settings });
    }

    buzz(kind: Haptic): void {
        if (this.store.settings.haptics) window.haptic(kind);
    }

    private readonly frame = (now: number): void => {
        const { game, renderer, store } = this;
        if (!game || !renderer) return;
        /* A refresh that would only make the pictures uneven is left out */
        if (!renderer.quality.due(now)) { requestAnimationFrame(this.frame); return; }
        const passed = Math.max(0, now - this.last), dt = Math.min(LONGEST_STEP, passed / 1000), aspect = store.width / store.height;
        this.last = now;
        if (store.page == Page.None) {
            readInput(this.controls, this.pad, this.keys, game.player.car ? game.player.car.type.shape ?? Shape.Car : null, dt);
            game.step(dt, aspect);
            this.sound.follow(listen(game, this.controls.horn));
            this.aim.step(game, store.width, store.height);
            this.untilTold -= dt;
            if (this.untilTold <= 0) this.tell();
        } else {
            if (store.page == Page.Camera) readLook(this.controls, this.pad);
            game.look(dt, aspect);
            this.untilRest -= dt;
        }
        game.scene.minimap.width = store.page == Page.None && !game.story.inScene ? 2 * store.hud.minimap.r : 0;
        renderer.render(game.scene, passed);
        this.frames++;
        this.running = store.page == Page.None || this.untilRest > 0;
        if (this.running) requestAnimationFrame(this.frame);
    };

    private readShop(): void {
        const { game, counter, store } = this;
        if (game && counter) store.shop = { name: counter.name, motto: SERVICE[counter.kind]?.motto ?? "", offers: game.services.offers(counter) };
    }

    private tellPressed(): void {
        const { store, pad } = this;
        if (store.pressed.length != pad.down.size || !store.pressed.every((name) => pad.down.has(name))) store.pressed = [...pad.down];
    }

    tell(): void {
        const { game, store, renderer } = this;
        if (!game) return;
        this.untilTold = TELL;
        game.byKeys = !store.showsPads;
        if (game.story.reason) { if (this.lostAt < 0) this.lostAt = game.scene.time; } else this.lostAt = -Infinity;
        tellStore(store, game, game.scene.time - this.lostAt < RETRY, renderer ? renderer.resolution : "");
    }
}

let session: Session | null = null;

export function useSession(): Session {
    return session ??= new Session();
}
