/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

export interface Opened<Picture> {
    /** What is shown, once it's decoded */
    readonly ready: Promise<Picture>;
    close(): void;
}

export interface View {
    readonly first: number;
    readonly last: number;
    /** Rows a second */
    readonly velocity?: number;
    /** The row it's going to stop at */
    readonly target?: number | null;
    readonly count?: number;
}

export class PictureLoader<Picture> {
    constructor(options: {
        open(url: string): Opened<Picture>;
        urlOf(index: number): string;
        shown(index: number, picture: Picture): void;
        together?: number;
        keep?: number;
    });
    readonly counts: { readonly asked: number; readonly shown: number; readonly dropped: number };
    get(index: number): Picture | undefined;
    look(view: View): void;
}
