/*
 * Makes the file of the bodies, from the ones of the Rocketbox library (cast.ts says who they are in the game):
 * node --experimental-transform-types tools/people/bake-bodies.ts <rocketbox folder> assets/people.bin
 */
import { readdirSync, writeFileSync } from "node:fs";
import { Bone } from "../../src/animation/skeleton.ts";
import type { Look, Part } from "../../src/gpu/meshes/people/body-file.ts";
import { BodyMaker } from "./bodies.ts";
import type { Bones } from "./bodies.ts";
import { LOOKS, PEOPLE } from "./cast.ts";
import { edgeOf, gapOf, longer } from "./collar.ts";
import { glassesFor } from "./glasses.ts";
import { readPerson } from "./rocketbox.ts";
import { thin } from "./thin.ts";

const [source, out] = process.argv.slice(2), maker = new BodyMaker(), find = (path: string): string => {
    const folder = [path, path.replace(/^\w+/, "Adults"), path.replace(/^\w+/, "Professions")].map((p) => `${source}/${p}/Export`).find((p) => { try { return readdirSync(p).some((f) => f.endsWith(".fbx")); } catch { return false; } });
    if (!folder) throw new Error(`Nobody in ${path}`);
    return `${folder}/${readdirSync(folder).find((f) => f.endsWith(".fbx") && !f.includes("facial") && f[0] != ".")!}`;
};
/* The most the skin of a head can end over a collar, and how much longer the necks are made (m) */
const GAP = 0.022, LONGER = 0.045;

/* A cap with a badge goes with its uniform */
const UNIFORMS = ["fguard", "mpolice"];

const names = Object.keys(LOOKS), looks: Look[] = [], necks: { low: number[]; collar: number[]; hood: boolean }[] = [];
const skeletons: Bones[] = [];
for (const [name, { folder, hat, skin, hair }] of Object.entries(LOOKS)) {
    const person = readPerson(find(folder)), said: string[] = [], head: Part[] = [], body: Part[] = [], woman = name[0] == "f", neck = person.bones.bind[Bone.Neck];
    skeletons[+woman] ||= person.bones;
    let low: number[] = [], collar: number[] = [], hood = false;
    for (const made of [...person.parts, glassesFor(person)]) {
        const { look } = made;
        let { topology, shape } = made;
        if (topology.name == "head") { low = edgeOf(shape.positions, topology.levels[0], neck, true); ({ topology, shape } = longer(topology, shape, neck, LONGER)); }
        if (topology.name == "body") {
            collar = edgeOf(shape.positions, topology.levels[0], neck, false);
            /* A hood is a part of it: its head has nothing under it, and no other has one */
            hood = shape.positions.some((y, i) => i % 3 == 1 && y > person.bones.bind[Bone.EyeL][1]);
        }
        const all = topology.levels[0].length / 3, small = look == "opacity" || look == "glasses";
        if (!small) topology.levels.push(...thin({ positions: new Float64Array(shape.positions), triangles: topology.levels[0] }, { counts: [all * 0.36, all * 0.10], seams: true }));
        said.push(`${topology.name} ${topology.levels.map((l) => l.length / 3).join("/")}`);
        const part = maker.part({ ...topology, name: `${name} ${topology.name}` }, shape, look == "glasses" ? "" : `${name}-${look == "opacity" ? "hair" : look == "equipment" ? "gear" : look}`);
        (look == "body" || look == "equipment" ? body : head).push(part);
    }
    necks.push({ low, collar, hood });
    looks.push({ name, woman, hat: !!hat, skin, hair, head, body, heads: [] });
    console.log(`${name}: ${person.height.toFixed(2)} m, ${said.join(", ")}`);
}
looks.forEach((look, i) => { (look.heads as number[]).push(...looks.flatMap((other, h) => other.woman == look.woman && (h == i || !UNIFORMS.includes(other.name) && !necks[h].hood && !necks[i].hood && gapOf(necks[h].low, necks[i].collar, necks[i].low) < GAP) ? [h] : [])); });
for (const bones of skeletons) maker.skeleton(bones);
const file = maker.pack(looks, PEOPLE.map(({ name, head, body, skin, hair, dye }) => ({ name, head: names.indexOf(head), body: names.indexOf(body), skin, hair, ...dye })));
writeFileSync(out, new Uint8Array(file));
console.log(`${looks.length} looks, ${looks.reduce((n, look) => n + look.heads.length, 0)} heads on bodies, ${(file.byteLength / 1e6).toFixed(2)} MB`);
