/* What the title and the map show : the islands, the marble bouncing on the chosen one */

import { nodePosition } from "./render/map-scene.ts";
import { MapCamera } from "./render/cameras.ts";
import { mapLights } from "./render/lights.ts";
import type { Stage } from "./stage.ts";
import { isOpen } from "./store.ts";
import type { LevelRecord } from "./game/progress.ts";

export class MenuView {
    readonly camera = new MapCamera();
    private snap = true;

    constructor(private readonly stage: Stage) {}

    cut(selected: number): void {
        this.camera.target = selected;
        this.camera.cut();
        this.snap = true;
    }

    frame(dt: number, selected: number, records: Array<LevelRecord | null>, title: boolean): void {
        const v = this.stage.view, renderer = this.stage.renderer!, m = v.marble;
        this.camera.target = selected;
        const [x, y, z] = nodePosition(selected);
        const k = this.snap ? 1 : 1 - Math.exp(-dt * 8), bounce = Math.abs(Math.sin(v.time * 2.2));
        this.snap = false;
        m.x += (x - m.x) * k;
        m.z += (z - m.z) * k;
        m.y = y + m.radius + bounce * 0.22;
        m.squash = Math.max(0, 0.12 - bounce * 0.5);
        m.sx = 0; m.sy = 1; m.sz = 0;
        const half = v.time * 0.35;
        m.q[0] = 0.3 * Math.sin(half); m.q[1] = 0.9 * Math.sin(half); m.q[2] = 0.316 * Math.sin(half); m.q[3] = Math.cos(half);
        const tint = this.stage.palette.now.tint;
        m.tint[0] = tint[0]; m.tint[1] = tint[1]; m.tint[2] = tint[2];

        this.camera.update(v, dt, renderer.width / renderer.height, title);
        v.dof = title ? 0.55 : 0.4;
        v.ghost = null;
        v.flash = 0; v.exposure = 1; v.saturation = 1;
        const fx = renderer.effects;
        mapLights(fx, records, selected, (level) => isOpen(records, level), v.target[2]);
        v.crystals = fx.crystalCount; v.rings = fx.ringCount; v.halos = fx.haloCount;
    }
}
