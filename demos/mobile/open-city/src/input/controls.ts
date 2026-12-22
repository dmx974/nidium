/*
 * What is asked of the game, whoever asks: the fingers, the keyboard, or a test. The game reads it at each step.
 */
export interface Controls {
    /* On foot: right and forward, -1 to 1, as the camera sees them */
    moveX: number;
    moveY: number;
    /* Held: faster than a run, for as long as the breath lasts */
    run: boolean;
    /* What the camera turned by since the last step, in radians; the game takes it back to 0 */
    lookX: number;
    lookY: number;
    /* Held: strikes, or fires */
    attack: boolean;
    /* At the wheel. steer: 1 is right */
    steer: number;
    throttle: number;
    brake: number;
    handBrake: boolean;
    horn: boolean;
    /* A helicopter: forward, -1 to 1 */
    pitch: number;

    /* True once per press, the game takes them back */
    enter: boolean;
    jump: boolean;
    crouch: boolean;
    aim: boolean;
    nextWeapon: boolean;
}

export function createControls(): Controls {
    return {
        moveX: 0, moveY: 0, run: false, lookX: 0, lookY: 0, attack: false, steer: 0, throttle: 0, brake: 0, handBrake: false, horn: false, pitch: 0,
        enter: false, jump: false, crouch: false, aim: false, nextWeapon: false
    };
}

export function releaseControls(c: Controls): void {
    c.moveX = c.moveY = c.lookX = c.lookY = c.steer = c.throttle = c.brake = c.pitch = 0;
    c.run = c.attack = c.handBrake = c.horn = false;
    releasePresses(c);
}

/* What was pressed was taken into account */
export function releasePresses(c: Controls): void {
    c.enter = c.jump = c.crouch = c.aim = c.nextWeapon = false;
}
