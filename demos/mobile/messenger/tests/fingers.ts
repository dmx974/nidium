/* What the tests do as a person does: fingers on the window, keys, and waiting until something is seen */

export interface Spot { x: number; y: number }

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function until(condition: () => unknown, ms = 6000): Promise<boolean> {
    const end = performance.now() + ms;
    while (!condition() && performance.now() < end) {
        await wait(30);
    }
    return !!condition();
}

/* The first canvas with this tag that is on the screen */
export function find(tag: string, matches: (el: NidiumElement) => boolean = () => true): NidiumElement | undefined {
    return document.getElementsByTagName(tag).find((el) => {
        const { x, y } = middleOf(el);
        return x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight && matches(el);
    });
}

export const icon = (name: string): NidiumElement => find("tap-icon", (el) => (el as { icon?: string }).icon == name)!;

export function middleOf(el: NidiumElement): Spot {
    const { aleft, atop, width, height } = el.getDimensions();
    return { x: aleft + width / 2, y: atop + height / 2 };
}

export async function tap({ x, y }: Spot, times = 1): Promise<void> {
    for (let i = 0; i < times; i++) {
        window.touch("start", 1, x, y);
        await wait(40);
        window.touch("end", 1, x, y);
        await wait(60);
    }
    await wait(120);
}

export async function hold({ x, y }: Spot, ms: number): Promise<void> {
    window.touch("start", 1, x, y);
    await wait(ms);
    window.touch("end", 1, x, y);
    await wait(120);
}

/* From one place to another in |ms|. The finger stays down when |up| is false */
export async function swipe(from: Spot, to: Spot, ms = 160, up = true): Promise<void> {
    const steps = Math.max(4, Math.round(ms / 16));
    window.touch("start", 1, from.x, from.y);
    for (let i = 1; i <= steps; i++) {
        await wait(16);
        window.touch("move", 1, from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
    }
    if (up) {
        window.touch("end", 1, to.x, to.y);
        await wait(120);
    }
}

/* Two fingers that go apart around a place, by |distance| each */
export async function pinch({ x, y }: Spot, distance: number): Promise<void> {
    window.touch("start", 1, x - 20, y);
    window.touch("start", 2, x + 20, y);
    for (let i = 1; i <= 12; i++) {
        await wait(16);
        window.touch("move", 1, x - 20 - distance * i / 12, y);
        window.touch("move", 2, x + 20 + distance * i / 12, y);
    }
    window.touch("end", 2, x + 20 + distance, y);
    window.touch("end", 1, x - 20 - distance, y);
    await wait(200);
}

/* As the keyboard of the system gives it */
export const type = (text: string): void => window.simulateText(text);
