/*
 * What the minimap shows around the player.
 */
import { BLIPS } from "../gpu/limits.ts";
import type { Scene } from "../gpu/scene.ts";
import { CarMode, Driver } from "../physics/car.ts";
import type { Game } from "./game.ts";
import { JOBS } from "./jobs.ts";
import { along, findRoute } from "./route.ts";
import type { Corner } from "./route.ts";

/* Meters around the player, and the dots of the way to a goal */
const NEAR = 150, DOTS = 7;

enum Blip { Dot, Edge, Arrow }

const AMBER = [1, 0.62, 0.15], CORAL = [1, 0.32, 0.24], WHITE = [1, 1, 1], RED = [1, 0.16, 0.12], BLUE = [0.25, 0.55, 1], VIOLET = [0.70, 0.55, 1];

export function fillRadar(game: Game): void {
    const { scene, player, fleet, heat, missions, story, cab, waypoint, camera } = game, { minimap, time } = scene;
    minimap.blipCount = 0;
    minimap.turn = Math.PI - camera.yaw;
    minimap.searchRadius = heat.level > 0 ? heat.radius : 0;
    /* The first one is the middle of the circle that is searched */
    if (heat.level > 0) put(scene, heat.lastX, heat.lastZ, Blip.Dot, 0.01, RED);
    const goal = story.goal ?? cab.goal ?? missions.goal, busy = story.runs || cab.runs || missions.job != null, to = goal ?? waypoint;
    if (to) for (const point of wayTo(player.x, player.z, to.x, to.z)) put(scene, point.x, point.z, Blip.Dot, 1.7, goal ? CORAL : VIOLET);
    if (goal) put(scene, goal.x, goal.z, Blip.Edge, 5, CORAL);
    else if (!busy) {
        if (story.marker) put(scene, story.marker.x, story.marker.z, Blip.Edge, 5.5, CORAL);
        for (const job of JOBS) if (Math.hypot(job.start.x - player.x, job.start.z - player.z) < NEAR) put(scene, job.start.x, job.start.z, Blip.Dot, 4, AMBER);
    }
    if (waypoint) put(scene, waypoint.x, waypoint.z, Blip.Edge, 5, VIOLET);
    for (const car of fleet.moving) {
        if (car.mode == CarMode.None || car.driver == Driver.Player) continue;
        if (car.driver == Driver.Officer) put(scene, car.x, car.z, Blip.Edge, 3.6, Math.floor(time * 4 + car.index) % 2 ? RED : BLUE);
        else if (car.driver == Driver.Rival) put(scene, car.x, car.z, Blip.Dot, 3.5, goal ? AMBER : WHITE);
    }
    for (const foe of story.stage.foes) if (!foe.out) put(scene, foe.x, foe.z, Blip.Dot, 3, RED);
    put(scene, player.x, player.z, Blip.Arrow, 6, WHITE);
}

/* The next dots of the way, worked out again when one moved by some meters */
const way = { key: "", points: [] as Corner[] };

function wayTo(x: number, z: number, toX: number, toZ: number): readonly Corner[] {
    const key = [x, z, toX, toZ].map((v) => Math.round(v / 6)).join();
    if (key == way.key) return way.points;
    way.key = key;
    way.points = [];
    if (Math.hypot(toX - x, toZ - z) < 30) return way.points;
    for (const point of along(findRoute(x, z, toX, toZ), 16)) if (way.points.push(point) == DOTS) break;
    return way.points;
}

function put(scene: Scene, x: number, z: number, kind: Blip, radius: number, color: readonly number[]): void {
    const { minimap } = scene;
    /* The arrow of the player always finds its place */
    if (minimap.blipCount >= BLIPS - (kind == Blip.Arrow ? 0 : 1)) return;
    const o = minimap.blipCount++ * 8, b = minimap.blips;
    b[o] = x; b[o + 1] = z; b[o + 2] = kind; b[o + 3] = radius;
    b[o + 4] = color[0]; b[o + 5] = color[1]; b[o + 6] = color[2]; b[o + 7] = 1;
}
