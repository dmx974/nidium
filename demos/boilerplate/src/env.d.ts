/*
 * Local ambient type augmentation for Nidium Router reactive helpers used in boilerplate.
 */

export {};

declare module "Router" {
    export interface RouteRecord {
        title?: string;
    }

    export interface RouteLocation {
        title?: string | null;
        component?: any;
        route?: RouteRecord | null;
    }

    export interface RouterOptions {
        initial?: string;
    }

    export interface RouteMatch {
        path: string;
        pattern: string;
        params: Record<string, string>;
    }

    export interface RouterInstance {
        readonly current: NidiumRef<RouteLocation>;
        readonly path: NidiumComputedRef<string>;
        readonly fullPath: NidiumComputedRef<string>;
        readonly params: NidiumComputedRef<Record<string, string>>;
        readonly query: NidiumComputedRef<Record<string, string>>;
        readonly name: NidiumComputedRef<string | undefined>;
        readonly meta: NidiumComputedRef<Record<string, any>>;
        readonly historyIndex: NidiumRef<number>;
        readonly canGoBack: NidiumComputedRef<boolean>;
        readonly canGoForward: NidiumComputedRef<boolean>;
        isActive(pathOrName: string): boolean;
    }

    export function matchRoute(pattern: string, path: string): RouteMatch | null;
    export function matchRoute(routes: RouteRecord[], path: string): RouteLocation | null;
}
