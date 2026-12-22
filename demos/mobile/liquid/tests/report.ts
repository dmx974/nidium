/* What the tests say, and how they wait. */
let failed = 0;

export function check(what: string, ok: boolean, more: string | number = ""): void {
    failed += ok ? 0 : 1;
    console.log(`${ok ? "ok" : "FAIL"} ${what}${more === "" ? "" : ` (${more})`}`);
}

export function verdict(): void {
    console.log(failed ? `SELFTEST FAIL (${failed})` : "SELFTEST PASS");
}

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(() => done(), ms));

/** True once |ready| is, false when it's still not after |seconds| */
export async function until(ready: () => boolean, seconds = 15): Promise<boolean> {
    const end = performance.now() + seconds * 1000;
    while (!ready()) {
        if (performance.now() > end) {
            return false;
        }
        await wait(20);
    }
    return true;
}
