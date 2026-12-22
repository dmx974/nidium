/* The physics alone : nothing goes through anything at high speed, and the frame rate changes nothing */

import { emptyWorld } from "../src/game/builder.ts";
import { solid, RADIUS } from "../src/game/physics.ts";
import { Sim } from "../src/game/sim.ts";

export type Report = (name: string, ok: boolean, detail?: string) => void;

/* A marble sent at |speed| against a thin box : the lowest (or farthest) place it reached, and where it ends */
function thrown(speed: number, frame: number, axis: "down" | "ahead"): { worst: number; end: number } {
    const world = emptyWorld();
    world.killY = -200;
    world.start = [0, axis === "down" ? 40 : RADIUS, 0];
    world.solids.push(solid(0, -0.1, -10, 30, 0.1, 30));
    if (axis === "ahead") world.solids.push(solid(0, 1, -12, 8, 1, 0.1));
    const sim = new Sim(world), m = sim.marble;
    if (axis === "down") m.vy = -speed;
    else m.vz = -speed;
    let worst = Infinity;
    // Two seconds of frames, counted so that both rates run the same time
    for (let i = 0; i < Math.round(2 / frame); i++) {
        sim.advance(frame, 0, 0);
        worst = Math.min(worst, axis === "down" ? m.y : m.z);
    }
    return { worst, end: axis === "down" ? m.y : m.z };
}

export function checkPhysics(report: Report): void {
    for (const frame of [1 / 60, 1 / 20]) {
        const fps = Math.round(1 / frame);
        const low = thrown(60, frame, "down").worst;
        report(`a fall at 60 m/s lands on a floor 20 cm thick (${fps} fps)`, low > RADIUS * 0.3, `lowest y ${low.toFixed(2)}`);
        const far = thrown(35, frame, "ahead").worst;
        report(`a marble at 35 m/s stops at a wall 20 cm thick (${fps} fps)`, far > -12, `farthest z ${far.toFixed(2)}`);
    }
    const a = thrown(12, 1 / 60, "down").end, b = thrown(12, 1 / 20, "down").end;
    report("the same fall at 60 and 20 fps", Math.abs(a - b) < 0.05, `${a.toFixed(3)} / ${b.toFixed(3)}`);
}
