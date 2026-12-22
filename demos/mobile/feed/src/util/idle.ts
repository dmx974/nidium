/*
    Slow work waits here: one piece at a time, each in its own turn of the loop, and none while a finger
    or a page moves. What a swipe needs is never in this queue.
*/

type Work = () => void;

/* How long one piece of a long work lasts, and how often a page that moves is asked if it still does */
const SLICE = 3, RETRY = 40;

const queue: Array<{ work: Work; key?: string }> = [];
let armed = false;
let busy: () => boolean = () => false;

/* Who knows whether something moves */
export function setBusy(test: () => boolean): void {
    busy = test;
}

/* Work with a |key| replaces the one that waits under it */
export function later(work: Work, key?: string): void {
    const same = key ? queue.findIndex((w) => w.key === key) : -1;
    if (same >= 0) queue.splice(same, 1);
    queue.push({ work, key });
    arm(0);
}

/* Runs a long work written as a generator, which yields where it can stop, and gives what it returns */
export function inSlices<T>(steps: Generator<void, T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const slice = (): void => {
            const end = performance.now() + SLICE;
            try {
                do {
                    const step = steps.next();
                    if (step.done) return resolve(step.value);
                } while (performance.now() < end);
            } catch (error) {
                return reject(error);
            }
            later(slice);
        };
        later(slice);
    });
}

function arm(delay: number): void {
    if (armed) return;
    armed = true;
    setTimeout(run, delay);
}

function run(): void {
    armed = false;
    if (busy()) return arm(RETRY);

    const next = queue.shift();
    try {
        next?.work();
    } catch (error) {
        console.error("[meridian] " + (error instanceof Error ? error.stack : error));
    }
    if (queue.length) arm(1);
}
