/*
 * What the checks print: a line each, and at the end whether all of them passed.
 */
export type Report = (name: string, ok: boolean, detail?: string) => void;

let failed = 0;

export const report: Report = (name, ok, detail = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  [" + detail + "]" : ""}`);
};

/* What can't be checked where it runs isn't a failure, and is told */
export const skipped = (name: string, why: string): void => console.log(`skip ${name}  [${why}]`);

export const verdict = (): string => (failed ? "SELFTEST FAIL" : "SELFTEST PASS");

export const failures = (): number => failed;

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function until(what: () => boolean, limit = 8000): Promise<boolean> {
    for (let t = 0; t < limit && !what(); t += 40) await wait(40);
    return what();
}
