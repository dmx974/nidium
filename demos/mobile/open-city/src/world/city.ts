/*
 * Makes the city from its seed, a slice at a time: a generator that gives how far it is, for the loading screen to be
 * drawn between two slices.
 */
import { Random } from "../core/random.ts";
import type { Catalog } from "../gpu/meshes/catalog.ts";
import { buildBlock } from "./blocks.ts";
import { Colliders } from "./colliders.ts";
import { furnish } from "./fittings.ts";
import { Instances } from "./instances.ts";
import { Lamps } from "./lamps.ts";
import { Occluders } from "./occluders.ts";
import { PLACES } from "./places.ts";
import { PLAN } from "./plan.ts";
import { buildEdges, buildHorizon, buildMarina, furnishBeach } from "./seafront.ts";
import type { Site } from "./site.ts";
import { furnishAvenue, furnishCrossing, furnishStreet } from "./streets.ts";

export type City = Site;

export function* buildCity(catalog: Catalog, seed: number): Generator<number, City> {
    const site: Site = {
        random: new Random(seed), instances: new Instances(catalog), colliders: new Colliders(), occluders: new Occluders(), lamps: new Lamps(), parking: [], footprints: [], places: PLACES
    };
    buildEdges(site);
    buildMarina(site);
    buildHorizon(site);
    for (let j = 0; j <= PLAN.NZ; j++) {
        if (j < PLAN.NZ) furnishBeach(site, j);
        for (let i = 0; i <= PLAN.NX; i++) {
            furnishCrossing(site, i, j);
            if (i < PLAN.NX) furnishStreet(site, i, j);
            if (j < PLAN.NZ) furnishAvenue(site, i, j);
            if (i < PLAN.NX && j < PLAN.NZ) buildBlock(site, i, j);
        }
        yield (j + 1) / (PLAN.NZ + 2);
    }
    furnish(site, seed + 1);
    site.colliders.build();
    yield 1;
    return site;
}
