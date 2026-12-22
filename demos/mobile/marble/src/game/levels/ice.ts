/* Aurora ice : ice, wind, magnets, and all of it. Each level has the route which proves it can be finished. */

import type { Level } from "./level.ts";

export const ICE: Level[] = [
    { name: "Black Ice", hint: "Ice keeps you going. Brake early", par: 18, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 7, 5); b.bar(0, -2.4, 5);
        b.floor(0, 7, 20, 4, 0, { mat: "ice" }); b.wall(-2.1, 7, 20); b.wall(2.1, 7, 20);
        b.floor(3, 20, 26, 10, 0, { mat: "ice" }); b.bar(1.1, 25.85, 6.2); b.wall(7.85, 20, 26); b.wall(-2.1, 20, 26);
        b.floor(6, 26, 36, 3.4, 0, { mat: "ice" }); b.wall(4.2, 33, 36); b.wall(7.8, 33, 36);
        b.floor(6, 36, 40, 4);
        b.floor(6, 41.5, 49, 4, 0, { mat: "ice" });
        b.floor(6, 49, 55, 5); b.bar(6, 54.85, 5); b.wall(3.65, 49, 55); b.wall(8.35, 49, 55);
        b.crystals([[0, 10], [0, 16], [3, 23], [6, 29], [6, 34], [6, 40.8, 0.8], [6, 46]]);
        b.checkpoint(6, 38);
        b.goal(6, 52);
        b.route([{ x: 0, s: 6, speed: 4 }, { x: 0, s: 18, speed: 4 }, { x: 0.5, s: 22.5, speed: 3 }, { x: 6, s: 23, speed: 3 }, { x: 6, s: 28, speed: 3 },
            { x: 6, s: 37.5, speed: 4 }, { x: 6, s: 39.5, jump: true, speed: 4.5, r: 0.5 }, { x: 6, s: 46, speed: 4 }, { x: 6, s: 52, speed: 3 }]);
    } },

    { name: "Crosswind", hint: "Lean into the wind. Gusts come and go", par: 18, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 7, 5); b.bar(0, -2.4, 5);
        b.floor(0, 7, 20, 2.8);
        b.wind(0, 8, 19, 8, 4);
        b.floor(0, 20, 24, 4.5);
        b.floor(0, 24, 37, 2.6);
        b.wind(0, 25, 36, 8, -5, { gust: 4.5 });
        b.floor(0, 37, 40, 4.5);
        b.floor(0, 41.8, 50, 3.2);
        b.wind(0, 39, 46, 8, 3.5);
        b.floor(0, 50, 56, 5); b.bar(0, 55.85, 5); b.wall(-2.35, 50, 56); b.wall(2.35, 50, 56);
        b.crystals([[0, 10], [0, 16], [0, 22], [0, 28], [0, 33], [0, 41, 0.8], [0, 46]]);
        b.checkpoint(0, 22); b.checkpoint(0, 38.5);
        b.goal(0, 53);
        b.route([{ x: 0, s: 6 }, { x: 0, s: 19, speed: 4.5 }, { x: 0, s: 22 }, { x: 0, s: 36, speed: 4.5 },
            { x: 0, s: 39.4, jump: true, speed: 5, r: 0.5 }, { x: 0, s: 47 }, { x: 0, s: 53 }]);
    } },

    { name: "Lodestone", hint: "Magnets pull while they glow", par: 22, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 7, 5); b.bar(0, -2.4, 5);
        b.floor(0, 7, 20, 3);
        b.magnet(5, 12, 0.6, 9, 6, 4, 0);
        b.magnet(-5, 17, 0.6, 9, 6, 4, 0.5);
        b.floor(0, 20, 25, 4.5);
        const pull = b.magnet(0, 34, 2.6, 17, 11, 3.2, 0);
        b.floor(0, 28.8, 37, 4.5);
        b.floor(0, 37, 48, 2.6);
        b.magnet(4.5, 42.5, 0.6, 10, 5.5, 3, 0);
        b.floor(0, 48, 55, 5); b.bar(0, 54.85, 5); b.wall(-2.35, 48, 55); b.wall(2.35, 48, 55);
        b.crystals([[0, 10], [0, 15], [0, 22], [0, 26.8, 1.1], [0, 33], [0, 41], [0, 45]]);
        b.checkpoint(0, 22); b.checkpoint(0, 34);
        b.goal(0, 52);
        b.route([{ x: 0, s: 6 }, { x: 0, s: 19, speed: 4.5 }, { x: 0, s: 21.5, glow: pull }, { x: 0, s: 24.4, jump: true, speed: 5.5, r: 0.5 },
            { x: 0, s: 34 }, { x: 0, s: 47, speed: 4.5 }, { x: 0, s: 52 }]);
    } },

    { name: "Above It All", hint: "Everything you have learnt", par: 30, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 7, 5); b.bar(0, -2.4, 5);
        b.floor(0, 8.6, 14, 4);                                        // a jump
        b.spring(0, 13, 0, 13, 4.5);
        b.floor(0, 15.2, 22, 4, 3);                                    // a spring
        for (let s = 22; s < 30; s += 2) b.floor(0, s + 0.05, s + 1.95, 2.2, 3, { breaks: true, mat: "crumble", th: 0.2 });
        b.floor(0, 30, 36, 4, 3);
        b.floor(0, 36, 39, 3, 3, { move: { dx: 0, dy: -2, dz: -6, period: 7, phase: 0 } });
        b.floor(0, 45, 49, 4, 1);
        b.portal(0, 48, 1, 8, 54, 4);
        b.floor(8, 52, 58, 4, 4); b.bar(8, 52, 4, 4);
        b.floor(8, 58, 68, 3.4, 4, { mat: "ice" }); b.wall(6.2, 58, 68, 4); b.wall(9.8, 58, 68, 4);
        b.rails([[8, 67.6, 4], [8, 72, 4], [5, 79, 3], [5, 83, 3]]);
        b.floor(5, 83, 92, 6, 3); b.bar(5, 91.85, 6, 3);
        b.crystals([[0, 7.8, 0.9], [0, 18, 3], [0, 26, 3], [0, 33, 3], [0, 42, 2], [8, 56, 4], [8, 63, 4], [6.5, 75.5, 3.5]]);
        b.checkpoint(0, 18, 3); b.checkpoint(0, 33, 3); b.checkpoint(8, 55, 4);
        b.goal(5, 88, 3);
        const mover = b.world.dynamic.find((s) => s.move)!;
        b.route([{ x: 0, s: 6.5, jump: true, r: 0.5 }, { x: 0, s: 11 }, { x: 0, s: 13, r: 0.7 }, { x: 0, s: 18 }, { x: 0, s: 30, speed: 6 },
            { x: 0, s: 35.2, wait: { solid: mover, at: 0 } }, { x: 0, s: 37.5, speed: 5, r: 0.6, hold: { solid: mover, at: 1 } },
            { x: 0, s: 46 }, { x: 0, s: 48, portal: true }, { x: 8, s: 57 }, { x: 8, s: 67, speed: 3.5 },
            { x: 8, s: 72, speed: 3.5, r: 0.5 }, { x: 5, s: 79, speed: 3.5, r: 0.5 }, { x: 5, s: 83, speed: 3.5 }, { x: 5, s: 88 }]);
    } }
];
