/* The last step, read again and again while a button is held */
export function createStutter(size: number) {
    const ringL = new Float32Array(size), ringR = new Float32Array(size);
    let pos = 0, on = false, len = 0, at = 0, fill = 0;

    return {
        set(active: boolean, stepLen: number): void {
            if (active) {
                len = Math.max(256, Math.round(stepLen));
                at = (pos - len + size) % size;
                fill = len;
            }
            on = active;
        },
        process(dl: Float32Array, dr: Float32Array, n: number): void {
            for (let i = 0; i < n; i++) {
                if (on && fill >= len) {
                    const read = (at + fill % len) % size;
                    dl[i] = ringL[read]; dr[i] = ringR[read];
                    fill++;
                } else {
                    ringL[pos] = dl[i]; ringR[pos] = dr[i];
                    pos = (pos + 1) % size;
                    if (on) fill++;
                }
            }
        }
    };
}
