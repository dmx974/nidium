/*
 * The map of the phone: which part of it is seen, the fingers that move it, and what is painted over it.
 */
import { clamp } from "./core/math.ts";
import { JOBS } from "./game/jobs.ts";
import { findRoute } from "./game/route.ts";
import type { Corner } from "./game/route.ts";
import { SERVICE } from "./game/services.ts";
import type { Session } from "./session.ts";
import { MAP } from "./world/map-picture.ts";

interface Name { x: number; y: number; text: string }
interface Box { left: number; top: number; width: number }
interface Touch { id: number; x: number; y: number }

const CLOSEST = 3.2, TAP = 8;
const SEA = "#1d4a5e", AMBER = "#ff9f2a", CORAL = "#ff5a46", VIOLET = "#b48cff", TEAL = "#4fd6c0";
/* Points per meter from which the names fit */
const NAMES = 0.75, NAME_HIGH = 22;

export class MapView {
    /* The middle of the view, in meters, and the points per meter */
    private x = 0;
    private z = 0;
    private scale = 0.9;
    private width = 300;
    private height = 300;
    private touches: Touch[] = [];
    private travelled = 0;
    /* What is written at the end, the ones that matter first */
    private readonly names: Name[] = [];

    constructor(private readonly session: Session, private readonly changed: () => void) {}

    get fingers(): number { return this.touches.filter((t) => t.id > 0).length; }

    resize(width: number, height: number): void {
        this.width = width; this.height = height;
        this.settle();
    }

    center(): void {
        const { game } = this.session;
        if (!game) return;
        this.x = game.player.x; this.z = game.player.z;
        this.settle();
    }

    zoomBy(factor: number, atX = this.width / 2, atY = this.height / 2): void {
        const before = this.scale, scale = clamp(before * factor, this.farthest, CLOSEST);
        /* What is under the fingers stays there */
        this.x += (atX - this.width / 2) * (1 / before - 1 / scale);
        this.z += (atY - this.height / 2) * (1 / before - 1 / scale);
        this.scale = scale;
        this.settle();
    }

    finger(phase: string, id: number, x: number, y: number): void {
        const { touches } = this, touch = touches.find((t) => t.id == id);
        if (phase == "start") {
            if (touch || touches.length > 1) return;
            if (!touches.length) this.travelled = 0;
            touches.push({ id, x, y });
        } else if (!touch) return;
        else if (phase == "move") this.follow(touch, x, y);
        else {
            touches.splice(touches.indexOf(touch), 1);
            if (phase == "end" && !touches.length && this.travelled < TAP) this.pin(touch.x, touch.y);
        }
    }

    paint(ctx: CanvasRenderingContext2D, w: number, h: number): void {
        const { scale, x, z } = this, { map, game } = this.session;
        ctx.fillStyle = SEA;
        ctx.fillRect(0, 0, w, h);
        if (!map || !game) return;
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
        ctx.drawImage(map, w / 2 + (MAP.x - x) * scale, h / 2 + (MAP.z - z) * scale, MAP.width * scale, MAP.depth * scale);
        this.names.length = 0;
        const { story, cab, missions, waypoint, player, city, finds } = game, goal = story.goal ?? cab.goal ?? missions.goal, to = goal ?? waypoint;
        if (to) this.way(ctx, findRoute(player.x, player.z, to.x, to.z), goal ? CORAL : VIOLET);
        finds.all.forEach((find, k) => { if (finds.found.has(k)) this.dot(ctx, find.x, find.z, "#8fa3b0", "", 3); });
        if (goal) this.dot(ctx, goal.x, goal.z, CORAL, goal.name);
        if (waypoint) this.dot(ctx, waypoint.x, waypoint.z, VIOLET, waypoint.name);
        if (!goal && story.marker) this.dot(ctx, story.marker.x, story.marker.z, CORAL, story.next?.title ?? "", 8);
        if (!goal) for (const other of JOBS) this.dot(ctx, other.start.x, other.start.z, AMBER, scale > NAMES ? other.title : "");
        for (const place of city.places) if (place.kind in SERVICE) this.dot(ctx, place.x, place.z, TEAL, scale > NAMES ? place.name : "", 4.5);
        this.write(ctx);
        this.arrow(ctx, player.x, player.z, player.yaw);
        ctx.restore();
    }

    /* The whole island in the view */
    private get farthest(): number { return Math.max(this.width / MAP.width, this.height / MAP.depth); }

    private follow(touch: Touch, x: number, y: number): void {
        const { touches } = this, other = touches.find((t) => t != touch), dx = x - touch.x, dy = y - touch.y;
        this.travelled += Math.hypot(dx, dy);
        if (other) {
            const before = Math.hypot(touch.x - other.x, touch.y - other.y), after = Math.hypot(x - other.x, y - other.y);
            this.travelled = TAP;
            if (before > 10) this.zoomBy(after / before, (x + other.x) / 2, (y + other.y) / 2);
        }
        const share = other ? 0.5 : 1;
        this.x -= dx * share / this.scale; this.z -= dy * share / this.scale;
        touch.x = x; touch.y = y;
        this.settle();
    }

    private pin(x: number, y: number): void {
        this.session.setWaypoint(this.x + (x - this.width / 2) / this.scale, this.z + (y - this.height / 2) / this.scale, 16 / this.scale);
        this.changed();
    }

    private settle(): void {
        this.scale = clamp(this.scale, this.farthest, CLOSEST);
        const halfX = this.width / 2 / this.scale, halfZ = this.height / 2 / this.scale;
        this.x = clamp(this.x, MAP.x + halfX, MAP.x + MAP.width - halfX);
        this.z = clamp(this.z, MAP.z + halfZ, MAP.z + MAP.depth - halfZ);
        this.changed();
    }

    private dot(ctx: CanvasRenderingContext2D, x: number, z: number, color: string, name: string, size = 6.5): void {
        const px = this.width / 2 + (x - this.x) * this.scale, py = this.height / 2 + (z - this.z) * this.scale;
        ctx.fillStyle = "#14161f"; ctx.beginPath(); ctx.arc(px, py, size + 2.5, 0, Math.PI * 2, false); ctx.fill();
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, size, 0, Math.PI * 2, false); ctx.fill();
        if (name) this.names.push({ x: px, y: py, text: name });
    }

    /* A name that has no room on either side of its dot waits for a closer look */
    private write(ctx: CanvasRenderingContext2D): void {
        const taken: Box[] = [];
        ctx.fontSize = 12; ctx.fontFamily = UI.theme.fontFamilyStrong;
        ctx.textAlign = "left"; ctx.textBaseline = "middle";
        for (const { x, y, text } of this.names) {
            const width = ctx.measureText(text).width + 14, top = y - NAME_HIGH / 2;
            const left = [x + 14, x - 14 - width].find((side) => side > 0 && side + width < this.width
                && !taken.some((box) => side < box.left + box.width + 3 && box.left < side + width + 3 && Math.abs(box.top - top) < NAME_HIGH + 2));
            if (left === undefined) continue;
            taken.push({ left, top, width });
            ctx.fillStyle = "rgba(16, 18, 28, 0.82)"; ctx.beginPath(); ctx.roundRect(left, top, width, NAME_HIGH, 7); ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.fillText(text, left + 7, y + 0.5);
        }
    }

    private way(ctx: CanvasRenderingContext2D, corners: readonly Corner[], color: string): void {
        ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.lineJoin = ctx.lineCap = "round";
        ctx.beginPath();
        corners.forEach(({ x, z }, k) => {
            const px = this.width / 2 + (x - this.x) * this.scale, py = this.height / 2 + (z - this.z) * this.scale;
            if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        });
        ctx.stroke();
    }

    private arrow(ctx: CanvasRenderingContext2D, x: number, z: number, yaw: number): void {
        ctx.save();
        ctx.translate(this.width / 2 + (x - this.x) * this.scale, this.height / 2 + (z - this.z) * this.scale);
        ctx.rotate(Math.PI - yaw);
        ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#14161f"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 10); ctx.lineTo(0, 5); ctx.lineTo(-9, 10); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.restore();
    }
}
