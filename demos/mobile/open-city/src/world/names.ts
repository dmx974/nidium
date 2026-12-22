/*
 * The names of the roads, for the interface: avenues from the sea to the bay, streets from north to south.
 */
import { PLAN } from "./plan.ts";

export const AVENUES = ["Ocean Row", "Coral Avenue", "Mangrove Avenue", "Meridian Avenue", "Heron Avenue", "Lagoon Avenue", "Bay Drive"] as const;
export const STREETS = [
    "Lighthouse Street", "Conch Street", "Pelican Street", "Citrus Street", "Tamarind Street", "Plaza Street", "Palmetto Street", "Marlin Street",
    "Hibiscus Street", "Driftwood Street", "Cayo Street", "Saffron Street", "South Point Street"
] as const;

export function placeName(x: number, z: number): string {
    if (x < -90 || x > PLAN.X1 + 12) return x < 0 ? "Open water" : "Coralina Bay";
    if (x < PLAN.SHORE) return "Coralina Beach";
    if (x < -PLAN.RW) return "The Strand";
    const i = Math.min(PLAN.NX, Math.max(0, Math.round(x / PLAN.PX))), j = Math.min(PLAN.NZ, Math.max(0, Math.round((z - PLAN.Z0) / PLAN.PZ)));
    return Math.abs(x - i * PLAN.PX) <= Math.abs(z - PLAN.Z0 - j * PLAN.PZ) ? AVENUES[i] : STREETS[j];
}
