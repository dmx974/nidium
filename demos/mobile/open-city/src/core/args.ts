/*
 * The command line: --name or --name=value.
 */

export function hasFlag(name: string): boolean {
    return process.argv.includes("--" + name) || argument(name, "") != "";
}

export function argument(name: string, fallback: string): string {
    const found = process.argv.find((a: string) => a.startsWith(`--${name}=`));
    return found ? found.slice(name.length + 3) : fallback;
}

export function numberArgument(name: string, fallback: number): number {
    const v = parseFloat(argument(name, ""));
    return isNaN(v) ? fallback : v;
}
