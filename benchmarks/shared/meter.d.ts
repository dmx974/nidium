export interface Stats {
    readonly fps: number;
    readonly ms: string;
}

/** First thing in an application: what "mount" is counted from */
export function begin(): void;

export function run(update: (frame: number) => Promise<void> | void, show: (stats: Stats) => void, options?: { count?: number; more?: () => Record<string, unknown> }): Promise<void>;
