/*
 * What the renderer is told of the world at each frame. The game fills it in place: nothing here is made again.
 */
import { BEACONS, BLIPS, CAR_FLOATS, MARKS, MAX_CARS, MAX_PEOPLE, PARTICLES, PERSON_FLOATS, SPOTS } from "./limits.ts";

export interface Point3 { x: number; y: number; z: number }

/* The time of the day and the weather, as the light sees them */
export interface SkyState {
    /* Unit vectors: to the sun, and to what lights the scene (the sun, or the moon at night) */
    readonly sun: Point3;
    readonly key: Point3;
    keyIsSun: boolean;
    night: number;
    wet: number;
    rain: number;
    clouds: number;
    storm: number;
    lamps: number;
    flash: number;
    /* Per meter */
    haze: number;
    windX: number;
    windZ: number;
    /* What was changed at once (the menu): nothing is blended with what was before */
    jump: boolean;
}

/* What the camera is set to, for the scenes of the story, the camera of the phone and what happens to the player */
export interface Lens {
    /* Meters from the eye to what is sharp, and how much the rest isn't: 0 everything is sharp, 1 a portrait */
    focus: number;
    aperture: number;
    /* The look of a picture: 0 none, then the ones of src/game/photo.ts (LOOKS), and how much of it */
    look: number;
    lookAmount: number;
    /* 0 to 1: the edges darken and redden, the color goes */
    hurt: number;
}

export interface Minimap {
    /* In points of the window; a width of 0 hides it */
    x: number; y: number; width: number;
    metersPerPoint: number;
    turn: number;
    searchRadius: number;
    /* x, z, kind, radius; color */
    readonly blips: Float32Array<ArrayBuffer>;
    blipCount: number;
}

/* A ring of records: the oldest one is replaced */
export interface Ring {
    readonly data: Float32Array<ArrayBuffer>;
    /* What was written since the last frame, for the renderer to send it */
    from: number;
    count: number;
}

export interface Scene {
    time: number;
    dt: number;
    /* The camera was moved at once: the frames before are forgotten */
    cut: boolean;
    readonly eye: Point3;
    readonly forward: Point3;
    fov: number;
    readonly player: Point3 & { yaw: number };
    readonly sky: SkyState;
    /* The cars that move, then the ones that are parked (sent when parkedChanged) */
    readonly cars: Float32Array<ArrayBuffer>;
    movingCars: number;
    carCount: number;
    parkedChanged: boolean;
    readonly people: Float32Array<ArrayBuffer>;
    peopleCount: number;
    /* The headlights and the strobes: position + range, direction + cosine of the cone (-1: a point), color */
    readonly spots: Float32Array<ArrayBuffer>;
    spotCount: number;
    readonly beacons: Float32Array<ArrayBuffer>;
    beaconCount: number;
    readonly particles: Ring;
    readonly marks: Ring;
    readonly minimap: Minimap;
    readonly lens: Lens;
    exposure: number;
    blur: number;
    saturation: number;
    /* 0: black */
    fade: number;
}

export const PARTICLE_FLOATS = 16;
export const MARK_FLOATS = 8;

export function createScene(): Scene {
    const point = (): Point3 => ({ x: 0, y: 0, z: 0 });
    return {
        time: 0, dt: 0, cut: true, eye: point(), forward: { x: 0, y: 0, z: 1 }, fov: 1, player: { x: 0, y: 0, z: 0, yaw: 0 },
        sky: {
            sun: point(), key: point(), keyIsSun: true, night: 0, wet: 0, rain: 0, clouds: 0.4, storm: 0, lamps: 0, flash: 0, haze: 0.0002,
            windX: 0.5, windZ: 0.2, jump: true
        },
        cars: new Float32Array(MAX_CARS * CAR_FLOATS), movingCars: 0, carCount: 0, parkedChanged: true,
        people: new Float32Array(MAX_PEOPLE * PERSON_FLOATS), peopleCount: 0,
        spots: new Float32Array(SPOTS * 12), spotCount: 0, beacons: new Float32Array(BEACONS * 8), beaconCount: 0,
        particles: { data: new Float32Array(PARTICLES * PARTICLE_FLOATS), from: 0, count: 0 },
        marks: { data: new Float32Array(MARKS * MARK_FLOATS), from: 0, count: 0 },
        minimap: { x: 0, y: 0, width: 0, metersPerPoint: 1.6, turn: 0, searchRadius: 0, blips: new Float32Array(BLIPS * 8), blipCount: 0 },
        lens: { focus: 10, aperture: 0, look: 0, lookAmount: 1, hurt: 0 },
        exposure: 1, blur: 0.5, saturation: 1, fade: 1
    };
}
