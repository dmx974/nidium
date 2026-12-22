/*
 * The camera behind the player: it turns with the fingers, comes back behind a car that drives, and never goes through
 * a wall.
 */
import { angleTo, clamp, ease, mix } from "../core/math.ts";
import type { Scene } from "../gpu/scene.ts";
import type { Colliders } from "../world/colliders.ts";
import { standHeight } from "../world/plan.ts";
import type { Controls } from "../input/controls.ts";
import type { Player } from "./player/player.ts";

/* Who asks whether a place shows, before something appears there */
export interface Eye { sees(x: number, z: number): boolean }

/* A place the camera is given: from where, to what, how wide (radians) */
export interface Staged { x: number; y: number; z: number; atX: number; atY: number; atZ: number; fov: number }

const LOWEST = -0.95, HIGHEST = 0.42;

export class ChaseCamera implements Eye {
    yaw = Math.PI;
    pitch = -0.08;
    /* A hit shakes it */
    shake = 0;
    private x = 0; private y = 0; private z = 0;
    private distance = 4;
    private far = 4;
    private untouched = 10;
    private fov = 1;
    private halfWidth = 0.6;
    private inCar = 0;
    /* 0 to 1: over the shoulder, to aim */
    private close = 0;
    /* Where a scene of the story puts it; null: behind the player */
    staged: Staged | null = null;

    constructor(private readonly scene: Scene, private readonly colliders: Colliders) {}

    /* At once behind the player */
    reset(player: Player, yaw = player.yaw): void {
        this.yaw = yaw;
        this.pitch = -0.06;
        this.inCar = player.car ? 1 : 0;
        this.x = player.x; this.y = player.y; this.z = player.z;
        this.far = this.distance = 4;
        this.scene.cut = true;
    }

    sees(x: number, z: number): boolean {
        const { eye } = this.scene, dx = x - eye.x, dz = z - eye.z;
        return Math.abs(angleTo(this.yaw, Math.atan2(dx, dz))) < this.halfWidth + 0.12;
    }

    /* The player isn't in its car anymore: from where the camera is */
    settle(): void {
        this.inCar = 0.5;
    }

    /* Turns to somebody who is aimed at */
    face(dt: number, yaw: number, pitch: number): void {
        this.yaw += angleTo(this.yaw, yaw) * ease(9, dt);
        this.pitch += (pitch - this.pitch) * ease(7, dt);
        this.untouched = 0;
    }

    /* The recoil of a shot, a hit that lands */
    kick(up: number): void {
        this.pitch = Math.min(HIGHEST, this.pitch + up);
        this.shake = Math.max(this.shake, up * 14);
    }

    step(dt: number, controls: Controls, player: Player, aspect: number, aims = false): void {
        if (this.staged) { this.stage(this.staged, controls, aspect); return; }
        const { car } = player, turned = controls.lookX != 0 || controls.lookY != 0;
        this.yaw -= controls.lookX;
        this.pitch = clamp(this.pitch - controls.lookY, LOWEST, HIGHEST);
        controls.lookX = controls.lookY = 0;
        this.untouched = turned ? 0 : this.untouched + dt;

        const speed = car ? car.speed : player.speed, seated = car ? 1 : 0;
        this.inCar += (seated - this.inCar) * ease(3.2, dt);
        this.close += ((aims ? 1 : 0) - this.close) * ease(8, dt);
        if (car && this.untouched > 1.1 && (speed > 2 || car.flies)) {
            /* Behind where it goes more than where it looks: a drift is seen from its side */
            const reversing = car.forwardSpeed < -2, heading = reversing ? car.yaw : car.yaw + angleTo(car.yaw, Math.atan2(car.vx, car.vz)) * 0.45;
            const back = ease(clamp(speed * 0.18, car.flies ? 2 : 0.6, 3.4), dt);
            this.yaw += angleTo(this.yaw, heading) * back;
            this.pitch += ((car.flies ? -0.2 : -0.115) - this.pitch) * back * 0.6;
        }

        /* What it looks at: over the shoulder of who walks, over the roof of a car */
        const k = this.inCar, follow = ease(car ? 26 : 16, dt), high = mix(player.foot.crouched ? 1.1 : 1.52, car ? car.type.H + 0.12 : 1.5, k);
        this.x += (player.x - this.x) * follow; this.z += (player.z - this.z) * follow;
        this.y += (player.y + player.air + high - (seated ? car!.type.seat[1] : 0) - this.y) * ease(10, dt);
        const behind = mix(mix(3.1, 1.75, this.close), (car ? car.type.L * 0.5 : 2.3) + 3.4 + Math.min(speed, 40) * 0.035, k) * (aspect < 1 ? 1.12 : 1);
        this.far += (behind - this.far) * ease(4, dt);

        const cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
        const side = (1 - k) * mix(aspect < 1 ? 0.28 : 0.55, aspect < 1 ? 0.42 : 0.66, this.close), tx = this.x - Math.cos(this.yaw) * side, tz = this.z + Math.sin(this.yaw) * side;
        const free = this.colliders.cast(tx, this.y, tz, -fx, -fy, -fz, this.far + 0.4) - 0.3, wanted = clamp(free, 0.5, this.far);
        this.distance = wanted < this.distance ? wanted : this.distance + (wanted - this.distance) * ease(5, dt);

        const { eye, forward } = this.scene;
        eye.x = tx - fx * this.distance; eye.z = tz - fz * this.distance;
        eye.y = Math.max(this.y - fy * this.distance, standHeight(eye.x, eye.z) + 0.3, -0.75);
        this.shake = Math.max(0, this.shake - dt * 1.9);
        const trouble = this.shake * this.shake * 0.022 + (car && speed > 28 ? (speed - 28) * 0.00006 : 0), t = this.scene.time;
        const yaw = this.yaw + Math.sin(t * 53) * trouble, pitch = this.pitch + Math.sin(t * 61 + 1) * trouble, c = Math.cos(pitch);
        forward.x = Math.sin(yaw) * c; forward.y = Math.sin(pitch); forward.z = Math.cos(yaw) * c;

        /* Upright the picture is narrow: it's opened in height for the streets to have room */
        const open = clamp(2 * Math.atan(Math.tan(0.33) / aspect), 0.94, 1.24) + clamp((speed - 12) / 38, 0, 1) * 0.16 * k - this.close * 0.14;
        this.fov += (open - this.fov) * ease(5, dt);
        this.scene.fov = this.fov;
        this.halfWidth = Math.atan(Math.tan(this.fov / 2) * aspect);
    }

    private stage(at: Staged, controls: Controls, aspect: number): void {
        const { scene } = this, { eye, forward } = scene, dx = at.atX - at.x, dy = at.atY - at.y, dz = at.atZ - at.z, d = Math.hypot(dx, dy, dz) || 1;
        controls.lookX = controls.lookY = 0;
        eye.x = at.x; eye.y = at.y; eye.z = at.z;
        forward.x = dx / d; forward.y = dy / d; forward.z = dz / d;
        this.yaw = Math.atan2(dx, dz); this.pitch = clamp(Math.asin(dy / d), LOWEST, HIGHEST);
        scene.fov = this.fov = at.fov * (aspect < 1 ? 1.5 : 1);
        this.halfWidth = Math.atan(Math.tan(this.fov / 2) * aspect);
    }
}
