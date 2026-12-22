/*
 * The game: one step of everything, in order. It knows neither the window nor the sound: it tells who listens.
 */
import { Random } from "../core/random.ts";
import type { Scene } from "../gpu/scene.ts";
import { releaseControls, releasePresses } from "../input/controls.ts";
import type { Controls } from "../input/controls.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Car } from "../physics/car.ts";
import type { City } from "../world/city.ts";
import { PLACES, PlaceKind } from "../world/places.ts";
import { seaHeight } from "../world/waves.ts";
import type { Actor } from "./actor.ts";
import { Blackout } from "./blackout.ts";
import { Cab, Fare } from "./cab.ts";
import { ChaseCamera } from "./camera.ts";
import { Clock } from "./clock.ts";
import { Combat } from "./combat/combat.ts";
import type { Arena } from "./combat/fighter.ts";
import { Range } from "./combat/range.ts";
import { Effects } from "./effects.ts";
import { Finds } from "./finds.ts";
import { Fleet } from "./fleet.ts";
import type { Place } from "./jobs.ts";
import type { GameListener, Task } from "./listener.ts";
import { Missions, Outcome } from "./missions.ts";
import { Crowd } from "./people/crowd.ts";
import { Drivers } from "./people/drivers.ts";
import { Player } from "./player/player.ts";
import { Heat } from "./police/heat.ts";
import { FIRST_CAR } from "./profile.ts";
import type { KeptCar, Progress } from "./profile.ts";
import { fillRadar } from "./radar.ts";
import { Roads } from "./roads.ts";
import { Stands } from "./stands.ts";
import { Services } from "./services.ts";
import { Story } from "./story/story.ts";
import { Traffic } from "./traffic.ts";
import { Trouble } from "./trouble.ts";

const START = { x: -10.6, z: 34, yaw: Math.PI + 0.12 } as const, FIRST_SPOT = { x: -5.3, z: 27.5 } as const;
const ARRIVED = 14;
/* What a letter in a bottle is worth, and all of them */
const LETTER = 50, ALL_LETTERS = 2000;

export class Game {
    readonly clock = new Clock();
    readonly fleet: Fleet;
    readonly player: Player;
    readonly camera: ChaseCamera;
    readonly traffic: Traffic;
    readonly crowd: Crowd;
    readonly heat: Heat;
    readonly missions: Missions;
    readonly story: Story;
    readonly cab: Cab;
    readonly finds: Finds;
    readonly services: Services;
    readonly effects: Effects;
    readonly stands: Stands;
    readonly combat: Combat;
    readonly arena: Arena;
    private readonly drivers: Drivers;
    private readonly roads: Roads;
    private readonly trouble: Trouble;
    private readonly blackout: Blackout;
    private readonly random = new Random(4021);
    cash = 250;
    /* Played with keys: what is asked is told that way */
    byKeys = false;
    readonly outfits = new Set<number>([0]);
    kept: KeptCar = FIRST_CAR;
    /* The last one the player drove */
    lastCar: Car | null = null;
    /* What the player marked on the map, until it's reached */
    waypoint: Place | null = null;

    constructor(readonly scene: Scene, readonly city: City, readonly controls: Controls, private readonly listener: GameListener) {
        const { random } = this, { colliders } = city, trouble = this.trouble = new Trouble(this, listener);
        this.blackout = new Blackout(this, listener);
        this.fleet = new Fleet(scene, random, city.parking);
        const sea = (x: number, z: number): number => seaHeight(x, z, scene.time, scene.sky.rain);
        this.player = new Player(this.fleet, colliders, sea);
        this.camera = new ChaseCamera(scene, colliders);
        this.effects = new Effects(scene);
        const everybody = (): Iterable<Actor> => this.everybody();
        this.arena = {
            colliders, random, effects: this.effects, range: new Range(colliders, this.fleet, everybody),
            fired: (by, weapon) => trouble.fired(by, weapon),
            struck: (on, strength) => { if (Math.hypot(on.x - this.player.x, on.z - this.player.z) < 20) listener.punch(strength); }
        };
        this.traffic = new Traffic(this.fleet, random);
        this.stands = new Stands(this.fleet, colliders);
        this.crowd = new Crowd(scene, this.arena);
        this.drivers = new Drivers(scene, this.fleet);
        this.heat = new Heat(scene, this.fleet, this.arena);
        this.missions = new Missions(scene, this.fleet, random);
        this.story = new Story(this);
        this.cab = new Cab(scene, colliders, random);
        this.finds = new Finds(colliders);
        this.services = new Services(this);
        this.combat = new Combat(scene, this.player, this.camera, this.arena, everybody, {
            empty: () => listener.empty(),
            reload: () => listener.reload(),
            hit: (actor, out) => trouble.wounded(actor, out)
        });
        this.roads = new Roads(this.fleet, this.player, colliders, this.effects, sea, {
            crash: (car, strength, speed) => trouble.crashed(car, strength, speed),
            curb: () => { this.camera.shake = Math.max(this.camera.shake, 0.25); },
            knocked: (car) => trouble.knocked(car),
            blast: (car) => trouble.burst(car),
            crime: (amount) => trouble.crime(amount)
        });
        this.crowd.reported = (amount, x, z) => this.heat.add(amount, x, z);
        this.player.stricken = (amount) => listener.hurt(amount);
        this.player.boarding.taken = (car) => trouble.taken(car);
        this.place(START.x, START.z, START.yaw);
        /* Yours: it waits by the curb */
        this.lastCar = this.park(FIRST_CAR, FIRST_SPOT.x, FIRST_SPOT.z, Math.PI);
        scene.fade = 0;
    }

    get leaving(): boolean { return this.blackout.active; }

    /* Everybody who is there, but who sits in a car */
    *everybody(): Generator<Actor> {
        yield this.player;
        yield* this.heat.patrols.officers;
        yield* this.story.stage.foes;
        yield* this.story.stage.guests;
        yield* this.crowd.walkers;
    }

    /* Puts the player somewhere, with a city around */
    place(x: number, z: number, yaw: number): void {
        this.combat.stop();
        this.player.put(x, z, yaw);
        this.camera.reset(this.player, yaw);
        this.traffic.fill(x, z);
        this.crowd.fill(x, z);
        this.stands.settle(this.player);
        this.effects.forget();
    }

    /* In front of the door of a place, the street before it */
    comeOut(kind: PlaceKind): void {
        const place = PLACES.find((other) => other.kind == kind)!;
        this.place(place.x, place.z, place.yaw + Math.PI);
        if (kind == PlaceKind.Home) this.lastCar = this.park(this.kept, place.carX, place.carZ, place.carYaw);
    }

    /* From what was saved: the story goes on, the player comes out of its home */
    restore(kept: Progress): void {
        const { player, combat, story, finds } = this;
        this.cash = kept.cash;
        this.kept = kept.car;
        for (const id of kept.story) story.done.add(id);
        for (const k of kept.finds) finds.found.add(k);
        for (const k of kept.outfits) this.outfits.add(k);
        player.costume = kept.costume;
        player.vitals.armor = kept.armor;
        combat.arsenal.restore(kept.weapons);
        if (kept.story.length > 1) this.comeOut(PlaceKind.Home);
    }

    progress(): Omit<Progress, "jobs" | "fares"> {
        const { player, combat, story, finds } = this;
        return { cash: this.cash, story: [...story.done], finds: [...finds.found], outfits: [...this.outfits], costume: player.costume, armor: Math.round(player.vitals.armor), weapons: combat.arsenal.save(), car: this.kept };
    }

    /* The car that waits at home from now on */
    keep(car: Car): void {
        const [r, g, b] = car.color;
        this.kept = { type: car.typeIndex, color: [r, g, b], finish: car.finish, tuned: car.tuned };
    }

    /* The kept one is brought to the player */
    deliver(): boolean {
        const { player, fleet } = this;
        if (player.car || this.story.inScene) return false;
        const i = Math.round(player.x / 92), x = Math.min(6, Math.max(0, i)) * 92 + (i == 0 ? -5.3 : 5.3), z = player.z + 9;
        if (!fleet.isFree(x, z, 3)) return false;
        this.lastCar = this.park(this.kept, x, z, Math.PI);
        return this.lastCar != null;
    }

    step(dt: number, aspect: number): void {
        const { scene, player, controls, heat, combat, camera, story, blackout } = this;
        scene.dt = dt;
        scene.time += dt;
        blackout.fade(dt);
        if (this.clock.update(dt, scene.sky)) this.listener.thunder();
        if (blackout.active || player.vitals.out || story.inScene) releaseControls(controls);

        if (controls.enter) this.useDoor();
        combat.step(dt, controls);
        if (player.car) player.ride(dt, controls);
        else player.walk(dt, controls, camera.yaw, combat.heading);
        if (player.drives && player.car!.rolls) this.lastCar = player.car;
        player.lookAround();
        releasePresses(controls);

        this.traffic.step(dt, scene.time, player, camera);
        this.stands.step(player, camera);
        this.roads.step(dt, scene.sky.wet, scene.time);
        this.trouble.meet(dt);
        if (!story.inScene && heat.step(dt, player, camera) && !blackout.active) blackout.detain();
        this.play(dt);
        blackout.survive(dt);

        camera.step(dt, controls, player, aspect, combat.aiming);
        this.write(dt);
    }

    /* Only the picture: the menu is open over a city that waits */
    look(dt: number, aspect: number): void {
        this.scene.dt = 0;
        this.clock.update(0, this.scene.sky);
        this.camera.step(dt, this.controls, this.player, aspect, this.combat.aiming);
        this.write(0);
    }

    /* Whatever runs is lost */
    giveUp(reason: string): void {
        const { missions, story, listener, cab } = this, { job } = missions;
        cab.stop();
        if (story.lose(reason) == Outcome.Lost) listener.task(Outcome.Lost, story.task!, 0, reason);
        if (!job) return;
        missions.abandon(reason);
        listener.task(Outcome.Lost, job, 0, reason);
    }

    leaveFor(what: () => void): void { this.blackout.start(what); }
    sleep(): void { this.blackout.sleep(); }
    /* A part of a mission is done */
    passed(): void { if (this.story.task) this.listener.task(Outcome.Step, this.story.task, 0, ""); }

    private useDoor(): void {
        const { player } = this;
        if (player.car) {
            /* Not in the air, not on the way */
            if (player.boards || player.car.speed > 9 || player.aloft) return;
            player.leave();
            this.listener.door();
        } else if (player.enter()) this.combat.stop();
    }

    private play(dt: number): void {
        const { missions, story, player, waypoint, cab, listener } = this, before = missions.job;
        if (waypoint && Math.hypot(player.x - waypoint.x, player.z - waypoint.z) < ARRIVED) this.waypoint = null;
        if (story.runs || !this.leaving) this.tell(story);
        if (this.leaving || story.runs) return;
        this.collect();
        const fare = cab.step(dt, player);
        if (fare == Fare.Paid) this.cash += cab.paid;
        if (fare != Fare.None) listener.fare(fare, cab.paid);
        if (cab.runs) return;
        const bonus = missions.bonus, outcome = missions.update(dt, player), job = missions.job || before;
        if (outcome == Outcome.None || !job) return;
        const won = outcome == Outcome.Won ? job.pay + bonus : 0;
        this.cash += won;
        listener.task(outcome, job, won, missions.reason);
    }

    private tell(story: Story): void {
        const outcome = story.step(this.scene.dt), { last } = story;
        if (outcome == Outcome.None || !last) return;
        const won = outcome == Outcome.Won ? last.pay : 0;
        this.cash += won;
        this.listener.task(outcome, story.task!, won, story.reason);
    }

    private collect(): void {
        const { finds, player } = this;
        if (player.car || finds.take(player.x, player.z) < 0) return;
        const all = finds.found.size == finds.all.length;
        this.cash += all ? ALL_LETTERS : LETTER;
        this.listener.found(finds.found.size, finds.all.length);
    }

    private park(kept: KeptCar, x: number, z: number, yaw: number): Car | null {
        const { fleet } = this;
        for (const car of fleet.moving) if (car.mode != CarMode.None && car.driver != Driver.Player && Math.hypot(car.x - x, car.z - z) < 5) { this.traffic.forget(car); fleet.remove(car); }
        const car = fleet.add(kept.type, x, z, yaw, Driver.Nobody, CarMode.Physical, kept.color);
        if (car) { car.finish = kept.finish; car.tuned = kept.tuned; }
        return car;
    }

    private write(dt: number): void {
        const { scene, player, fleet, missions, story } = this;
        this.effects.step(dt, fleet, player.x, player.z);
        fleet.write(scene.sky.lamps);
        player.write(scene.people);
        this.crowd.write();
        this.heat.patrols.write();
        this.drivers.write();
        story.stage.write(scene.people);
        scene.player.x = player.x; scene.player.y = player.y; scene.player.z = player.z; scene.player.yaw = player.yaw;
        missions.light(this);
        fillRadar(this);
    }
}
