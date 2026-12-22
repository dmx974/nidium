/* What the command line says: --selftest, --offline, --reset */

export function flag(name: string): boolean {
    return process.argv.includes("--" + name);
}
