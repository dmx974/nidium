/*
 * Where the mesher looks for each part of a car, and how finely: what one sees from a meter away has cells of a few
 * millimeters, the skin of 4 cm (its edges are cut by the shader).
 */
import type { CarType } from "../../../physics/car-types.ts";
import type { Volume } from "../../solid/mesher.ts";
import { Part } from "../../shaders/vehicles/parts.ts";
import { craftLevels, sized } from "./crafts.ts";
import { lookOf } from "./looks.ts";

type Box = readonly [readonly [number, number, number], readonly [number, number, number]];

/* The two levels a machine with a bigger picture makes when the game starts, for the cars next to the eye */
export const nearLevels = (t: CarType, type: number): Volume[][] => meshed(t, type).slice(0, 2);

/* What tools/cars folds into the levels of assets/cars.bin: one that has all of its parts, and one to be seen from far */
export const sources = (t: CarType, type: number): Volume[][] => meshed(t, type).slice(1);

function meshed(t: CarType, type: number): Volume[][] {
    return (t.shape ? craftLevels(t, type) : carLevels(t, type)).map((level) => level.map(roomy));
}

/* What is less than a cell from a side of its volume isn't meshed. A side at the middle stays there: the other half is its mirror */
function roomy(v: Volume): Volume {
    const out = v.cell * 1.2, [x, y, z] = v.from;
    return { ...v, from: [x == 0 ? 0 : x - out, y - out, z - out], to: [v.to[0] + out, v.to[1] + out, v.to[2] + out] };
}

function carLevels(t: CarType, type: number): Volume[][] {
    const close = nearCar(t, type), first = sized(close, 0);
    /* The frame of a windshield without a roof is as thin as the cells can be */
    const second = sized(close, 1).map((v, k) => (t.open && v.kind == Part.Skin ? first[k] : v));
    return [first, second, farCar(t, type, [0.045, 0.036, 0.024])];
}

function nearCar(t: CarType, type: number): Volume[] {
    const look = lookOf(t), hl = t.L / 2, hw = t.W / 2, seat = t.seats[0], [wx, wy, wz] = t.wheelAt, out: Volume[] = [];
    const add = (kind: Part, [from, to]: Box, cell: number, mirror = false, more = 0): void => {
        out.push({ kind, type, from, to, cell, mirror, more: [more, 0, 0, 0] });
    };
    /* A bigger one has bigger cells, not more of them */
    const big = Math.max(1, Math.sqrt(t.L * t.H / 6.8));
    add(Part.Skin, skinBox(t), (t.open ? 0.0185 : 0.034) * big);
    add(Part.Cabin, [[-hw, t.clear, seat[2] - 1.6], [hw, t.belt + 0.08, t.zs[0] + 0.12]], 0.040);
    add(Part.Seats, [[-hw, t.clear + 0.02, seat[2] - 1.5], [hw, seat[1] + 0.90, seat[2] + 0.36]], 0.032);
    add(Part.Steering, [[wx - 0.21, wy - 0.21, wz - 0.10], [wx + 0.21, wy + 0.21, wz + 0.24]], 0.014);
    if (t.zB > -5) {
        const rear = t.zC > -5 ? t.zC - 0.02 : t.zB - 0.02;
        add(Part.DoorCard, [[hw * 0.55, t.clear + 0.08, rear], [hw + 0.02, t.belt + 0.03, t.zs[0]]], 0.036, true);
        add(Part.Handle, [[hw - 0.17, t.belt - 0.185, (t.zC > -5 ? t.zC : t.zB) + 0.03], [hw + 0.07, t.belt - 0.085, t.zB + 0.29]], 0.0062, true);
        add(Part.Mirror, [[hw - 0.14, t.belt - 0.06, Math.min(t.zs[0] - 0.14, t.zf - t.R - look.arch[1] - 0.09) - 0.21], [hw + 0.23, t.belt + 0.29, t.zs[0] + 0.03]], 0.0105, true);
    }
    for (const z of [t.zf, t.zr]) {
        const r = t.R + 0.14, k = t.R / 0.34, x = hw - 0.115;
        add(Part.Liner, [[hw - 0.44, t.clear - 0.02, z - r], [hw + 0.02, t.R * 2 + 0.15, z + r]], 0.050, true, z);
        const wheel: Box = [[x - 0.125 * k, 0, z - t.R - 0.01], [x + 0.125 * k, t.R * 2 + 0.01, z + t.R + 0.01]];
        add(Part.Tyre, wheel, 0.020 * k, true, z);
        add(Part.Rim, [[wheel[0][0], t.R * 0.27, z - t.R * 0.73], [wheel[1][0], t.R * 1.73, z + t.R * 0.73]], 0.0145 * k, true, z);
        add(Part.Brake, [[x - 0.05, t.R * 0.42, z - t.R * 0.58], [x + 0.09, t.R * 1.58, z + t.R * 0.58]], 0.0155 * k, true, z);
    }
    add(Part.Wiper, [[-hw, t.belt - 0.02, t.zs[0] - 0.62], [hw, t.belt + 0.25, t.zs[0] + 0.16]], 0.0058);
    const plate = (y: number, z0: number, z1: number): void => add(Part.Plate, [[-0.18, y - 0.10, z0], [0.18, y + 0.10, z1]], 0.0085);
    plate(look.plates[0], hl - 0.16, hl + 0.03);
    plate(look.plates[1], -hl - 0.03, -hl + 0.20);
    if (look.exhausts) add(Part.Exhaust, [[hw * 0.6 - 0.10, t.clear + 0.03, -hl - 0.05], [hw * 0.6 + 0.10, t.clear + 0.15, -hl + 0.13]], 0.0095, true);
    if (!t.open) add(Part.Roof, [[-hw * 0.8, t.H - 0.16, t.zs[2] - 0.28], [hw * 0.8, t.H + 0.17, t.zs[1] + 0.05]], 0.0105);
    return out;
}

/*
 * A car across the street, or at the end of the avenue: its skin, plain wheels whose rims are painted, its mirrors, the
 * sign or the lights of its roof. cells: of the skin, of the wheels, of what is small
 */
function farCar(t: CarType, type: number, cells: readonly [number, number, number]): Volume[] {
    const [from, to] = skinBox(t), hw = t.W / 2, k = t.R / 0.34, x = hw - 0.115, out: Volume[] = [{ kind: Part.Skin, type, from, to, cell: cells[0], coarse: true }];
    for (const z of [t.zf, t.zr]) out.push({
        kind: Part.Tyre, type, from: [x - 0.12 * k, 0, z - t.R], to: [x + 0.12 * k, t.R * 2, z + t.R], cell: cells[1] * k, mirror: true, coarse: true, more: [z, 0, 0, 0]
    });
    if (t.zB > -5) out.push({ kind: Part.Mirror, type, from: [hw - 0.14, t.belt - 0.06, t.zs[0] - 0.70], to: [hw + 0.23, t.belt + 0.29, t.zs[0] + 0.05], cell: cells[2], mirror: true, coarse: true });
    if (t.kind && t.kind != 3) out.push({ kind: Part.Roof, type, from: [-0.7, t.H - 0.1, t.zs[2]], to: [0.7, t.H + 0.17, t.zs[1]], cell: cells[2], coarse: true });
    return out;
}

function skinBox(t: CarType): Box {
    return [[-t.W / 2 - 0.09, Math.max(0.02, t.clear - 0.05), -t.L / 2 - 0.05], [t.W / 2 + 0.09, t.H + 0.05, t.L / 2 + 0.05]];
}
