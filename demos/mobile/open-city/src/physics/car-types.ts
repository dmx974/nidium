/*
 * The cars of the island. The body of each one is lofted from these numbers (src/gpu/meshes/cars.ts), its shader reads
 * them, and so does the physics. Meters, from the middle of the car on the ground; z goes to the front.
 */

export enum CarKind { Civil, Patrol, Cab, Van, Medic }

/* What it's made as, and what moves it */
export enum Shape { Car, Bike, Boat, Heli }

export interface CarType {
    readonly name: string;
    /* Length, width, height, height of the belt line */
    readonly L: number; readonly W: number; readonly H: number; readonly belt: number;
    /* Front axle, rear axle, radius of a wheel, clearance */
    readonly zf: number; readonly zr: number; readonly R: number; readonly clear: number;
    /* Along z: the foot of the windshield, its top, the top of the rear window, its foot */
    readonly zs: readonly [number, number, number, number];
    /* The seams of the doors; under -5: none */
    readonly zB: number; readonly zC: number;
    readonly nose: number; readonly deck: number;
    readonly kind: CarKind;
    /* A car without it */
    readonly shape?: Shape;
    /* Without a roof */
    readonly open?: boolean;
    /* With a flat bed behind the cabin, from the third of zs */
    readonly bed?: boolean;
    /* The top of the cushions: x to the left, y, z. The driver's is the first one */
    readonly seats: readonly (readonly [number, number, number])[];
    readonly seat: readonly [number, number, number];
    /* The middle of the steering wheel, how much it leans back from upright (radians), its radius */
    readonly wheelAt: readonly [number, number, number, number, number];
    /* Where one stands to open the door of the driver: x, z */
    readonly doorAt: readonly [number, number];
    /* kg, times the reference, times the reference, m/s */
    readonly mass: number; readonly power: number; readonly grip: number; readonly top: number;
}

type Numbers = Omit<CarType, "seats" | "seat" | "wheelAt" | "doorAt">;

/* Half a body, and how far out of the hinge one stands */
const BODY = 0.24, OUT = 0.60;

/* Along z, the hinge of the front door: the one of shaders/vehicles/body.ts, 0.09 from its arch.y (0.04). Across, it's 0.05 inside of the car */
export const hingeOf = ({ zs, zf, R }: Pick<Numbers, "zs" | "zf" | "R">): number => Math.min(zs[0] - 0.14, zf - R - 0.13) - 0.02;

/* Along z, where the front door opens without touching who opens it */
function besideDoor(numbers: Numbers): number {
    const hinge = hingeOf(numbers), { zB } = numbers;
    return hinge - Math.sqrt((hinge - zB + BODY) ** 2 - OUT ** 2);
}

/* A car with one row of seats or two: the driver sits 0.42 m behind the wheel, 0.30 m under it */
function car(seat: readonly [number, number, number], rows: number, numbers: Numbers): CarType {
    const [x, y, z] = seat, seats: [number, number, number][] = [[x, y, z], [-x, y, z]];
    if (rows > 1) seats.push([x, y + 0.02, z - 0.80], [-x, y + 0.02, z - 0.80]);
    return { ...numbers, seats, seat, wheelAt: [x, y + 0.30, z + 0.42, 0.44, 0.178], doorAt: [numbers.W / 2 - 0.05 + OUT, besideDoor(numbers)] };
}

export const CAR_TYPES: readonly CarType[] = [
    car([0.38, 0.235, -0.32], 1, { name: "Mistral", L: 4.45, W: 1.94, H: 1.22, belt: 0.80, zf: 1.32, zr: -1.33, R: 0.345, clear: 0.15, zs: [0.72, -0.10, -0.75, -1.72], zB: -0.62, zC: -9, nose: 0.60, deck: 0.84, kind: CarKind.Civil, mass: 1300, power: 1.32, grip: 1.12, top: 62 }),
    car([0.38, 0.45, 0.00], 2, { name: "Corsa Nova", L: 4.72, W: 1.86, H: 1.44, belt: 0.92, zf: 1.42, zr: -1.40, R: 0.335, clear: 0.18, zs: [0.92, 0.18, -0.92, -1.62], zB: 0.02, zC: -0.95, nose: 0.72, deck: 0.98, kind: CarKind.Civil, mass: 1450, power: 1.0, grip: 1.0, top: 50 }),
    car([0.42, 0.74, 0.05], 2, { name: "Sierra Alta", L: 4.80, W: 1.98, H: 1.76, belt: 1.12, zf: 1.46, zr: -1.42, R: 0.385, clear: 0.24, zs: [0.98, 0.36, -1.90, -2.22], zB: 0.06, zC: -0.98, nose: 0.92, deck: 1.08, kind: CarKind.Civil, mass: 2000, power: 0.95, grip: 0.95, top: 46 }),
    car([0.46, 0.88, 0.95], 1, { name: "Porter", L: 5.15, W: 2.04, H: 2.18, belt: 1.18, zf: 1.70, zr: -1.52, R: 0.355, clear: 0.22, zs: [2.02, 1.18, -2.44, -2.52], zB: 0.62, zC: -9, nose: 1.02, deck: 1.10, kind: CarKind.Van, mass: 2300, power: 0.72, grip: 0.85, top: 38 }),
    car([0.36, 0.50, -0.02], 2, { name: "Brisa", L: 3.92, W: 1.76, H: 1.50, belt: 0.92, zf: 1.24, zr: -1.22, R: 0.315, clear: 0.17, zs: [0.90, 0.22, -1.40, -1.82], zB: -0.18, zC: -9, nose: 0.74, deck: 0.94, kind: CarKind.Civil, mass: 1100, power: 0.88, grip: 1.0, top: 44 }),
    car([0.39, 0.47, 0.00], 2, { name: "Patrol", L: 4.86, W: 1.90, H: 1.46, belt: 0.93, zf: 1.46, zr: -1.44, R: 0.345, clear: 0.18, zs: [0.94, 0.20, -0.96, -1.66], zB: 0.02, zC: -0.97, nose: 0.74, deck: 0.98, kind: CarKind.Patrol, mass: 1650, power: 1.16, grip: 1.08, top: 56 }),
    car([0.39, 0.50, 0.02], 2, { name: "Cab", L: 4.78, W: 1.88, H: 1.50, belt: 0.94, zf: 1.44, zr: -1.42, R: 0.335, clear: 0.18, zs: [0.94, 0.22, -0.98, -1.64], zB: 0.02, zC: -0.97, nose: 0.74, deck: 0.98, kind: CarKind.Cab, mass: 1500, power: 0.95, grip: 1.0, top: 48 }),
    car([0.40, 0.165, -0.14], 1, { name: "Saeta", L: 4.52, W: 2.00, H: 1.14, belt: 0.76, zf: 1.36, zr: -1.30, R: 0.352, clear: 0.11, zs: [1.02, 0.06, -0.55, -1.86], zB: -0.50, zC: -9, nose: 0.56, deck: 0.86, kind: CarKind.Civil, mass: 1380, power: 1.62, grip: 1.26, top: 76 }),
    car([0.38, 0.36, -0.26], 1, { name: "Vela", L: 4.40, W: 1.84, H: 1.26, belt: 0.86, zf: 1.34, zr: -1.30, R: 0.325, clear: 0.16, zs: [0.62, 0.02, -0.80, -1.10], zB: -0.55, zC: -9, nose: 0.74, deck: 0.90, kind: CarKind.Civil, open: true, mass: 1200, power: 1.05, grip: 1.0, top: 52 }),
    car([0.44, 0.82, 0.02], 1, { name: "Rancho", L: 5.45, W: 2.04, H: 1.88, belt: 1.16, zf: 1.78, zr: -1.66, R: 0.40, clear: 0.28, zs: [1.12, 0.52, -0.95, -1.12], zB: -0.05, zC: -9, nose: 1.00, deck: 1.12, kind: CarKind.Civil, bed: true, mass: 2250, power: 1.02, grip: 0.92, top: 46 }),
    car([0.48, 0.92, 1.15], 1, { name: "Responder", L: 5.60, W: 2.14, H: 2.52, belt: 1.24, zf: 1.92, zr: -1.72, R: 0.375, clear: 0.24, zs: [2.18, 1.42, -2.68, -2.74], zB: 0.80, zC: -9, nose: 1.06, deck: 1.14, kind: CarKind.Medic, mass: 2900, power: 0.86, grip: 0.88, top: 42 }),
    { name: "Zefir", L: 2.08, W: 0.74, H: 1.12, belt: 0.80, zf: 0.72, zr: -0.70, R: 0.315, clear: 0.14, zs: [0.42, 0.30, -0.40, -0.70], zB: -9, zC: -9, nose: 0.90, deck: 0.82, kind: CarKind.Civil, shape: Shape.Bike, seat: [0, 0.80, -0.22], seats: [[0, 0.80, -0.22], [0, 0.86, -0.52]], wheelAt: [0, 1.04, 0.30, 0.3, 0.34], doorAt: [0.75, -0.2], mass: 210, power: 1.75, grip: 1.16, top: 66 },
    { name: "Marea 24", L: 7.30, W: 2.50, H: 1.90, belt: 0.95, zf: 2.20, zr: -2.60, R: 0.30, clear: -0.45, zs: [0.70, 0.35, -1.10, -1.40], zB: -9, zC: -9, nose: 1.10, deck: 0.80, kind: CarKind.Civil, shape: Shape.Boat, seat: [0.42, 0.72, -0.35], seats: [[0.42, 0.72, -0.35], [-0.42, 0.72, -0.35], [0.5, 0.62, -2.7], [-0.5, 0.62, -2.7]], wheelAt: [0.42, 1.02, 0.07, 0.6, 0.18], doorAt: [1.6, -0.35], mass: 1900, power: 1.0, grip: 0.4, top: 27 },
    { name: "Colibri", L: 9.40, W: 2.10, H: 2.80, belt: 1.30, zf: 1.20, zr: -1.10, R: 0.20, clear: 0.45, zs: [1.90, 0.70, -0.90, -1.30], zB: 0.10, zC: -9, nose: 1.00, deck: 1.60, kind: CarKind.Patrol, shape: Shape.Heli, seat: [0.42, 0.95, 0.60], seats: [[0.42, 0.95, 0.60], [-0.42, 0.95, 0.60], [0.45, 0.95, -0.45], [-0.45, 0.95, -0.45]], wheelAt: [0.42, 1.25, 1.0, 0.2, 0.05], doorAt: [1.6, 0.7], mass: 1400, power: 1.0, grip: 1.0, top: 58 },
    car([0.40, 0.50, 0.02], 2, { name: "Comodoro", L: 5.35, W: 1.96, H: 1.42, belt: 0.93, zf: 1.62, zr: -1.42, R: 0.34, clear: 0.19, zs: [0.98, 0.36, -0.86, -1.30], zB: 0.06, zC: -0.88, nose: 0.82, deck: 0.92, kind: CarKind.Civil, mass: 1800, power: 0.86, grip: 0.86, top: 44 }),
    car([0.39, 0.40, -0.16], 1, { name: "Cazador", L: 4.86, W: 1.94, H: 1.32, belt: 0.90, zf: 1.52, zr: -1.34, R: 0.35, clear: 0.16, zs: [0.66, 0.02, -0.72, -1.66], zB: -0.56, zC: -9, nose: 0.78, deck: 0.94, kind: CarKind.Civil, mass: 1640, power: 1.38, grip: 1.0, top: 60 })
];

export const PATROL = 5;
export const CAB = 6;
export const MEDIC = 10;
export const BIKE = 11;
export const BOAT = 12;
export const HELI = 13;
export const OLD_SALOON = 14, MUSCLE = 15;
/* What the traffic is made of, the common ones more often */
export const CIVIL_MIX: readonly number[] = [1, 1, 1, 1, 2, 2, 2, 4, 4, 4, 4, 3, 0, 7, 8, 9, 9, 14, 14, 15, CAB, CAB];
