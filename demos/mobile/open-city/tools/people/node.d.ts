/* The little the tools take of Node: they aren't a part of the application */
declare module "node:fs" {
    export function readFileSync(path: string): Uint8Array<ArrayBuffer>;
    export function readFileSync(path: string, encoding: "utf8" | "latin1"): string;
    export function writeFileSync(path: string, data: string | Uint8Array): void;
    export function existsSync(path: string): boolean;
    export function readdirSync(path: string): string[];
}
declare const process: { argv: string[] };
declare module "node:zlib" {
    export function inflateSync(data: Uint8Array): Uint8Array<ArrayBuffer>;
    export function gunzipSync(data: Uint8Array): Uint8Array<ArrayBuffer>;
}
