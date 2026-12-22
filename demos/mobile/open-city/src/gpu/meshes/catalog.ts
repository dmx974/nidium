/*
 * The meshes of the city, by name. An instance is placed by the origin of its mesh: the center of "box" and "cylinder",
 * whose size is the one of the instance, the foot of the others.
 */
import { Random } from "../../core/random.ts";
import { Material, MeshBuilder, Views } from "./builder.ts";
import type { Mesh, MeshOptions } from "./builder.ts";
import * as fittings from "./city/fittings.ts";
import * as furniture from "./city/furniture.ts";
import { agave, bush, palm, palmLow, tree } from "./plants.ts";
import * as street from "./street.ts";

export type MeshName = "box" | "pane" | "cylinder" | "strip" | "block" | "palm" | "palmFar" | "tree" | "treeFar" | "bush" | "lamp" | "signal"
    | "parasol" | "parasolFar" | "lounger" | "hut" | "bench" | "bin" | "hydrant" | "table" | "tableFar" | "machine" | "tank" | "boat"
    | "palmMiddle" | "treeMiddle" | "bushMiddle" | "bushFar" | "agave" | "planter" | "menu" | "news" | "meter" | "bicycle" | "rubbish"
    | "palmLow" | "treeLow" | "cooler" | "pipe" | "wallLamp" | "meters" | "dish" | "pole" | "wire";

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

    add("box", { radius: 0 }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    /* A box one sees through: it has a pipeline of its own */
    add("pane", { radius: 0 }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    /* Its material (metal) tells the shader of the facades that the wall is round */
    add("cylinder", { radius: 0 }, () => mb.paint(Material.Metal, 1, 1, 1).lathe(0, -0.5, 0, [[0.5, 0], [0.5, 1], [0, 1]], 32));
    add("strip", { radius: 0, views: Eye | Env }, () => mb.paint(Material.Matte, 1, 1, 1).box(0, 0, 0, 1, 1, 1));
    add("block", { views: Eye | Env }, () => street.block(mb));

    /* What replaces a mesh from a distance on; it can be replaced in its turn */
    const chain = (...list: readonly (readonly [mesh: Mesh, from: number])[]): void => list.forEach(([mesh], k) => {
        if (k + 1 < list.length) { mesh.next = list[k + 1][0].id; mesh.lodDistance = list[k + 1][1]; }
    });
    chain(
        [add("palm", { views: Eye | Near }, () => palm(mb, random, 34, 58, 12)), 0],
        [add("palmMiddle", { views: Eye | Near | Middle }, () => palm(mb, random, 28, 42, 7)), 26],
        [add("palmFar", { views: Eye | Middle }, () => palm(mb, random, 22, 22, 4)), 60],
        [add("palmLow", { views: Eye | Far | Env }, () => palmLow(mb)), 190]
    );
    chain(
        [add("tree", { views: Eye | Near }, () => tree(mb, random, 7200, 10)), 0],
        [add("treeMiddle", { views: Eye | Near | Middle }, () => tree(mb, random, 4000, 6)), 26],
        [add("treeFar", { views: Eye | Middle }, () => tree(mb, random, 1000, 4)), 55],
        [add("treeLow", { views: Eye | Far | Env, far: 520 }, () => tree(mb, new Random(seed + 1), 110, 3, true)), 170]
    );
    chain(
        [add("bush", { views: Eye | Near }, () => bush(mb, random, true, true)), 0],
        [add("bushMiddle", { views: Eye | Near }, () => bush(mb, random, true)), 7],
        [add("bushFar", { views: Eye | Near | Middle, far: 140 }, () => bush(mb, random, false)), 24]
    );
    add("agave", { views: Eye | Near, far: 70 }, () => agave(mb, random));

    add("lamp", { views: Eye | Near | Middle, far: 420 }, () => street.streetLamp(mb));
    add("signal", { views: Eye | Near | Middle, far: 260 }, () => street.trafficLight(mb));
    chain(
        [add("parasol", { views: Eye | Near }, () => furniture.parasol(mb, true)), 0],
        [add("parasolFar", { views: Eye | Near | Middle, far: 260 }, () => furniture.parasol(mb, false)), 24]
    );
    chain(
        [add("table", { views: Eye | Near }, () => furniture.cafeTable(mb, true)), 0],
        [add("tableFar", { views: Eye | Near, far: 110 }, () => furniture.cafeTable(mb, false)), 16]
    );
    add("lounger", { views: Eye | Near, far: 170 }, () => street.lounger(mb));
    add("hut", {}, () => street.lifeguardHut(mb));
    add("bench", { views: Eye | Near, far: 130 }, () => furniture.bench(mb));
    add("bin", { views: Eye | Near, far: 120 }, () => furniture.bin(mb));
    add("hydrant", { views: Eye | Near, far: 100 }, () => furniture.hydrant(mb));
    add("planter", { views: Eye | Near, far: 120 }, () => furniture.planter(mb));
    add("menu", { views: Eye | Near, far: 60 }, () => furniture.menuBoard(mb));
    add("news", { views: Eye | Near, far: 90 }, () => furniture.newsBox(mb));
    add("meter", { views: Eye | Near, far: 80 }, () => furniture.parkingMeter(mb));
    add("bicycle", { views: Eye | Near, far: 60 }, () => furniture.bicycle(mb));
    add("rubbish", { views: Eye | Near, far: 70 }, () => furniture.rubbish(mb));
    add("cooler", { views: Eye | Near, far: 90 }, () => fittings.cooler(mb));
    add("pipe", { views: Eye | Near, far: 90 }, () => fittings.pipe(mb));
    add("wallLamp", { views: Eye | Near, far: 80 }, () => fittings.wallLamp(mb));
    add("meters", { views: Eye | Near, far: 60 }, () => fittings.meters(mb));
    add("dish", { views: Eye | Near, far: 120 }, () => fittings.dish(mb));
    add("pole", { views: Eye | Near | Middle, far: 320 }, () => fittings.pole(mb));
    add("wire", { views: Eye, far: 170 }, () => fittings.wire(mb));
    add("machine", { views: Eye | Middle, far: 260 }, () => street.roofMachine(mb));
    add("tank", { views: Eye | Middle | Far }, () => street.waterTank(mb));
    add("boat", { views: Eye | Middle | Far | Env }, () => street.boat(mb));
    return { builder: mb, byName: all as Record<MeshName, Mesh> };
}
