/* What the tests count: one line for each thing that is checked */

let failed = 0;

export function check(what: string, ok: unknown, detail: unknown = ""): void {
    failed += ok ? 0 : 1;
    console.log(`${ok ? "ok" : "FAIL"} ${what}${detail === "" ? "" : `: ${detail}`}`);
}

export function verdict(): string {
    return failed ? `SELFTEST FAIL (${failed})` : "SELFTEST PASS";
}
