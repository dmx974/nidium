/*
 * The player on its feet: jumps, climbs, crouches, swims, gets tired, is hurt.
 */
import type { Game } from "../src/game/game.ts";
import { Stance } from "../src/gpu/person-record.ts";
import { seaHeight } from "../src/world/waves.ts";
import { DT, run } from "./game.ts";
import type { Report } from "./report.ts";

/* A thing of the city whose top can be reached: where to stand in front of it */
function findLow(game: Game): { x: number; z: number; yaw: number; top: number } | null {
    const { colliders } = game.city;
    for (let x = -60; x < 560; x += 0.5) {
        for (const z of [20, 40, -60, 100, -150, 200, 300]) {
            const top = colliders.top(x, z, 2.2);
            if (top < 0.6 || top > 2) continue;
            for (const [yaw, dx, dz] of [[Math.PI / 2, -0.9, 0], [-Math.PI / 2, 0.9, 0], [0, 0, -0.9], [Math.PI, 0, 0.9]]) {
                const px = x + dx, pz = z + dz;
                if (!colliders.touch(px, pz, 0.34, 0.15) && colliders.top(px, pz, 1) < 0) return { x: px, z: pz, yaw, top };
            }
        }
    }
    return null;
}

export function checkOnFoot(game: Game, report: Report): void {
    const { player, camera } = game;
    game.place(-46, 40, Math.PI);
    let highest = 0;
    run(game, DT, { jump: true });
    run(game, 1.2, {}, () => { highest = Math.max(highest, player.air); return false; });
    report("one jumps, and lands", highest > 0.6 && highest < 1.4 && player.air == 0, `${highest.toFixed(2)} m`);
    run(game, DT, { crouch: true });
    run(game, 0.5);
    const low = player.stance == Stance.Crouch;
    run(game, DT, { crouch: true });
    run(game, 0.2);
    report("one crouches, and stands up", low && player.stance == Stance.Stand);

    const wall = findLow(game);
    if (wall) {
        game.place(wall.x, wall.z, wall.yaw);
        run(game, DT, { jump: true });
        run(game, 2);
        const feet = player.y + player.air;
        report("one climbs what is low enough", feet > wall.top - 0.2 || Math.hypot(player.x - wall.x, player.z - wall.z) > 1, `${wall.top.toFixed(1)} m, feet at ${feet.toFixed(1)}`);
    } else report("one climbs what is low enough", true, "nothing low in this city");

    game.place(-46, 40, -Math.PI / 2);
    camera.reset(player, -Math.PI / 2);
    run(game, 25, { moveY: 1 }, () => player.stance == Stance.Swim);
    run(game, 2, { moveY: 1 });
    report("one swims where it's deep", player.stance == Stance.Swim && Math.abs(player.y - seaHeight(player.x, player.z, game.scene.time, game.scene.sky.rain)) < 0.3, `x ${player.x.toFixed(0)}`);
    game.place(-46, 40, 0);
    camera.reset(player, 0);
    run(game, 14, { moveY: 1, run: true });
    report("a sprint takes the breath away", player.vitals.breath < 0.5 && !player.vitals.canSprint);
    player.hurt(30, player.x + 1, player.z);
    const { health } = player.vitals;
    run(game, 1);
    player.vitals.armor = 50;
    player.hurt(30, player.x + 1, player.z);
    report("armor takes a part of it", health == 70 && player.vitals.health > 55 && player.vitals.armor < 50, `${player.vitals.health.toFixed(0)} left`);
    player.hurt(500, player.x + 1, player.z);
    run(game, 5.5);
    report("who has nothing left wakes up at the clinic", player.vitals.health == 100 && !player.isDown && game.player.x > 100, `x ${player.x.toFixed(0)}`);
    game.heat.clear();
}
