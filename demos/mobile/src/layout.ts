/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The places of the home screen, from the size of the window: pure functions, tested in tests/. */
export interface Insets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface DeckLayout {
    readonly headerHeight: number;
    readonly footerHeight: number;
    /* What is left for the cards */
    readonly deckWidth: number;
    readonly deckHeight: number;
    readonly cardWidth: number;
    readonly cardHeight: number;
    /* From the middle of a card to the middle of the next one */
    readonly step: number;
    /* A phone on its side, a short window */
    readonly low: boolean;
}

const GAP = 6;

export function layoutOf(width: number, height: number, insets: Insets): DeckLayout {
    const deckWidth = Math.max(1, width - insets.left - insets.right);
    const inner = Math.max(1, height - insets.top - insets.bottom);
    const low = inner < 520;
    const headerHeight = low ? 52 : 104;
    const footerHeight = low ? 56 : 116;
    const deckHeight = Math.max(1, inner - headerHeight - footerHeight);

    /* A portrait poster in a window that is high, a wide one where the height is short */
    const cardHeight = Math.round(Math.min(deckHeight - 8, 620));
    const cardWidth = Math.round(Math.min(deckWidth * 0.76, cardHeight * (low ? 1.5 : 0.72)));

    return { headerHeight, footerHeight, deckWidth, deckHeight, cardWidth, cardHeight, step: cardWidth + GAP, low };
}
