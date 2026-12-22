/*
 * The shortest way along the roads to a place: the corners one turns at, for the map and the minimap.
 */
import { PLAN, nodeX, nodeZ } from "../world/plan.ts";
import { DX, DZ, HEADINGS, canLeave, nearestI, nearestJ } from "../world/roads.ts";

export interface Corner { x: number; z: number }

const COLUMNS = PLAN.NX + 1, ROWS = PLAN.NZ + 1;

/* From where one is to there; both ends are part of it */
export function findRoute(fromX: number, fromZ: number, toX: number, toZ: number): Corner[] {
    const start = nearestI(fromX) + nearestJ(fromZ) * COLUMNS, end = nearestI(toX) + nearestJ(toZ) * COLUMNS;
    const cost = new Float64Array(COLUMNS * ROWS).fill(Infinity), before = new Int16Array(COLUMNS * ROWS).fill(-1), open = new Set<number>([start]);
    /* The first crossing isn't always the closest one: what it costs to get there counts */
    cost[start] = Math.abs(nodeX(start % COLUMNS) - fromX) + Math.abs(nodeZ(Math.floor(start / COLUMNS)) - fromZ);
    while (open.size) {
        let at = -1;
        for (const node of open) if (at < 0 || cost[node] < cost[at]) at = node;
        if (at == end) break;
        open.delete(at);
        const i = at % COLUMNS, j = Math.floor(at / COLUMNS);
        for (const h of HEADINGS) {
            if (!canLeave(i, j, h)) continue;
            const next = at + DX[h] + DZ[h] * COLUMNS, far = cost[at] + (DX[h] ? PLAN.PX : PLAN.PZ);
            if (far < cost[next]) { cost[next] = far; before[next] = at; open.add(next); }
        }
    }
    const nodes: Corner[] = [];
    for (let at = end; at >= 0; at = before[at]) nodes.unshift({ x: nodeX(at % COLUMNS), z: nodeZ(Math.floor(at / COLUMNS)) });
    /* What lies behind either end is no detour to make */
    if (nodes.length > 1 && between(nodes[0], nodes[1], fromX, fromZ)) nodes.shift();
    if (nodes.length > 1 && between(nodes[nodes.length - 1], nodes[nodes.length - 2], toX, toZ)) nodes.pop();
    return [{ x: fromX, z: fromZ }, ...nodes, { x: toX, z: toZ }];
}

/* So many meters along it, one point each |step| */
export function* along(route: readonly Corner[], step: number): Generator<Corner> {
    let left = step;
    for (let k = 1; k < route.length; k++) {
        const a = route[k - 1], b = route[k], d = Math.hypot(b.x - a.x, b.z - a.z);
        for (; left < d; left += step) yield { x: a.x + (b.x - a.x) * left / d, z: a.z + (b.z - a.z) * left / d };
        left -= d;
    }
}

function between(a: Corner, b: Corner, x: number, z: number): boolean {
    return a.x == b.x ? Math.abs(x - a.x) < 16 && (z - a.z) * (z - b.z) < 0 : Math.abs(z - a.z) < 16 && (x - a.x) * (x - b.x) < 0;
}
