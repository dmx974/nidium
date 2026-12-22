/*
 * The instances of what glows : crystals, rings, halos (soft lights, beams, the veil of a gate) and sparks, written
 * in arrays the renderer sends to the GPU.
 */

import type { Vec3 } from "../game/world.ts";

export const MAX_CRYSTALS = 96, MAX_RINGS = 48, MAX_HALOS = 128, MAX_SPARKS = 512;

export enum Halo { Glow = 0, Beam = 1, Veil = 2 }

export interface Ring {
    x: number; y: number; z: number;
    radius: number;
    tube: number;
    /* Lying on the floor, or standing and turned by yaw */
    upright?: boolean;
    yaw?: number;
    spin: number;
    color: Vec3;
    bright: number;
}

export class Effects {
    readonly crystals = new Float32Array(MAX_CRYSTALS * 8);
    readonly rings = new Float32Array(MAX_RINGS * 12);
    readonly halos = new Float32Array(MAX_HALOS * 12);
    readonly sparks = new Float32Array(MAX_SPARKS * 12);
    crystalCount = 0;
    ringCount = 0;
    haloCount = 0;
    /* The part of the sparks that changed since the last frame */
    sparkLow = 0;
    sparkHigh = MAX_SPARKS;
    private sparkAt = 0;

    constructor() {
        for (let i = 0; i < MAX_SPARKS; i++) this.sparks[i * 12 + 3] = -100;
    }

    begin(): void {
        this.crystalCount = this.ringCount = this.haloCount = 0;
    }

    crystal(x: number, y: number, z: number, size: number, color: Vec3): void {
        if (this.crystalCount >= MAX_CRYSTALS) return;
        const d = this.crystals, o = this.crystalCount++ * 8;
        d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size;
        d[o + 4] = color[0]; d[o + 5] = color[1]; d[o + 6] = color[2]; d[o + 7] = 1;
    }

    ring(r: Ring): void {
        if (this.ringCount >= MAX_RINGS) return;
        const d = this.rings, o = this.ringCount++ * 12;
        d[o] = r.x; d[o + 1] = r.y; d[o + 2] = r.z; d[o + 3] = r.spin;
        d[o + 4] = r.radius; d[o + 5] = r.tube; d[o + 6] = r.upright ? 1 : 0; d[o + 7] = r.yaw ?? 0;
        d[o + 8] = r.color[0]; d[o + 9] = r.color[1]; d[o + 10] = r.color[2]; d[o + 11] = r.bright;
    }

    halo(x: number, y: number, z: number, halfWidth: number, halfHeight: number, kind: Halo, color: Vec3, alpha: number): void {
        if (this.haloCount >= MAX_HALOS) return;
        const d = this.halos, o = this.haloCount++ * 12;
        d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = 0;
        d[o + 4] = halfWidth; d[o + 5] = halfHeight; d[o + 6] = kind; d[o + 7] = 0;
        d[o + 8] = color[0]; d[o + 9] = color[1]; d[o + 10] = color[2]; d[o + 11] = alpha;
    }

    spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, born: number, life: number,
        color: Vec3, size: number): void {
        const i = this.sparkAt, o = i * 12, s = this.sparks;
        this.sparkAt = (i + 1) % MAX_SPARKS;
        s[o] = x; s[o + 1] = y; s[o + 2] = z; s[o + 3] = born;
        s[o + 4] = vx; s[o + 5] = vy; s[o + 6] = vz; s[o + 7] = life;
        s[o + 8] = color[0]; s[o + 9] = color[1]; s[o + 10] = color[2]; s[o + 11] = size;
        if (i < this.sparkLow) this.sparkLow = i;
        if (i + 1 > this.sparkHigh) this.sparkHigh = i + 1;
    }

    burst(x: number, y: number, z: number, count: number, speed: number, life: number, color: Vec3, size: number, now: number): void {
        for (let i = 0; i < count; i++) {
            const a = Math.random() * 6.283, u = Math.random() * 2 - 0.6, k = speed * (0.35 + Math.random() * 0.65);
            const flat = Math.sqrt(Math.max(0, 1 - u * u));
            this.spark(x, y, z, Math.cos(a) * flat * k, u * k + speed * 0.35, Math.sin(a) * flat * k,
                now, life * (0.6 + Math.random() * 0.6), color, size);
        }
    }
}
