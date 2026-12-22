/*
 * What the renderer is told of a vehicle: the numbers of one record of Scene.cars. The first 20 are the ones of the
 * first version of the shaders; the parked ones have the same record, sent once.
 */
export enum V {
    X, Y, Z, Yaw,
    /* Positive pitch: the nose goes down; positive roll: it leans to its left. A bike leans by its roll. Spin: the wheels, in radians */
    Pitch, Roll, Steer, Spin,
    X0, Y0, Z0, Yaw0,
    /* The paint, linear; the index in CAR_TYPES (negative: nothing is there) */
    Red, Green, Blue, Type,
    /* 0 to 1 */
    Lamps, Brake, Strobe, Dirt,
    /* 0 closed to 1 open; the left is the side of the driver */
    DoorFrontLeft, DoorFrontRight, DoorRearLeft, DoorRearRight,
    /* How crushed each side is, 0 to 1: the lamps break and the glass cracks with it */
    DamageFront, DamageRear, DamageLeft, DamageRight,
    /* -1 left, 1 right, 2 both; the shader makes it blink */
    Indicator,
    /* The angle of the propeller or of the rotor, in radians */
    Rotor,
    /* What the paint is made of: 0 plain, 1 metallic, 2 mat, 3 pearl */
    Finish,
    /* 0 to 1: it burns, is black */
    Burnt
}

export const CAR_FLOATS = 32;
