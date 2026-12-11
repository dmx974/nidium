/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Reference typed Pinia-style reactive store for the Nidium boilerplate app.
 */

interface StoreModuleLike {
    defineStore: (id: string, options: Record<string, any>) => () => any;
    reset?: () => void;
}

function loadStoreModule(): StoreModuleLike {
    try {
        return require("Store") as StoreModuleLike;
    } catch (_e) {
        /* Headless nidium-server fallback when embed://lib is not mounted */
        const R = require("../../../src/Embed/lib/Reactive.js") as any;
        const cache = new Map<string, any>();
        return {
            defineStore(id: string, options: Record<string, any>) {
                return function useStore() {
                    if (cache.has(id)) return cache.get(id);
                    const state = R.reactive(options.state ? options.state() : {});
                    const store: Record<string, any> = { $id: id, $state: state };
                    for (const k of Object.keys(state)) {
                        Object.defineProperty(store, k, {
                            enumerable: true,
                            get: () => state[k],
                            set: (v) => { state[k] = v; }
                        });
                    }
                    const getters = options.getters || {};
                    for (const k of Object.keys(getters)) {
                        const c = R.computed(() => getters[k].call(store, state, store));
                        Object.defineProperty(store, k, { enumerable: true, get: () => c.value });
                    }
                    const actions = options.actions || {};
                    for (const k of Object.keys(actions)) {
                        store[k] = (...args: any[]) => actions[k].apply(store, args);
                    }
                    store.$dispose = () => { cache.delete(id); };
                    cache.set(id, store);
                    return store;
                };
            },
            reset() {
                cache.clear();
            }
        };
    }
}

const StoreMod = loadStoreModule();

export enum ThemeMode {
    Dark = "dark",
    Slate = "slate",
    Contrast = "contrast"
}

export interface ActivityEntry {
    id: number;
    message: string;
    time: string;
}

export interface ThemePalette {
    label: string;
    surfaceClass: string;
    cardClass: string;
    accentHex: string;
}

export interface AppState {
    appName: string;
    count: number;
    step: number;
    theme: ThemeMode;
    compactMode: boolean;
    notificationsEnabled: boolean;
    nextActivityId: number;
    activity: ActivityEntry[];
}

export interface AppStore extends AppState {
    readonly $id: string;
    readonly doubleCount: number;
    readonly formattedCount: string;
    readonly themePalette: ThemePalette;
    readonly activityCount: number;
    logActivity(message: string): void;
    increment(): number;
    decrement(): number;
    resetCounter(): void;
    setStep(nextStep: number): void;
    setTheme(mode: ThemeMode): void;
    setAppName(nextName: string): void;
    toggleCompact(): boolean;
    toggleNotifications(): boolean;
    $dispose?(): void;
}

export const THEME_PALETTES: Record<ThemeMode, ThemePalette> = {
    [ThemeMode.Dark]: {
        label: "Zinc Dark",
        surfaceClass: "bg-zinc-950",
        cardClass: "bg-zinc-900",
        accentHex: "#e4e4e7"
    },
    [ThemeMode.Slate]: {
        label: "Slate Night",
        surfaceClass: "bg-slate-950",
        cardClass: "bg-slate-900",
        accentHex: "#cbd5e1"
    },
    [ThemeMode.Contrast]: {
        label: "Obsidian Contrast",
        surfaceClass: "bg-neutral-950",
        cardClass: "bg-neutral-900",
        accentHex: "#f5f5f5"
    }
};

function formatTime(): string {
    const now = new Date();
    const pad = (n: number): string => (n < 10 ? "0" + n : String(n));
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

export const useAppStore: () => AppStore = StoreMod.defineStore("app", {
    state: (): AppState => ({
        appName: "Nidium Studio",
        count: 0,
        step: 1,
        theme: ThemeMode.Dark,
        compactMode: false,
        notificationsEnabled: true,
        nextActivityId: 2,
        activity: [
            { id: 1, message: "Application initialized", time: formatTime() }
        ]
    }),

    getters: {
        doubleCount(state: AppState): number {
            return state.count * 2;
        },
        formattedCount(state: AppState): string {
            return `${state.count} (step ${state.step})`;
        },
        themePalette(state: AppState): ThemePalette {
            return THEME_PALETTES[state.theme] || THEME_PALETTES[ThemeMode.Dark];
        },
        activityCount(state: AppState): number {
            return state.activity.length;
        }
    },

    actions: {
        logActivity(this: AppState, message: string): void {
            if (!this.notificationsEnabled) {
                return;
            }
            const entry: ActivityEntry = {
                id: this.nextActivityId++,
                message,
                time: formatTime()
            };
            this.activity.unshift(entry);
            if (this.activity.length > 8) {
                this.activity.length = 8;
            }
        },

        increment(this: AppStore): number {
            this.count += this.step;
            this.logActivity(`Counter incremented to ${this.count}`);
            return this.count;
        },

        decrement(this: AppStore): number {
            this.count -= this.step;
            this.logActivity(`Counter decremented to ${this.count}`);
            return this.count;
        },

        resetCounter(this: AppStore): void {
            this.count = 0;
            this.step = 1;
            this.logActivity("Counter reset to 0");
        },

        setStep(this: AppStore, nextStep: number): void {
            if (nextStep <= 0 || !Number.isFinite(nextStep)) {
                return;
            }
            this.step = Math.round(nextStep);
            this.logActivity(`Step size updated to ${this.step}`);
        },

        setTheme(this: AppStore, mode: ThemeMode): void {
            if (!(mode in THEME_PALETTES)) {
                return;
            }
            this.theme = mode;
            this.logActivity(`Theme switched to ${THEME_PALETTES[mode].label}`);
        },

        setAppName(this: AppStore, nextName: string): void {
            const trimmed = String(nextName || "").trim();
            if (trimmed) {
                this.appName = trimmed;
            }
        },

        toggleCompact(this: AppStore): boolean {
            this.compactMode = !this.compactMode;
            this.logActivity(`Compact density ${this.compactMode ? "enabled" : "disabled"}`);
            return this.compactMode;
        },

        toggleNotifications(this: AppStore): boolean {
            this.notificationsEnabled = !this.notificationsEnabled;
            return this.notificationsEnabled;
        }
    }
});

export function resetStores(): void {
    if (typeof StoreMod.reset === "function") {
        StoreMod.reset();
    }
}
