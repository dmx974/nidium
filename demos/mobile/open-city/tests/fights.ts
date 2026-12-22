/*
 * Fists, weapons, the lock, those who watch, and the officers who come for it.
 */
import type { Game } from "../src/game/game.ts";
import { Weapon } from "../src/game/combat/weapons.ts";
import { Mood } from "../src/game/people/walker.ts";
import type { Walker } from "../src/game/people/walker.ts";
import { DT, run } from "./game.ts";
import type { Report } from "./report.ts";

/* Somebody put in front of the player, on the sand */
function bring(game: Game, ahead: number): Walker {
    const { player, crowd } = game, who = crowd.walkers.find((w) => w.alive)!;
    who.appear(player.x + Math.sin(player.yaw) * ahead, player.y, player.z + Math.cos(player.yaw) * ahead, player.yaw + Math.PI);
    who.become(Mood.Idles, 0);
    return who;
}

export function checkFights(game: Game, report: Report): void {
    const { player, combat, heat, crowd } = game, { arsenal } = combat;
    game.place(-46, 40, 0);
    let who = bring(game, 1);
    run(game, DT);
    for (let k = 0; k < 14 && !who.out; k++) { bringBack(game, who, 1); run(game, 0.7, { attack: true }, () => who.out); }
    report("fists put somebody on the ground", who.out && who.mood == Mood.Lies);

    arsenal.give(Weapon.Pistol, 36);
    arsenal.select(Weapon.Pistol);
    game.place(-46, 40, 0);
    who = bring(game, 12);
    run(game, DT, { aim: true });
    report("aiming locks on who is in front", combat.aiming && combat.target == who);
    const before = arsenal.rounds;
    run(game, 3, { attack: true }, () => who.out);
    report("shots reach who is locked", who.out && arsenal.rounds < before, `${before - arsenal.rounds} rounds`);
    report("those who heard it are afraid", crowd.walkers.some((w) => w.alive && !w.calm && !w.out));
    run(game, 9);
    report("somebody called, and patrols come", heat.stars > 0, `${heat.stars} stars`);
    run(game, DT, { aim: true });

    heat.add(3, player.x, player.z);
    player.vitals.restore();
    run(game, 40, {}, () => player.vitals.health < 80);
    report("officers with three stars fire", player.vitals.health < 100 && heat.patrols.officers.some((officer) => officer.alive), `${player.vitals.health.toFixed(0)} of 100 left`);
    heat.clear();
    player.vitals.restore();
    arsenal.restore([]);
}

function bringBack(game: Game, who: Walker, ahead: number): void {
    const { player } = game;
    if (who.out) return;
    who.become(Mood.Idles, 0);
    who.halt();
    who.x = player.x + Math.sin(player.yaw) * ahead; who.z = player.z + Math.cos(player.yaw) * ahead;
}
