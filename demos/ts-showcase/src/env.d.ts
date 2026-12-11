declare module "Router" {
    export interface RouteMeta {
        title?: string;
        description?: string;
        section?: string;
        requiresAuth?: boolean;
        [key: string]: unknown;
    }

    export interface RouteDefinition {
        path: string;
        name?: string;
        title?: string;
        meta?: RouteMeta;
        component?: unknown;
        beforeEnter?: (to: RouteState, from: RouteState | null) => boolean | string | void;
    }

    export interface RouteState {
        path: string;
        fullPath: string;
        name: string | null;
        title?: string | null;
        params: Record<string, string>;
        query: Record<string, string>;
        hash: string;
        meta: RouteMeta;
        matched?: RouteDefinition | null;
    }

    export type RouteGuard = (
        to: RouteState,
        from: RouteState | null
    ) => boolean | string | void;

    export interface RouterOptions {
        routes: RouteDefinition[];
        initial?: string;
        initialPath?: string;
    }

    export interface RouteMatch {
        route: RouteDefinition;
        params: Record<string, string>;
    }

    export interface Router {
        readonly routes: RouteDefinition[];
        readonly current: { readonly value: RouteState };
        readonly currentRoute: { readonly value: RouteState };
        readonly path: { readonly value: string };
        readonly fullPath: { readonly value: string };
        readonly params: { readonly value: Record<string, string> };
        readonly query: { readonly value: Record<string, string> };
        readonly name: { readonly value: string };
        readonly meta: { readonly value: RouteMeta };
        readonly history: RouteState[];
        readonly historyIndex: { readonly value: number };
        readonly canGoBack: { readonly value: boolean };
        readonly canGoForward: { readonly value: boolean };
        push(target: string): boolean;
        replace(target: string): boolean;
        back(): boolean;
        forward(): boolean;
        go(delta: number): boolean;
        isActive(target: string, exact?: boolean): boolean;
        beforeEach(fn: RouteGuard): () => void;
        afterEach(fn: (to: RouteState, from: RouteState | null) => void): () => void;
        onChange(fn: (to: RouteState, from: RouteState | null) => void): () => void;
    }

    export function createRouter(options: RouterOptions): Router;
    export function useRouter(): Router;
    export function matchRoute(
        routesOrPattern: RouteDefinition[] | string,
        path: string
    ): RouteMatch | Record<string, string> | null;
}

declare module "Sound" {
    export interface SoundMeter {
        peak: number;
        rms: number;
        bands: number[];
        voices: number;
        loops: number;
        blockMs: number;
        blockMaxMs: number;
    }

    export interface SoundModule {
        available: boolean;
        ready: boolean;
        muted: boolean;
        sampleRate: number;
        bufferSize: number;
        latency: number;
        meter: SoundMeter | null;
        start?(opts?: Record<string, unknown>): void;
        patch(name: string, def: Record<string, unknown>): void;
        note(patch: string, midi: number, opts?: Record<string, unknown>): void;
        hit(name: string, opts?: Record<string, unknown>): void;
        ui(name: string, opts?: Record<string, unknown>): void;
        fx(name: string, opts?: Record<string, unknown>): void;
        volume(v: number): void;
        mute(on?: boolean): void;
        stopAll(fade?: number): void;
        onmeter(fn: (meter: SoundMeter) => void): () => void;
    }

    const sound: SoundModule;
    export default sound;
}
