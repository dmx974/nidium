/* What a level is made of. Plain data : the physics steps it, the renderer draws it. */

export type MaterialName = "stone" | "ice" | "neon" | "metal" | "spring" | "crumble";
export type Vec3 = [number, number, number];

export interface Mover { dx: number; dy: number; dz: number; period: number; phase: number }
export interface SpringKick { up: number; fwd: number }

export interface SolidOptions {
    bevel?: number;
    mat?: MaterialName;
    yaw?: number;
    pitch?: number;
    roll?: number;
    move?: Mover;
    turn?: number;
    breaks?: boolean;
    spring?: SpringKick;
    hidden?: boolean;
    tint?: "trim";
    th?: number;
}

/* A box with rounded edges */
export interface Solid {
    x: number; y: number; z: number;
    hx: number; hy: number; hz: number;
    bevel: number;
    mat: MaterialName;
    yaw: number; pitch: number; roll: number;
    /* Where it starts, and how fast it goes now */
    bx: number; by: number; bz: number;
    vx: number; vy: number; vz: number; spin: number;
    move: Mover | null;
    turn: number;
    breaks: boolean; broken: number; fall: number;
    spring: SpringKick | null;
    active: boolean; dynamic: boolean; hidden: boolean;
    tint: "trim" | null;
    /* Orientation as a quaternion and as a matrix (columns : the local axes) */
    q: Float32Array; m: Float64Array;
    bound: number;
    /* Where a mover is between its two ends, 0 to 1 */
    s: number; ds: number;
    /* Time a spring was last used */
    hit: number;
    /* How it's drawn, given by the renderer's side */
    look: SolidLook | null;
}

export interface SolidLook {
    material: number;
    color: Vec3;
    theme: number;
    /* Its place among the instances */
    slot: number;
}

export interface Crystal { x: number; y: number; z: number; got: boolean }
export interface Checkpoint { x: number; y: number; z: number; lit: boolean; route: number }
export interface Wind {
    x: number; y: number; z: number; hx: number; hy: number; hz: number;
    fx: number; fy: number; fz: number; gust: number; phase: number;
}
export interface Magnet { x: number; y: number; z: number; power: number; radius: number; pulse: number; phase: number }
export interface Portal { x: number; y: number; z: number; tx: number; ty: number; tz: number; outYaw: number }

/* A point of the way the bot of the self test follows */
export interface RoutePoint {
    x: number;
    s: number;
    jump?: boolean;
    r?: number;
    speed?: number;
    portal?: boolean;
    wait?: { solid: Solid; at: number };
    hold?: { solid: Solid; at: number };
    across?: Solid;
    glow?: Magnet;
}

export interface World {
    t: number;
    theme: number;
    solids: Solid[];
    dynamic: Solid[];
    winds: Wind[];
    magnets: Magnet[];
    portals: Portal[];
    crystals: Crystal[];
    checkpoints: Checkpoint[];
    goal: { x: number; y: number; z: number } | null;
    start: Vec3;
    route: RoutePoint[];
    /* Under this height the marble is lost */
    killY: number;
    endless: EndlessWay | null;
}

/* A way that grows ahead and is dropped behind */
export interface EndlessWay {
    extend(to: number): boolean;
    trim(behind: number): boolean;
}

export interface Marble {
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    wx: number; wy: number; wz: number;
    q: Float32Array;
    grounded: boolean; air: number; coyote: number; buffer: number;
    ground: Solid | null;
    portalCool: number;
    /* The hardest hit not yet shown, and its normal */
    impact: number; inx: number; iny: number; inz: number;
    speed: number;
}

export type PhysicsEvent = "jump" | "impact" | "crack" | "spring" | "portal";
export type PhysicsListener = (type: PhysicsEvent, value: number, solid?: Solid | Portal) => void;
