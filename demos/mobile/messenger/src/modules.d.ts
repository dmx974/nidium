/* The modules of nidium the application imports by their name */

declare module "OS" {
    const OS: { readonly platform: "windows" | "mac" | "linux" | "ios" };
    export default OS;
}

declare module "BackButton" {
    /* A round button that goes back to the application that ran this one, when there is one */
    export function show(): void;
}
