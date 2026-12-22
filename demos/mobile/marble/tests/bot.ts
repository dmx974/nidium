/*
 * A player made of numbers : it follows the route of a level by tilting the world and jumping. The self test uses
 * it to prove that every level can be finished.
 */

import { GRAVITY, MAX_TILT, windStrength } from "../src/game/physics.ts";
import type { Sim } from "../src/game/sim.ts";
import type { RoutePoint } from "../src/game/world.ts";

export class Bot {
    tx = 0;
    tz = 0;
    private i = 0;
    private teleported = 0;
    private falls = 0;
    private riding: RoutePoint | null = null;

    constructor(readonly sim: Sim) {}

    /* Sets this.tx, this.tz for what comes, and jumps */
    think(): void {
        const sim = this.sim, m = sim.marble, w = sim.world;
        if (sim.falls !== this.falls) {
            this.falls = sim.falls;
            this.riding = null;
            this.i = sim.checkpoint ? Math.max(0, sim.checkpoint.route) : 0;
        }
        const p = w.route[this.i];
        if (!p) { this.tx = this.tz = 0; return; }
        const pz = -p.s;
        let gx = p.x - m.x, gz = pz - m.z;
        const dist = Math.hypot(gx, gz);
        let speed = p.speed || 5;

        // Waiting for a moving stone : hold still at the point
        let holding = false;
        if (p.wait) {
            const s = p.wait.solid, at = p.wait.at;
            // (for a stone that slides across: where it will be when the marble gets there)
            const soon = at === 0.5 ? s.bx + s.move!.dx * (0.5 - 0.5 * Math.cos(2 * Math.PI * ((w.t + 0.45) / s.move!.period + s.move!.phase))) : 0;
            const ready = at === 0.5 ? Math.abs(soon - m.x) < 0.5 : Math.abs(s.s - at) < 0.03;
            if (ready && dist < 1.2) { this.i++; return this.think(); }
            holding = true;
        }
        if (p.hold) {
            const s = p.hold.solid, at = p.hold.at;
            if (dist < 1.3) this.riding = p;
            if (this.riding === p) {
                if (Math.abs(s.s - at) < 0.05) { this.riding = null; this.i++; return this.think(); }
                // Stay in the middle of what carries the marble
                this.steer((s.x - m.x) * 3 + s.vx, (s.z - m.z) * 3 + s.vz);
                return;
            }
        }
        // Waiting for a magnet to glow
        if (p.glow) {
            const g = p.glow, k = ((w.t / g.pulse + g.phase) % 1 + 1) % 1;
            if (k < 0.08 && dist < 1.4) { this.i++; return this.think(); }
            holding = true;
        }

        // Crossing a stone that slides : follow it sideways while rolling on
        if (p.across && -m.z < p.s - 0.5) {
            const st = p.across, near = -st.z - st.hz;
            const on = -m.z > near - 0.2 && -m.z < near + st.hz * 2;
            this.steer(on ? (st.x - m.x) * 3 + st.vx : (p.x - m.x) * 2, -(p.speed || 4));
            return;
        }

        const last = this.i === w.route.length - 1;
        const reach = p.r || 1;
        if (!holding) {
            if (p.portal) {
                if (sim.teleported > this.teleported) { this.teleported = sim.teleported; this.i++; return this.think(); }
            } else {
                // Reached, or gone past it forward
                const past = m.z < pz - 0.1 && Math.abs(gx) < 1.2 && !p.jump;
                if ((dist < reach || past || (p.jump && m.z < pz && Math.abs(gx) < 1.5)) && !last) {
                    if (p.jump) sim.jump();
                    this.i++;
                    return this.think();
                }
            }
        }
        this.teleported = sim.teleported;

        if (holding || last) speed = Math.min(speed, dist * 2);
        const k = dist > 1e-4 ? speed / Math.max(dist, holding || last ? 1 : 1e-4) : 0;
        // Aim at the line to the point, and correct sideways a little more than forward
        this.steer(gx * k, gz * k);
    }

    /* Tilts towards a wanted velocity, against what the wind does */
    private steer(vx: number, vz: number): void {
        const sim = this.sim, m = sim.marble, w = sim.world;
        const ice = m.ground && m.ground.mat === "ice";
        let ax = (vx - m.vx) * (ice ? 2.5 : 3.5), az = (vz - m.vz) * (ice ? 2.5 : 3.5);
        for (const wd of w.winds) {
            if (Math.abs(m.x - wd.x) < wd.hx && Math.abs(m.z - wd.z) < wd.hz) ax -= wd.fx * windStrength(wd, w.t) * 1.2;
        }
        const scale = 1 / (GRAVITY * Math.sin(MAX_TILT) * (ice ? 1 : 0.72));
        this.tx = Math.max(-1, Math.min(1, ax * scale));
        this.tz = Math.max(-1, Math.min(1, az * scale));
    }
}
