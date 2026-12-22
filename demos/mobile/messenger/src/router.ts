/* The screens. Each one is over the one before: going back takes it away */

import { createRouter, type RouterInstance } from "Router";

export type PageName = "chats" | "new" | "settings" | "devices" | "chat" | "info";

const ROUTES: { path: string; name: PageName }[] = [
    { path: "/", name: "chats" },
    { path: "/new", name: "new" },
    { path: "/settings", name: "settings" },
    { path: "/settings/devices", name: "devices" },
    { path: "/chat/:id", name: "chat" },
    { path: "/chat/:id/info", name: "info" }
];

let router: RouterInstance | null = null;

export function useAppRouter(): RouterInstance {
    return router ||= createRouter({ initial: "/", routes: ROUTES });
}

export const chatPath = (id: string): string => "/chat/" + encodeURIComponent(id);
export const infoPath = (id: string): string => chatPath(id) + "/info";
