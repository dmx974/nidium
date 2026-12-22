/* Dawn temples : the first four ideas. Each level has the route which proves it can be finished. */

import type { Level } from "./level.ts";

export const DAWN: Level[] = [
    { name: "First Light", hint: "Drag to tilt the world", par: 14, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 9, 6); b.wall(-2.85, -2.5, 9); b.wall(2.85, -2.5, 9); b.bar(0, -2.4, 6);
        b.floor(0, 9, 19, 3.2);
        b.floor(3, 19, 24, 9.2); b.bar(3, 23.85, 3, 0); b.wall(-1.45, 19, 24);
        b.floor(6, 24, 36, 3.2);
        b.floor(6, 36, 43, 6); b.wall(3.15, 36, 43); b.wall(8.85, 36, 43); b.bar(6, 42.85, 6);
        b.crystals([[0, 4], [0, 12], [0, 16], [3, 21.5], [6, 28], [6, 33]]);
        b.checkpoint(6, 25);
        b.goal(6, 40);
        b.route([{ x: 0, s: 4 }, { x: 0, s: 16 }, { x: 0, s: 21 }, { x: 3, s: 21.5 }, { x: 6, s: 23 }, { x: 6, s: 33 }, { x: 6, s: 40 }]);
    } },

    { name: "The Step", hint: "Tap to jump. Jump late, even off the edge", par: 14, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 9, 4.5); b.bar(0, -2.4, 4.5);
        b.floor(0, 10.6, 18, 4);
        b.floor(0, 20, 26, 4);
        b.floor(0, 27.4, 34, 4, 0.8);
        b.floor(0, 36.2, 45, 5, 0.8); b.bar(0, 44.85, 5, 0.8);
        b.crystals([[0, 6], [0, 9.8, 0.8], [0, 14], [0, 19, 0.8], [0, 23], [0, 31, 0.8], [0, 35.3, 1.6]]);
        b.checkpoint(0, 21.5);
        b.goal(0, 42, 0.8);
        b.route([{ x: 0, s: 8.4, jump: true, r: 0.5 }, { x: 0, s: 14 }, { x: 0, s: 17.4, jump: true, r: 0.5 }, { x: 0, s: 23 },
            { x: 0, s: 25.4, jump: true, r: 0.5 }, { x: 0, s: 30 }, { x: 0, s: 33.4, jump: true, r: 0.5, speed: 6 }, { x: 0, s: 42 }]);
    } },

    { name: "Long Way Up", hint: "Slopes: gather speed before the climb", par: 16, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 8, 5); b.bar(0, -2.4, 5);
        b.ramp(0, 8, 0, 16, 2.4, 3.6); b.wall(-1.9, 4, 8); b.wall(1.9, 4, 8);
        b.floor(0, 16, 22, 5, 2.4);
        b.ramp(0, 22, 2.4, 32, -0.6, 3.6);
        b.floor(0, 32, 38, 4, -0.6);
        b.ramp(0, 40, -0.2, 47, 2.0, 3.6);
        b.floor(0, 47, 54, 6, 2.0); b.bar(0, 53.85, 6, 2);
        b.crystals([[0, 5], [0, 12, 1.2], [0, 19, 2.4], [0, 27, 0.9], [0, 35, -0.6], [0, 39, 0.7], [0, 44, 1.1]]);
        b.checkpoint(0, 19, 2.4);
        b.goal(0, 51, 2);
        b.route([{ x: 0, s: 7, speed: 7 }, { x: 0, s: 16, speed: 7 }, { x: 0, s: 19 }, { x: 0, s: 32, speed: 6 },
            { x: 0, s: 37.6, jump: true, speed: 7, r: 0.6 }, { x: 0, s: 47, speed: 7 }, { x: 0, s: 51 }]);
    } },

    { name: "Stepping Stones", hint: "Wait for the stone, then ride it", par: 26, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 7, 5); b.bar(0, -2.4, 5);
        b.floor(0, 7, 10, 3, 0, { move: { dx: 0, dy: 0, dz: -7, period: 6, phase: 0 } });
        b.floor(0, 17, 23, 5);
        b.floor(-2, 23.1, 26.4, 3.4, 0, { move: { dx: 4, dy: 0, dz: 0, period: 8, phase: 0.3 } });
        b.floor(0, 26.6, 32, 5);
        b.floor(0, 32.1, 35.3, 3.2, 0, { move: { dx: 0, dy: 3, dz: 0, period: 6, phase: 0 } });
        b.floor(0, 35.5, 45, 5, 3); b.bar(0, 44.85, 5, 3);
        b.crystals([[0, 4], [0, 12, 0.1], [0, 20], [0, 29], [0, 33.7, 1.6], [0, 39, 3]]);
        b.checkpoint(0, 19); b.checkpoint(0, 29);
        b.goal(0, 42, 3);
        const st = b.world.dynamic;
        b.route([{ x: 0, s: 6.2, wait: { solid: st[0], at: 0 } }, { x: 0, s: 8.5, speed: 5, r: 0.6, hold: { solid: st[0], at: 1 } },
            { x: 0, s: 20 }, { x: 0, s: 22.3, wait: { solid: st[1], at: 0.5 } },
            { x: 0, s: 27.6, speed: 4, across: st[1] }, { x: 0, s: 29 }, { x: 0, s: 31.3, wait: { solid: st[2], at: 0 } },
            { x: 0, s: 33.7, speed: 3, r: 0.5, hold: { solid: st[2], at: 1 } }, { x: 0, s: 38 }, { x: 0, s: 42 }]);
    } }
];
