/* The twelve samples, in the order of the gallery. */
import type { Scene } from "./scene.ts";
import { lake } from "./lake.ts";
import { pears } from "./pears.ts";
import { rain } from "./rain.ts";
import { succulent } from "./succulent.ts";
import { dunes } from "./dunes.ts";
import { spheres } from "./spheres.ts";
import { ridges } from "./ridges.ts";
import { daisy } from "./daisy.ts";
import { harbour } from "./harbour.ts";
import { coffee } from "./coffee.ts";
import { dew } from "./dew.ts";
import { coast } from "./coast.ts";

export type { Scene };
export const SCENES: readonly Scene[] = [lake, pears, rain, succulent, dunes, spheres, ridges, daisy, harbour, coffee, dew, coast];
