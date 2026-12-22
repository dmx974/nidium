/*
 * The map of the island as a picture, 1.5 pixels per meter: what the minimap (in the last pass of the renderer) and
 * the map of the phone show.
 */
import { kindOf, BLOCK_DEPTH, BLOCK_WIDTH, BlockKind } from "./blocks.ts";
import { PLAN, nodeX, nodeZ } from "./plan.ts";
import type { City } from "./city.ts";

/* The rectangle of the world it shows; the last pass (src/gpu/shaders/final.ts) has the same numbers */
export const MAP = { x: -140, z: -560, width: 840, depth: 1120, scale: 1.5 } as const;

const COLORS = {
    sea: "#1d4a5e", shallow: "#2f7484", sand: "#c9b184", land: "#4c5a45", road: "#d9d6cf", block: "#5f665f", park: "#4f7a45", parking: "#4b4f52",
    roof: "#8b8f8c", tower: "#a9b0b4", pier: "#a08a66"
} as const;

export function drawMap(city: City): Canvas {
    const width = MAP.width * MAP.scale, height = MAP.depth * MAP.scale, canvas = new Canvas(width, height);
    canvas.setSurfaceSize(width, height);
    const ctx = canvas.getContext("2d");
    ctx.scale(MAP.scale, MAP.scale);
    ctx.translate(-MAP.x, -MAP.z);
    const fill = (color: string, x: number, z: number, w: number, d: number): void => {
        ctx.fillStyle = color;
        ctx.fillRect(x, z, w, d);
    };
    const edge = PLAN.Z1 + 7;
    fill(COLORS.sea, MAP.x, MAP.z, MAP.width, MAP.depth);
    fill(COLORS.shallow, -96, -edge - 4, PLAN.X1 + 112, 2 * edge + 8);
    fill(COLORS.sand, -78, -edge, 60, 2 * edge);
    fill(COLORS.land, PLAN.SHORE, -edge, PLAN.X1 - PLAN.SHORE + 7, 2 * edge);
    fill(COLORS.block, PLAN.SHORE, -PLAN.Z1, PLAN.X1 - PLAN.SHORE, 2 * PLAN.Z1);
    for (let z = -430; z <= 440; z += 62) fill(COLORS.pier, 567, z - 1.5, 72, 3);
    fill(COLORS.road, -PLAN.RW, PLAN.Z0 - PLAN.RW, PLAN.NX * PLAN.PX + 2 * PLAN.RW, 2 * (PLAN.RW - PLAN.Z0));
    for (let j = 0; j < PLAN.NZ; j++) {
        for (let i = 0; i < PLAN.NX; i++) {
            const kind = kindOf(i, j);
            ctx.fillStyle = kind == BlockKind.Park ? COLORS.park : kind == BlockKind.Parking ? COLORS.parking : COLORS.block;
            ctx.beginPath();
            ctx.roundRect(nodeX(i) + PLAN.RW, nodeZ(j) + PLAN.RW, BLOCK_WIDTH, BLOCK_DEPTH, 5);
            ctx.fill();
        }
    }
    for (const f of city.footprints) fill(f.height > 45 ? COLORS.tower : COLORS.roof, f.x - f.w / 2, f.z - f.d / 2, f.w, f.d);
    return canvas;
}
