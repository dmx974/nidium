import { Galaxy } from "./galaxy/galaxy.ts";
import { Growth } from "./growth/growth.ts";
import { Ink } from "./ink/ink.ts";
import { Liquid } from "./liquid/liquid.ts";
import type { WorldKind } from "./world.ts";

/** In the order of the swipes */
export const WORLDS: readonly WorldKind[] = [Liquid, Ink, Galaxy, Growth];
