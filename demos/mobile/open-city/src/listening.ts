/*
 * What is heard where the player is: the car, the sea, the wind, the rain, and who looks for it.
 */
import type { Ambience } from "./audio/sound.ts";
import { clamp } from "./core/math.ts";
import type { Game } from "./game/game.ts";
import { PLAN } from "./world/plan.ts";

const heard: Ambience = { driving: false, revs: 0, load: 0, slip: 0, speed: 0, siren: 0, sea: 0, wind: 0, rain: 0, horn: false, wet: 0, rotor: 0 };

/* Always the same object, filled again */
export function listen({ player, scene, heat }: Game, horn: boolean): Ambience {
    const { car } = player, { sky } = scene, { car: spotter } = heat.spotter;
    heard.driving = car != null; heard.revs = car ? car.rpm : 0; heard.load = car ? car.pedals.throttle : 0; heard.slip = car ? car.slip : 0;
    heard.speed = car ? car.speed : 0; heard.horn = horn; heard.siren = heat.patrolCount ? clamp(1 - heat.nearest / 160, 0, 1) : 0;
    /* The two shores */
    const shore = Math.min(player.x - PLAN.SHORE + 40, PLAN.X1 + 30 - player.x);
    heard.sea = clamp(1 - shore / 170, 0.04, 1); heard.wind = Math.hypot(sky.windX, sky.windZ);
    heard.rain = sky.rain; heard.wet = sky.wet;
    const over = spotter ? Math.hypot(spotter.x - player.x, spotter.y - player.y, spotter.z - player.z) : Infinity;
    heard.rotor = Math.max(car && car.flies ? car.spool : 0, 0.8 * clamp(1 - over / 160, 0, 1));
    return heard;
}
