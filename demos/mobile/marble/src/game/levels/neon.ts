/* Neon night : springs, tiles, rails, gates. Each level has the route which proves it can be finished. */

import type { Level } from "./level.ts";

export const NEON: Level[] = [
    { name: "Up and Away", hint: "Springs throw you forward. Just roll on", par: 16, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 8, 4.5); b.bar(0, -2.4, 4.5);
        b.spring(0, 7);
        b.floor(0, 9.2, 17, 4.5, 3);
        b.spring(0, 16, 3);
        b.floor(0, 18.6, 27, 4.5, 6);
        b.spring(0, 26, 6, 11, 7);
        b.floor(0, 31, 38, 4.5, 4);
        b.spring(0, 37, 4, 14, 5);
        b.floor(0, 39.6, 49, 6, 7.4); b.bar(0, 48.85, 6, 7.4);
        b.crystals([[0, 4], [0, 8.4, 2.6], [0, 13, 3], [0, 17.6, 5.6], [0, 23, 6], [0, 29, 7], [0, 34, 4], [0, 38.3, 7]]);
        b.checkpoint(0, 21, 6);
        b.goal(0, 46, 7.4);
        b.route([{ x: 0, s: 7, r: 0.7 }, { x: 0, s: 13 }, { x: 0, s: 16, r: 0.7 }, { x: 0, s: 23 }, { x: 0, s: 26, r: 0.7 },
            { x: 0, s: 34 }, { x: 0, s: 37, r: 0.7 }, { x: 0, s: 46 }]);
    } },

    { name: "Thin Glass", hint: "Cracked tiles fall. Don't stop", par: 14, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 6, 4.5); b.bar(0, -2.4, 4.5);
        const tile = (x: number, s: number) => b.floor(x, s + 0.05, s + 1.95, 1.9, 0, { breaks: true, mat: "crumble", th: 0.2 });
        for (let s = 6; s < 18; s += 2) { tile(-1, s); tile(1, s); }
        b.floor(0, 18, 22, 4.5);
        for (const [x, s] of [[0, 22], [0, 24], [-1, 26], [-2, 28], [-2, 30], [-1, 32], [0, 34], [1, 36], [2, 38], [2, 40]]) tile(x, s);
        b.floor(1, 42, 50, 5); b.bar(1, 49.85, 5);
        b.crystals([[0, 9], [0, 15], [0, 20], [0, 24], [-2, 30], [0, 35], [2, 39]]);
        b.checkpoint(0, 20);
        b.goal(1, 47);
        b.route([{ x: 0, s: 6, speed: 6 }, { x: 0, s: 18, speed: 6 }, { x: 0, s: 23, speed: 5 }, { x: -1, s: 27, speed: 4.5, r: 0.7 },
            { x: -2, s: 30, speed: 4.5, r: 0.7 }, { x: -1, s: 33, speed: 4.5, r: 0.7 }, { x: 1, s: 37, speed: 4.5, r: 0.7 }, { x: 2, s: 40, speed: 4.5, r: 0.7 }, { x: 1, s: 47 }]);
    } },

    { name: "On Rails", hint: "Rails hold you. Gently on the turns", par: 20, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 6, 4.5); b.bar(0, -2.4, 4.5);
        b.rails([[0, 5.4], [0, 14], [2, 19], [3, 22], [3, 27]]);
        b.floor(3, 27, 32, 4);
        b.rails([[3, 31.6, 0], [3, 36, 0], [1, 42, 1], [-1, 47, 1], [-1, 52, 1]]);
        b.floor(-1, 52, 60, 5, 1); b.bar(-1, 59.85, 5, 1);
        b.crystals([[0, 9], [0, 13], [2, 19], [3, 25], [3, 34], [1, 42, 1], [-1, 49, 1]]);
        b.checkpoint(3, 29.5);
        b.goal(-1, 57, 1);
        b.route([{ x: 0, s: 5 }, { x: 0, s: 14, speed: 4, r: 0.5 }, { x: 2, s: 19, speed: 3.5, r: 0.5 }, { x: 3, s: 22, speed: 3.5, r: 0.5 }, { x: 3, s: 30 },
            { x: 3, s: 36, speed: 4, r: 0.5 }, { x: 1, s: 42, speed: 4.5, r: 0.5 }, { x: -1, s: 47, speed: 4, r: 0.5 }, { x: -1, s: 52, speed: 4 }, { x: -1, s: 57 }]);
    } },

    { name: "Twin Gates", hint: "A gate leads elsewhere. You keep your speed", par: 18, build(b) {
        b.start(0, 0);
        b.floor(0, -2.5, 12, 5); b.bar(0, -2.4, 5); b.bar(0, 11.85, 5, 0, 1.6);
        b.portal(0, 10, 0, -9, 16, 2);
        b.floor(-9, 14, 26, 4, 2); b.bar(-9, 14, 4, 2); b.bar(-9, 25.85, 4, 2, 1.6);
        b.portal(-9, 24, 2, 8, 31, -1);
        b.floor(8, 29, 36, 4, -1); b.bar(8, 29, 4, -1);
        b.floor(8, 37.6, 44, 4, -1); b.bar(8, 43.85, 4, -1, 1.6);
        b.portal(8, 42, -1, 0, 50, 1);
        b.floor(0, 48, 58, 6, 1); b.bar(0, 57.85, 6, 1);
        b.crystals([[0, 5], [-9, 20, 2], [-9, 17, 2], [8, 34, -1], [8, 36.8, -0.2], [8, 40, -1], [0, 52, 1]]);
        b.checkpoint(-9, 17, 2); b.checkpoint(8, 31.5, -1);
        b.goal(0, 55, 1);
        b.route([{ x: 0, s: 10, portal: true }, { x: -9, s: 20 }, { x: -9, s: 24, portal: true }, { x: 8, s: 34 },
            { x: 8, s: 35.6, jump: true, r: 0.5 }, { x: 8, s: 40 }, { x: 8, s: 42, portal: true }, { x: 0, s: 55 }]);
    } }
];
