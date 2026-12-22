/* Small ways to write the numbers of a shader without making an array at each frame. */

/** Four numbers of a uniform buffer, from |at| on */
export function put(numbers: Float32Array, at: number, x: number, y: number, z: number, w: number): void {
    numbers[at] = x;
    numbers[at + 1] = y;
    numbers[at + 2] = z;
    numbers[at + 3] = w;
}

/** Brings |numbers| closer to |goal|: a preset is never a jump */
export function approach(numbers: Float32Array, goal: Float32Array, amount: number): void {
    for (let i = 0; i < goal.length; i++) {
        numbers[i] += (goal[i] - numbers[i]) * amount;
    }
}

/** How far to go towards a goal in |dt| seconds, whatever the number of frames in them */
export function pace(dt: number, speed: number): number {
    return 1 - Math.exp(-dt * speed);
}
