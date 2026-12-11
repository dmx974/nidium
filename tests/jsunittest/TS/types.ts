export interface Point {
    readonly x: number;
    readonly y: number;
}

export type Labelled<T> = T & { label: string };
