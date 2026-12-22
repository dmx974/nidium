/*
 * From the game to the store, a few times a second: rounded, for what didn't change to stay the same.
 */
import { WEAPONS, isGun } from "./game/combat/weapons.ts";
import type { Game } from "./game/game.ts";
import type { JobStatus } from "./game/missions.ts";
import { SERVICE } from "./game/services.ts";
import { Shape } from "./physics/car-types.ts";
import { PEOPLE } from "./game/story/cast.ts";
import type { GameStore, JobView, LineView, ServiceView, WeaponView } from "./store.ts";
import { placeName } from "./world/names.ts";

const status: JobStatus = { title: "", objective: "", seconds: 0, progress: -1, place: 0 };
const steps = (value: number, step: number): number => Math.round(value / step) * step;

/* The one that is there when it says the same: nothing that shows it is made again */
function same<T>(before: T, after: T): T {
    return JSON.stringify(before) == JSON.stringify(after) ? before : after;
}

function readJob({ story, cab, missions, player }: Game): JobView | null {
    const runs = story.runs ? story : cab.runs ? cab : missions.job ? missions : null, { goal } = runs ?? missions;
    if (!runs || story.inScene) return null;
    runs.describe(status);
    return { ...status, progress: status.progress < 0 ? -1 : steps(status.progress, 0.025), meters: goal ? steps(Math.hypot(goal.x - player.x, goal.z - player.z), 10) : -1 };
}

function readLine({ story }: Game): LineView | null {
    const { line } = story.stage;
    return line && { name: PEOPLE[line.who].name, color: PEOPLE[line.who].color, text: line.text };
}

function readWeapon({ combat: { arsenal } }: Game): WeaponView {
    const { name, icon } = WEAPONS[arsenal.current], free = !isGun(arsenal.current);
    return { name, icon, rounds: free ? -1 : arsenal.rounds, pocket: arsenal.pocket };
}

/* A door first, then the cab one sits in, then the mission that was just lost */
export function readService(game: Game, retries: boolean): ServiceView | null {
    const { services, cab, story, missions, player } = game;
    if (story.inScene) return null;
    /* The story goes first at its door */
    const { here } = services, { goal } = story, service = here && !(goal && Math.hypot(goal.x - here.x, goal.z - here.z) < 5) ? SERVICE[here.kind] : null;
    if (service) return { action: service.action, icon: service.icon };
    if (cab.runs) return { action: "End shift", icon: "ion-close-round" };
    if (cab.canStart(player) && !story.runs && !missions.job) return { action: "Shift", icon: "ion-android-hand" };
    return retries && !story.runs && !game.leaving ? { action: "Retry", icon: "ion-loop" } : null;
}

export function tellStore(store: GameStore, game: Game, retries: boolean, resolution: string): void {
    const { player, heat, combat, clock, story, finds } = game, { car, vitals } = player;
    store.$patch({
        driving: car != null && !player.boards, canEnter: player.canEnter, carName: car ? car.type.name : "",
        craft: car?.type.shape ?? Shape.Car, altitude: car && car.flies ? Math.max(0, Math.round(car.y)) : 0,
        speed: car ? Math.round(car.speed * 3.6) : 0, gear: car ? (car.forwardSpeed < -0.5 ? -1 : car.gear) : 0, revs: car ? Math.round(car.rpm * 20) : 0,
        health: Math.ceil(vitals.health), armor: Math.ceil(vitals.armor), breath: steps(vitals.breath * 100, 5),
        weapon: same(store.weapon, readWeapon(game)), carries: combat.arsenal.list.length > 1, aiming: combat.aiming, crouched: player.foot.crouched,
        service: same(store.service, readService(game, retries)), line: same(store.line, readLine(game)), scene: story.inScene, job: same(store.job, readJob(game)),
        cash: Math.round(game.cash), stars: heat.stars, fading: Math.round(heat.fading * 10), held: Math.round(heat.heldAmount * 10),
        hour: Math.floor(clock.hour * 12) / 12, weather: clock.weather, waypoint: game.waypoint ? game.waypoint.name : "", street: placeName(player.x, player.z),
        story: same(store.story, [...story.done]), finds: finds.found.size, resolution
    });
}
