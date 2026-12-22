/*
 * The looks that are taken from the library, and who is made of them for the story: whose head on whose body, and the
 * colors of their clothes. The bodies of the library have the same bones (one set for the women, one for the men): a head
 * goes on any body whose collar hides where it ends (collar.ts). The others are put together while the game runs.
 */
import type { Color, Named } from "../../src/gpu/meshes/people/body-file.ts";

/* The folder of each look; the color of its skin and of its hair in its pictures (linear) */
export interface LookSource { folder: string; hat?: boolean; skin: Color; hair: Color }
export const LOOKS: Readonly<Record<string, LookSource>> = {
    f001: { folder: "Adults/Female_Adult_01", skin: [0.599, 0.298, 0.177], hair: [0.33, 0.18, 0.08] }, f003: { folder: "Adults/Female_Adult_03", skin: [0.536, 0.239, 0.139], hair: [0.0073, 0.0055, 0.0042] }, f005: { folder: "Adults/Female_Adult_05", skin: [0.612, 0.276, 0.157], hair: [0.012, 0.007, 0.0051] },
    f008: { folder: "Adults/Female_Adult_08", skin: [0.56, 0.28, 0.157], hair: [0.03, 0.0155, 0.009] }, f012: { folder: "Adults/Female_Adult_12", skin: [0.56, 0.263, 0.142], hair: [0.035, 0.0134, 0.0071] }, fparty: { folder: "Adults/Female_Party_01", skin: [0.573, 0.267, 0.145], hair: [0.57, 0.38, 0.19] },
    fsuit: { folder: "Professions/Business_Female_02", skin: [0.612, 0.284, 0.167], hair: [0.2, 0.116, 0.059] }, fguard: { folder: "Professions/Security_Female_01", hat: true, skin: [0.567, 0.272, 0.154], hair: [0.08, 0.038, 0.0137] },
    m001: { folder: "Adults/Male_Adult_01", skin: [0.536, 0.28, 0.173], hair: [0.022, 0.0103, 0.0058] }, m004: { folder: "Adults/Male_Adult_04", skin: [0.25, 0.125, 0.065], hair: [0.0158, 0.0097, 0.0068] }, m007: { folder: "Adults/Male_Adult_07", skin: [0.453, 0.205, 0.101], hair: [0.0176, 0.0091, 0.0052] },
    m008: { folder: "Adults/Male_Adult_08", skin: [0.592, 0.276, 0.154], hair: [0.045, 0.022, 0.0115] }, m013: { folder: "Adults/Male_Adult_13", skin: [0.573, 0.263, 0.17], hair: [0.05, 0.0212, 0.011] }, m018: { folder: "Adults/Male_Adult_18", hat: true, skin: [0.078, 0.025, 0.013], hair: [0.008, 0.006, 0.005] },
    m020: { folder: "Adults/Male_Adult_20", skin: [0.453, 0.208, 0.146], hair: [0.032, 0.013, 0.008] }, msuit: { folder: "Professions/Business_Male_02", skin: [0.646, 0.339, 0.194], hair: [0.0085, 0.007, 0.005] }, mplaid: { folder: "Professions/Delivery_Male_01", hat: true, skin: [0.43, 0.22, 0.14], hair: [0.0144, 0.008, 0.0056] },
    mpolice: { folder: "Professions/Police_Male_01", hat: true, skin: [0.30, 0.135, 0.06], hair: [0.006, 0.0033, 0.0018] }
};

/* What a skin is (linear). None: the one of the pictures */
const SKIN = { pale: [0.60, 0.40, 0.31], light: [0.53, 0.32, 0.225], olive: [0.43, 0.255, 0.165], tan: [0.36, 0.195, 0.115], brown: [0.24, 0.125, 0.072], dark: [0.105, 0.052, 0.032] } as const satisfies Record<string, Color>;

type Dyed = Pick<Named, "top" | "bottom">;
export interface Person { name: string; head: string; body: string; dye?: Dyed; skin?: Color; /* What the color of the hair is multiplied by */ hair?: Color }
const dye = (top: Color | null, bottom: Color | null = null, topMuch = 0.92, bottomMuch = 0.92): Dyed => ({ top: top ? [...top, topMuch] : undefined, bottom: bottom ? [...bottom, bottomMuch] : undefined });

const NAVY: Color = [0.010, 0.017, 0.044], BLACK: Color = [0.012, 0.012, 0.014], LINEN: Color = [0.62, 0.56, 0.46];
export const PEOPLE: readonly Person[] = [
    /* The one who is played, with what she wears */
    { name: "Lead:0", head: "f005", body: "f001", skin: SKIN.olive, dye: dye(LINEN) },
    { name: "Lead:1", head: "f005", body: "f012", skin: SKIN.olive, dye: dye([0.42, 0.42, 0.40], [0.16, 0.15, 0.09]) },
    { name: "Lead:2", head: "f005", body: "fguard", skin: SKIN.olive, dye: dye([0.72, 0.16, 0.10], BLACK) },
    { name: "Lead:3", head: "f005", body: "fsuit", skin: SKIN.olive, dye: dye([0.16, 0.165, 0.175], [0.15, 0.155, 0.165]) },
    { name: "Lead:4", head: "f005", body: "fguard", skin: SKIN.olive },
    { name: "Lead:5", head: "f005", body: "f012", skin: SKIN.olive, dye: dye([0.03, 0.20, 0.24], [0.02, 0.07, 0.09]) },
    { name: "Lead:6", head: "f005", body: "f001", skin: SKIN.olive, dye: dye([0.04, 0.34, 0.33]) },
    { name: "Lead:7", head: "f005", body: "f012", skin: SKIN.olive, dye: dye(BLACK, BLACK) },
    /* The story */
    { name: "Named:0", head: "fsuit", body: "fsuit", skin: SKIN.tan, dye: dye([0.60, 0.53, 0.41], [0.56, 0.49, 0.38]), hair: [1.3, 1.75, 2.8] },
    { name: "Named:1", head: "mplaid", body: "mplaid", skin: SKIN.tan, dye: dye([0.035, 0.060, 0.120], NAVY) },
    { name: "Named:2", head: "f008", body: "f001", skin: SKIN.brown, dye: dye([0.10, 0.11, 0.05]) },
    { name: "Named:3", head: "m013", body: "msuit", skin: SKIN.pale, dye: dye([0.70, 0.67, 0.60], [0.68, 0.65, 0.58]), hair: [2.4, 3.6, 5.6] },
    { name: "Named:4", head: "m018", body: "m018", dye: dye(BLACK, BLACK) },
    { name: "Named:5", head: "fguard", body: "fguard", skin: SKIN.pale, dye: dye(NAVY, BLACK) },
    { name: "Named:6", head: "m004", body: "m001", skin: SKIN.brown, dye: dye([0.70, 0.22, 0.30], [0.36, 0.31, 0.22]) },
    { name: "Officer:man", head: "mpolice", body: "mpolice", skin: SKIN.tan, dye: dye([0.05, 0.10, 0.19], NAVY) }, { name: "Officer:woman", head: "fguard", body: "fguard", skin: SKIN.light, dye: dye([0.05, 0.10, 0.19], NAVY) },
    { name: "Tactical:man", head: "mpolice", body: "mpolice", skin: SKIN.tan, dye: dye(BLACK, BLACK) }, { name: "Tactical:woman", head: "fguard", body: "fguard", skin: SKIN.light }
];
