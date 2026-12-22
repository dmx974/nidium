/* What the command line asks: --world=ink --preset=1 --level=0 (fixes the quality) --selftest */
import type { Level } from "../worlds/world.ts";

const { platform } = require("OS");

function value(name: string): string | null {
    const found = process.argv.find((argument) => argument.startsWith(`--${name}=`));
    return found ? found.slice(name.length + 3) : null;
}

const level = value("level");

export const options = {
    world: value("world"),
    preset: Number(value("preset") ?? 0),
    level: level === null ? null : Math.max(0, Math.min(3, Number(level))) as Level,
    selftest: process.argv.includes("--selftest"),
    phone: platform == "ios"
} as const;
