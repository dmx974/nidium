/*
 * What the people of a seaside town wear: which clothes for which occasion, and the colors they come in (linear).
 */
import { Outfit } from "../../person-record.ts";
import type { Color } from "./body-file.ts";

/* The looks of tools/people/cast.ts by their names: the women, then the men. One that is there twice is worn twice as much */
export const CLOTHES: Partial<Record<Outfit, readonly [readonly string[], readonly string[]]>> = {
    [Outfit.Casual]: [["f001", "f005", "f008", "f003", "f012"], ["m001", "m004", "m007", "m008", "m018", "m020", "m020", "mplaid"]],
    [Outfit.Beach]: [["fparty", "f008", "f003", "f012"], ["m001", "m001", "m008", "m018", "m020"]],
    [Outfit.Business]: [["fsuit", "fsuit", "f001"], ["msuit", "msuit", "m013", "m008"]],
    [Outfit.Sport]: [["f012", "f008", "fparty"], ["m001", "m004", "m020"]],
    [Outfit.Worker]: [["f005", "f008", "f001"], ["mplaid", "m018", "m020"]],
    [Outfit.Night]: [["fparty", "fsuit", "f003"], ["m007", "m013", "msuit", "m008"]]
};
/* A jacket and its trousers are of one cloth */
export const SUITS: readonly string[] = ["fsuit", "msuit"];
/* What a print can be on */
export const PRINTED: readonly string[] = ["f001", "f008", "f003", "fparty", "m008", "m018", "m020"];
export const FLOWERED: readonly string[] = ["f001", "f008", "fparty", "m008"];
/* A top whose hem isn't level: it's told from the denim under it by its red, the others by the height of the belt */
export const HEMMED: readonly string[] = ["f001"];
/* The heads whose hair is in tight curls: nothing runs along it, for the light to shine on */
export const CURLED: readonly string[] = ["m004"];
export enum Print { None, Stripes, Flowers, Checks }

export const TOPS: readonly Color[] = [
    [0.72, 0.70, 0.66], [0.72, 0.70, 0.66], [0.60, 0.52, 0.40], [0.62, 0.17, 0.11], [0.03, 0.30, 0.31], [0.015, 0.026, 0.070], [0.22, 0.38, 0.56], [0.20, 0.27, 0.16], [0.52, 0.30, 0.06], [0.56, 0.24, 0.27],
    [0.016, 0.016, 0.018], [0.05, 0.05, 0.055], [0.25, 0.25, 0.26], [0.26, 0.05, 0.035], [0.34, 0.28, 0.45], [0.68, 0.38, 0.26], [0.10, 0.16, 0.05], [0.06, 0.14, 0.30]
];
/* Under the belt when it isn't the denim of the picture */
export const BOTTOMS: readonly Color[] = [[0.38, 0.32, 0.23], [0.60, 0.56, 0.49], [0.017, 0.017, 0.019], [0.014, 0.022, 0.050], [0.11, 0.11, 0.06], [0.20, 0.20, 0.21], [0.24, 0.17, 0.10]];
export const SUIT_CLOTHS: readonly Color[] = [[0.020, 0.028, 0.055], [0.045, 0.045, 0.050], [0.16, 0.16, 0.17], [0.42, 0.36, 0.27], [0.015, 0.015, 0.017], [0.13, 0.085, 0.055]];

/* From the lightest to the darkest */
export const SKINS: readonly Color[] = [[0.60, 0.40, 0.31], [0.53, 0.32, 0.225], [0.43, 0.255, 0.165], [0.36, 0.195, 0.115], [0.24, 0.125, 0.072], [0.15, 0.076, 0.045], [0.095, 0.047, 0.029]];
/* The dark ones first: a dark skin has one of the first three. The last one is gray */
export const HAIRS: readonly Color[] = [[0.008, 0.006, 0.005], [0.017, 0.010, 0.007], [0.028, 0.015, 0.009], [0.050, 0.026, 0.014], [0.075, 0.026, 0.011], [0.16, 0.095, 0.048], [0.36, 0.23, 0.11], [0.24, 0.23, 0.22]];
