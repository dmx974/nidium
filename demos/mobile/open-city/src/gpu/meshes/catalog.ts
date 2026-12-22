/*
 * The meshes of the city, by name. An instance is placed by the origin of its mesh: the center of "box" and "cylinder",
 * whose size is the one of the instance, the foot of the others.
 */
import { Random } from "../../core/random.ts";
import { Material, MeshBuilder, Views } from "./builder.ts";
import type { Mesh, MeshOptions } from "./builder.ts";
import * as fittings from "./city/fittings.ts";
import * as furniture from "./city/furniture.ts";
import { Bush, Detail, LARGER, Palm, Tree, WIDER, agave, palmLow } from "./plants.ts";
import type { Plant } from "./plants.ts";
import { growthAt } from "../shaders/leaves.ts";
import * as street from "./street.ts";

export type MeshName = "box" | "pane" | "cylinder" | "cylinderFar" | "poleFar" | "strip" | "block" | "palm" | "palmFar" | "tree" | "treeFar" | "bush" | "lamp" | "signal"
    | "parasol" | "parasolFar" | "lounger" | "hut" | "bench" | "bin" | "hydrant" | "table" | "tableFar" | "machine" | "tank" | "boat"
    | "palmMiddle" | "palmThin" | "palmSparse" | "palmBare" | "treeMiddle" | "treeThin" | "treeSparse" | "bushMiddle" | "bushFar" | "agave" | "planter" | "menu" | "news" | "meter" | "bicycle" | "rubbish"
    | "palmLow" | "treeLow" | "bushLow" | "cooler" | "pipe" | "wallLamp" | "meters" | "coolerFar" | "dishFar" | "dish" | "pole" | "wire";

export interface Catalog {
    readonly builder: MeshBuilder;
    readonly byName: Readonly<Record<MeshName, Mesh>>;
}

export function buildCatalog(seed: number): Catalog {
    const mb = new MeshBuilder(360000), random = new Random(seed);
    const all: Partial<Record<MeshName, Mesh>> = {};
    const add = (name: MeshName, options: MeshOptions, build: () => void): Mesh => {
        build();
        return all[name] = mb.finish(name, options);
    };
    const { Eye, Near, Middle, Far, Env } = Views;

    /* What replaces a mesh from a distance on; it can be replaced in its turn */
    const chain = (...list: readonly (readonly [mesh: Mesh, from: number])[]): void => list.forEach(([mesh], k) => {
        if (k + 1 < list.length) { mesh.next = list[k + 1][0].id; mesh.lodDistance = list[k + 1][1]; }
    });
    /*
     * A plant: its fine mesh until "plain" meters, then the other one, all of its leaves, then this part of them; the
     * last ones have a triangle per leaf. The leaves grow from "grows" meters on. They are the first meshes, what their
     * leaves have besides is in a short buffer
     */
    type Less = readonly (readonly [name: MeshName, part: number])[];
    const plant = (made: Plant, power: number, grows: number, plain: number, options: MeshOptions, fine: MeshName, whole: MeshName, less: Less, bare: Less): Mesh => {
        const shares = [...less, ...bare].map(([, part]) => part), most = growthAt(shares[shares.length - 1], power);
        const level = (part: number): MeshOptions => ({ ...options, leaves: { from: grows, least: part < 1 ? growthAt(part, power) : 1, most } });
        made.make(mb, Detail.Fine)(0, made.leaves);
        const first = all[fine] = mb.finish(fine, level(1));
        first.fine = true;
        /* The first leaves of the list are the ones that stay the longest */
        const levels = (detail: Detail, list: Less): Mesh[] => {
            const leaf = made.make(mb, detail), ends: number[] = [];
            let done = 0;
            for (const [, part] of [...list].reverse()) {
                const to = Math.ceil(made.leaves * part);
                leaf(done, to);
                ends.unshift(mb.indices.length);
                done = to;
            }
            const whole = all[list[0][0]] = mb.finish(list[0][0], level(list[0][1]));
            return [whole, ...list.slice(1).map(([name, part], k) => all[name] = mb.beginning(name, whole, ends[k + 1], level(part)))];
        };
        const second = levels(Detail.Plain, [[whole, 1], ...less]), third = bare.length ? levels(Detail.Bare, bare) : [];
        /* Another way to make the leaves: both for a while */
        if (third.length) second[second.length - 1].fade = 0.15;
        const others = [...second.slice(1), ...third];
        chain([first, 0], [second[0], plain], ...others.map((mesh, k) => [mesh, grows * growthAt(shares[k], power)] as const));
        return others[others.length - 1];
    };
    {
        const last = plant(new Palm(random), WIDER, 30, 16, { views: Eye | Near | Middle }, "palm", "palmMiddle", [["palmFar", 0.6]], [["palmThin", 0.36], ["palmSparse", 0.22], ["palmBare", 0.15]]);
        const low = add("palmLow", { views: Eye | Far | Env }, () => palmLow(mb));
        chain([last, 0], [low, 230]);
        last.fade = 0.15;
    }
    plant(new Tree(random), LARGER, 46, 14, { views: Views.Eye | Near | Middle | Far | Env, far: 520 }, "tree", "treeMiddle", [], [["treeFar", 0.9], ["treeThin", 0.45], ["treeSparse", 0.15], ["treeLow", 0.04]]);
    plant(new Bush(random), LARGER, 10, 5, { views: Eye | Near | Middle, far: 140 }, "bush", "bushMiddle", [["bushFar", 0.25], ["bushLow", 0.07]], []);
    /* Among the plants: it lets some of what is behind it through too */
    add("wire", { thin: 0.009, leaves: { from: 0, least: 0, most: 0 }, views: Eye, far: 170 }, () => fittings.wire(mb));

    add("box", { radius: 0 }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    /* A box one sees through: it has a pipeline of its own */
    add("pane", { radius: 0 }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    /* Its material (metal) tells the shader of the facades that the wall is round */
    const cylinder = (sides: number) => (): void => { mb.paint(Material.Metal, 1, 1, 1).lathe(0, -0.5, 0, [[0.5, 0], [0.5, 1], [0, 1]], sides); };
    /* From this many times its radius its sides aren't seen */
    chain([add("cylinder", { radius: 0 }, cylinder(32)), 0], [add("cylinderFar", { radius: 0 }, cylinder(12)), 60]);
    add("strip", { radius: 0, views: Eye | Env }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    add("block", { views: Eye | Env }, () => street.block(mb));

    add("agave", { views: Eye | Near, far: 70, leaves: { from: 0, least: 1, most: 1 } }, () => agave(mb, random));

    add("lamp", { thin: 0.045, views: Eye | Near | Middle, far: 420 }, () => street.streetLamp(mb));
    add("signal", { thin: 0.045, views: Eye | Near | Middle, far: 260 }, () => street.trafficLight(mb));
    chain(
        [add("parasol", { views: Eye | Near }, () => furniture.parasol(mb, true)), 0],
        [add("parasolFar", { thin: 0.02, views: Eye | Near | Middle, far: 260 }, () => furniture.parasol(mb, false)), 24]
    );
    chain(
        [add("table", { views: Eye | Near }, () => furniture.cafeTable(mb, true)), 0],
        [add("tableFar", { thin: 0.012, views: Eye | Near, far: 110 }, () => furniture.cafeTable(mb, false)), 16]
    );
    add("lounger", { views: Eye | Near, far: 170 }, () => street.lounger(mb));
    add("hut", {}, () => street.lifeguardHut(mb));
    add("bench", { thin: 0.015, views: Eye | Near, far: 130 }, () => furniture.bench(mb));
    add("bin", { views: Eye | Near, far: 120 }, () => furniture.bin(mb));
    add("hydrant", { views: Eye | Near, far: 100 }, () => furniture.hydrant(mb));
    add("planter", { views: Eye | Near, far: 120 }, () => furniture.planter(mb));
    add("menu", { thin: 0.015, views: Eye | Near, far: 60 }, () => furniture.menuBoard(mb));
    add("news", { views: Eye | Near, far: 90 }, () => furniture.newsBox(mb));
    add("meter", { thin: 0.02, views: Eye | Near, far: 80 }, () => furniture.parkingMeter(mb));
    add("bicycle", { views: Eye | Near, far: 60 }, () => furniture.bicycle(mb));
    add("rubbish", { views: Eye | Near, far: 70 }, () => furniture.rubbish(mb));
    chain(
        [add("cooler", { views: Eye | Near }, () => fittings.cooler(mb, true)), 0],
        [add("coolerFar", { thin: 0.015, views: Eye | Near, far: 90 }, () => fittings.cooler(mb, false)), 11]
    );
    add("pipe", { thin: 0.048, views: Eye | Near, far: 90 }, () => fittings.pipe(mb));
    add("wallLamp", { thin: 0.011, views: Eye | Near, far: 80 }, () => fittings.wallLamp(mb));
    add("meters", { views: Eye | Near, far: 60 }, () => fittings.meters(mb));
    chain(
        [add("dish", { views: Eye | Near }, () => fittings.dish(mb, true)), 0],
        [add("dishFar", { thin: 0.012, views: Eye | Near, far: 120 }, () => fittings.dish(mb, false)), 16]
    );
    chain(
        [add("pole", { views: Eye | Near }, () => fittings.pole(mb, true)), 0],
        [add("poleFar", { thin: 0.05, views: Eye | Near | Middle, far: 320 }, () => fittings.pole(mb, false)), 22]
    );
    add("machine", { views: Eye | Middle, far: 260 }, () => street.roofMachine(mb));
    add("tank", { views: Eye | Middle | Far }, () => street.waterTank(mb));
    add("boat", { views: Eye | Middle | Far | Env }, () => street.boat(mb));
    return { builder: mb, byName: all as Record<MeshName, Mesh> };
}
