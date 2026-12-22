/* The modules of nidium the application imports by their name */

declare module "OS" {
    const OS: {
        readonly platform: "windows" | "mac" | "linux" | "ios";
        /* The IPv4 addresses of this machine on its networks */
        addresses(): string[];
    };
    export default OS;
}

declare module "BackButton" {
    /* A round button that goes back to the application that ran this one, when there is one */
    export function show(): { visible: boolean } | null;
}
