/*
 * Plays a mission of the story as somebody would: walks to the door, drives along the roads, fights who stands there.
 * A hurried one is put where it has to be instead: the script is checked, not the way there.
 */
import { angleTo } from "../src/core/math.ts";
import { Autopilot } from "../src/game/autopilot.ts";
import { Weapon } from "../src/game/combat/weapons.ts";
import type { Game } from "../src/game/game.ts";
import type { Mission } from "../src/game/story/mission.ts";
import { releaseControls } from "../src/input/controls.ts";
import { CarMode, Driver } from "../src/physics/car.ts";
import type { Car } from "../src/physics/car.ts";
import { PLAN, nodeX } from "../src/world/plan.ts";
import { DT } from "./game.ts";

interface Spot { readonly x: number; readonly z: number }

/* On foot from there, and from there out of the car */
const WALKS = 45, STOPS = 17;
/* How far it stays behind who must not see it */
const TAIL = 45, CLOSE = 12;
/* What it tries against a wall, a second each: across, along */
const ROUND = [[1, 0.2], [1, 0.2], [0, -1], [-1, 0.2], [-1, 0.2], [-1, 0.2], [0, 1]] as const;
/* What the objectives ask, by their words */
const TAILS = /Follow|Too close|Too far/, CHASES = /Stay on Crowe|Follow|Too close|Too far|Checkpoint/, FIGHTS = /left$|Moss down|Clear the door|Get past|strike/;
const TAKES = /^Walk to the Mistral|^Take the silver/, AFOOT = /^Get out|^Tell them|^Hold still|^Take the ledger/, NEEDS_CAR = /car|Drive to|Hide Dalia|Bring the Saeta|Checkpoint|Follow|Too close|Too far|Stay on/;

export interface Played { readonly won: boolean; readonly seconds: number; readonly reason: string; readonly said: string[]; readonly asked: string[] }

export class Bot {
    private pilot: Autopilot | null = null;
    /* Seconds behind somebody who doesn't move */
    private waited = 0;
    /* Seconds against a wall */
    private held = 0;
    private fromX = 0; private fromZ = 0;

    constructor(private readonly game: Game, private readonly hurried: boolean) {}

    /* Until it's won or lost, or for so many seconds of the game */
    play(mission: Mission, longest: number): Played {
        const { game } = this, { story, player } = game, said: string[] = [], asked: string[] = [];
        while (game.leaving) game.step(DT, 0.46);
        game.heat.clear();
        player.heal(100);
        game.place(mission.start.x, mission.start.z, 0);
        story.begin(mission);
        let t = 0;
        for (; t < longest && story.runs; t += DT) {
            const { line, objective } = story.stage;
            if (line && said[said.length - 1] != line.text) said.push(line.text);
            if (objective && asked[asked.length - 1] != objective && asked.length < 200) asked.push(objective);
            releaseControls(game.controls);
            if (story.inScene) { if (this.hurried) story.skip(); }
            else if (!game.leaving) this.decide();
            game.step(DT, 0.46);
        }
        releaseControls(game.controls);
        return { won: story.done.has(mission.id), seconds: Math.round(t), reason: story.runs ? "still at: " + story.stage.objective : story.reason, said, asked };
    }

    private decide(): void {
        const { game, hurried } = this, { story, player, heat } = game, { objective, goal, foes } = story.stage;
        if (heat.level > 0 && (hurried || !goal)) { heat.clear(); return; }
        const foe = foes.find((other) => !other.out && Math.hypot(other.x - player.x, other.z - player.z) < 60);
        if (foe && FIGHTS.test(objective)) {
            if (hurried) foe.hurt(500, player.x, player.z); else this.fight(foe, /strike/.test(objective));
            return;
        }
        if (/slides$/.test(objective)) { this.slide(); return; }
        if (!goal) { if (player.car && /Shake off/.test(objective)) this.flee(); return; }
        if (hurried) this.jump(goal, objective); else this.travel(goal, objective);
    }

    private jump(goal: Spot, objective: string): void {
        const { game } = this, { player } = game, { car } = player;
        if (TAKES.test(objective)) {
            const theirs = game.fleet.moving.find((other) => other.mode != CarMode.None && Math.hypot(other.x - goal.x, other.z - goal.z) < 1);
            if (theirs) player.sit(theirs);
        } else if (!car && NEEDS_CAR.test(objective)) this.fetch(goal);
        else if (car && !AFOOT.test(objective)) {
            /* Behind who drives, never in the same place: two cars that overlap throw each other away */
            const behind = TAILS.test(objective) ? TAIL : /Stay on/.test(objective) ? CLOSE : 0;
            car.x = goal.x; car.z = goal.z - behind;
            car.vx = car.vz = 0;
        } else if (car || Math.hypot(player.x - goal.x, player.z - goal.z) > 1) player.put(goal.x, goal.z, 0);
    }

    private travel(goal: Spot, objective: string): void {
        const { player, controls } = this.game, { car } = player, far = Math.hypot(goal.x - player.x, goal.z - player.z), chases = CHASES.test(objective), takes = TAKES.test(objective);
        if (!car) {
            if (takes && player.near && far < 3) controls.enter = true;
            else if (!takes && (far > WALKS || NEEDS_CAR.test(objective))) this.fetch(goal);
            else if (takes && far > WALKS) player.put(goal.x + 2.2, goal.z, 0);
            else this.walk(goal, 0.3, far > 12);
            return;
        }
        if (!player.drives) return;
        if (!NEEDS_CAR.test(objective) && far < STOPS) {
            if (car.speed > 2) controls.brake = 1; else controls.enter = true;
            return;
        }
        if (!chases && far < 5) { controls.brake = car.forwardSpeed > 0.5 ? 1 : 0; return; }
        this.steer(goal, TAILS.test(objective) ? Math.max(0, Math.min(20, (far - 30) * 0.8)) : chases ? 26 : Math.min(15, Math.max(3, far * 0.55)));
    }

    /* Along the roads, with the pedals of the player */
    private steer(goal: Spot, pace: number): void {
        const { player, controls } = this.game, car = player.car!;
        if (this.pilot?.car != car) { this.pilot = new Autopilot(car); this.pilot.lane = PLAN.LANE; }
        const { pilot } = this, { pedals } = car;
        /* Patient for four seconds, then it goes round for as long */
        const follows = this.follows(car);
        this.waited = follows || this.waited > 4 ? this.waited + DT : 0;
        if (this.waited > 8) this.waited = 0;
        const blocked = follows && this.waited < 4;
        pilot.goalX = goal.x; pilot.goalZ = goal.z; pilot.pace = blocked ? 0 : pace;
        pilot.step(DT);
        if (pilot.lost > 9) pilot.recover();
        controls.steer = -pedals.steer; controls.throttle = pedals.throttle; controls.brake = pedals.brake; controls.handBrake = pedals.handBrake;
    }

    /* Somebody is right ahead of it, and not faster */
    private follows(car: Car): boolean {
        const s = Math.sin(car.yaw), c = Math.cos(car.yaw), sees = 7 + car.speed * 0.95;
        return this.game.fleet.moving.some((other) => {
            const dx = other.x - car.x, dz = other.z - car.z, along = dx * s + dz * c;
            return other != car && other.mode != CarMode.None && along > 0 && along < sees && Math.abs(dx * c - dz * s) < 2 && other.vx * s + other.vz * c < car.speed + 0.5;
        });
    }

    private walk(goal: Spot, stops: number, runs: boolean): void {
        const { player, controls } = this.game, d = Math.hypot(goal.x - player.x, goal.z - player.z);
        this.look(goal);
        controls.moveY = d > stops ? Math.min(1, d * 0.5 + 0.2) : 0;
        controls.run = runs;
        /* Something is in the way: round it, by one side then the other */
        const moved = Math.hypot(player.x - this.fromX, player.z - this.fromZ);
        if (moved > 2.5 || d <= stops) { this.held = 0; this.fromX = player.x; this.fromZ = player.z; }
        else this.held += DT * (this.held > 0.5 ? 1 : 0.35);
        if (this.held > 0.5) {
            const [across, along] = ROUND[Math.floor(this.held) % ROUND.length];
            controls.moveX = across; controls.moveY = along; controls.jump = along == 1;
        }
    }

    private look(at: Spot): void {
        const { player, controls, camera } = this.game;
        controls.lookX = -angleTo(camera.yaw, Math.atan2(at.x - player.x, at.z - player.z)) * 0.3;
    }

    private fight(foe: Spot, byHand: boolean): void {
        const { player, controls, combat } = this.game, { arsenal } = combat, gun = !byHand && arsenal.has(Weapon.Pistol), d = Math.hypot(foe.x - player.x, foe.z - player.z);
        if (player.car) { controls.brake = 1; controls.enter = player.car.speed < 2 && player.drives; return; }
        if (gun && arsenal.current != Weapon.Pistol) { arsenal.select(Weapon.Pistol); return; }
        if (d > (gun ? 24 : 1.3)) { this.walk(foe, 1, true); return; }
        this.look(foe);
        controls.attack = true;
    }

    private slide(): void {
        const { player, controls } = this.game;
        if (!player.drives) return;
        controls.throttle = 1; controls.steer = 1; controls.handBrake = player.car!.speed > 7;
    }

    private flee(): void {
        const { x, z } = this.game.player;
        this.steer({ x: nodeX(x > 280 ? 1 : 5), z: z > 0 ? -420 : 420 }, 27);
    }

    /* A car on the side of the street that goes there */
    private fetch(goal: Spot): void {
        const { player, fleet } = this.game, up = goal.z > player.z, column = Math.min(PLAN.NX, Math.max(0, Math.round(player.x / PLAN.PX)));
        const car = fleet.add(1, nodeX(column) + (up ? -PLAN.LANE : PLAN.LANE), player.z, up ? 0 : Math.PI, Driver.Player, CarMode.Physical);
        if (car) player.sit(car);
    }
}
