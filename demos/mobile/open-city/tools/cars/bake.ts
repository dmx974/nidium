/*
 * Folds the meshes tools/cars/capture.ts wrote into the levels of assets/cars.bin:
 * node --experimental-transform-types tools/cars/bake.ts <directory of the capture, - for an empty file> assets/cars.bin
 */
import { readFileSync, writeFileSync } from "node:fs";
import { packCars } from "../../src/gpu/meshes/cars/car-file.ts";
import type { KeptType } from "../../src/gpu/meshes/cars/car-file.ts";
import { Stuff } from "../../src/gpu/shaders/vehicles/parts.ts";
import { CAR_TYPES } from "../../src/physics/car-types.ts";
import { SOLID_STRIDE } from "../../src/gpu/solid/mesher.ts";
import type { SolidRange } from "../../src/gpu/solid/mesher.ts";
import { arches } from "./arches.ts";
import { fold } from "./fold.ts";
import type { Surface } from "./fold.ts";
import { ordered } from "./order.ts";

/*
 * Triangles: with all of the parts, for a car that is some 100 pixels per meter; then plain, for each time it's about
 * twice as small. A triangle covers a few pixels at each
 */
const WHOLE = [10000], PLAIN = [4000, 1300, 500, 220];
/* The bike, the boat and the helicopter are made of thin parts, and there are few of them */
const CRAFT = [6000, 4000, 2400, 1200];
/* How many flat pieces the liner of an arch has over a wheel, for each level of PLAIN */
const OVER = [8, 6, 4, 3];
/* A bit no vertex has, for the ones of the glass */
const GLASS = 1 << 16, REACH = 8;
/* What is behind the glass, or in the shade of a wing, matters less; what mirrors the street shows each fold of it */
const WEIGHTS = new Map<number, number>([
    [Stuff.Carpet, 0.35], [Stuff.Seat, 0.35], [Stuff.Dash, 0.35], [Stuff.Caliper, 0.35], [Stuff.Disc, 0.35], [Stuff.Mirror, 6], [Stuff.Glassy, 6], [Stuff.Chrome, 3], [Stuff.Steel, 2], [Stuff.Rim, 1.5]
]);

const [source, target] = process.argv.slice(2), list = source == "-" ? [] : JSON.parse(readFileSync(`${source}/list.json`, "utf8")) as { name: string; ranges: SolidRange[] }[];
const kept: KeptType[] = [], vertices: Uint8Array[] = [], indices: number[] = [];
let base = 0;

const load = (name: string): ArrayBuffer => new Uint8Array(readFileSync(`${source}/${name}`)).buffer;

/* The part of a mesh that a range has */
function surfaceOf(words: Uint32Array, shorts: Int16Array, all: Uint32Array, { first, count, glass }: SolidRange): Surface {
    const names = new Map<number, number>(), triangles = new Uint32Array(count + glass), from: number[] = [], tags: number[] = [];
    for (let i = 0; i < triangles.length; i++) {
        const v = all[first + i];
        let name = names.get(v);
        if (name === undefined) { names.set(v, name = names.size); from.push(v); tags.push((words[v * 3 + 1] >>> 16) & 0x7ff | (i >= count ? GLASS : 0)); }
        triangles[i] = name;
    }
    const positions = new Float64Array(from.length * 3), normals = new Float64Array(from.length * 3);
    from.forEach((v, i) => {
        for (let k = 0; k < 3; k++) positions[i * 3 + k] = shorts[v * 6 + k] / 32767 * REACH;
        let x = shorts[v * 6 + 4] / 32767, y = shorts[v * 6 + 5] / 32767;
        const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0);
        x += x >= 0 ? -t : t; y += y >= 0 ? -t : t;
        const l = Math.hypot(x, y, z);
        normals.set([x / l, y / l, z / l], i * 3);
    });
    sourceOf.set(positions, from);
    return { positions, normals, tags: new Uint32Array(tags), triangles };
}
const sourceOf = new Map<Float64Array, number[]>();
const weight = (tag: number): number => WEIGHTS.get(tag >> 4 & 63) || 1;

list.forEach(({ name, ranges }, type) => {
    const bytes = load(`${type}.vertices`), words = new Uint32Array(bytes), shorts = new Int16Array(bytes), all = new Uint32Array(load(`${type}.indices`));
    const names = new Map<number, number>(), levels: SolidRange[] = [], said: number[] = [], lists: { list: Uint32Array; glass: Uint32Array; from: number[] }[] = [];
    let skin = new Float64Array();
    ranges.forEach((range, r) => {
        const surface = surfaceOf(words, shorts, all, range), from = sourceOf.get(surface.positions)!;
        skin = surface.positions.filter((_, i) => (surface.tags[Math.floor(i / 3)] >> 4 & 63) == Stuff.Skin);
        for (const level of fold(surface, !r ? WHOLE : CAR_TYPES[type].shape ? CRAFT : PLAIN, weight)) {
            const isGlass = (i: number): boolean => (surface.tags[level[Math.floor(i / 3) * 3]] & GLASS) != 0;
            lists.push({ list: ordered(level.filter((_, i) => !isGlass(i))), glass: ordered(level.filter((_, i) => isGlass(i))), from });
        }
    });
    /* The vertices of the furthest level come first */
    for (const { list, glass, from } of [...lists].reverse()) for (const v of [...list, ...glass]) if (!names.has(from[v])) names.set(from[v], names.size);
    const liners: Uint8Array[] = [];
    let count = names.size;
    lists.forEach(({ list, glass, from }, l) => {
        const over = CAR_TYPES[type].shape ? undefined : OVER[l - WHOLE.length], liner = over ? arches(CAR_TYPES[type], skin, over) : undefined, more = liner?.triangles || [];
        levels.push({ first: indices.length, count: list.length + more.length, glass: glass.length });
        for (const v of list) indices.push(names.get(from[v])!);
        for (const v of more) indices.push(count + v);
        if (liner) { liners.push(liner.vertices); count += liner.vertices.length / SOLID_STRIDE; }
        for (const v of glass) indices.push(names.get(from[v])!);
        said.push((list.length + more.length + glass.length) / 3);
    });
    const out = new Uint8Array(count * SOLID_STRIDE);
    for (const [v, at] of names) out.set(new Uint8Array(bytes, v * SOLID_STRIDE, SOLID_STRIDE), at * SOLID_STRIDE);
    liners.reduce((at, part) => { out.set(part, at); return at + part.length; }, names.size * SOLID_STRIDE);
    if (count > 65535) throw new Error(`${name} has too many vertices`);
    vertices.push(out); kept.push({ base, levels }); base += count;
    console.log(`${name}: ${ranges.map((r) => (r.count + r.glass) / 3).join(" + ")} -> ${said.join(", ")} triangles, ${count} vertices`);
});
const whole = new Uint8Array(base * SOLID_STRIDE);
vertices.reduce((at, part) => { whole.set(part, at); return at + part.length; }, 0);
const file = packCars({ types: kept, vertices: whole, indices: new Uint16Array(indices) });
writeFileSync(target, new Uint8Array(file));
console.log(`${target}: ${(file.byteLength / 1e6).toFixed(2)} MB`);
