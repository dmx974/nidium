/* The command line of the server */

export interface ServerOptions {
    port: number;
    host: string;
    /* Where the history and the files are */
    data: string;
    bots: boolean;
    quiet: boolean;
}

export const DEFAULT_PORT = 9311;

export function readOptions(argv: string[], home: string): ServerOptions {
    const value = (name: string, otherwise: string): string => {
        const found = argv.find((arg) => arg.startsWith(`--${name}=`));
        return found ? found.slice(name.length + 3) : otherwise;
    };
    return {
        port: Number(value("port", String(DEFAULT_PORT))),
        host: value("host", argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1"),
        data: value("data", home + "/data").replace(/\/+$/, ""),
        bots: !argv.includes("--no-bots"),
        quiet: argv.includes("--quiet")
    };
}
