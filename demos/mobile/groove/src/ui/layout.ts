/*
    Where the parts stand. A phone held upright has one column; turned, or on a large window, the
    hero and the scenes stand on the left.
*/
export interface Insets { top: number; right: number; bottom: number; left: number }

export interface Layout {
    two: boolean;
    /* The column of the hero: the window when there is one */
    leftWidth: number;
    heroHeight: number;
    /* The box of the pages, under the scenes and above the tabs */
    contentWidth: number;
    contentHeight: number;
}

export const HEADER = 56;
export const SCENES = 52;
export const TABS = 50;

export function layoutFor(width: number, height: number, insets: Insets): Layout {
    const two = width > height * 1.12;
    const bottom = Math.max(insets.bottom, 8);
    if (!two) {
        const heroHeight = insets.top + HEADER + Math.round(Math.max(66, Math.min(190, height * 0.17)));
        return {
            two, leftWidth: width, heroHeight,
            contentWidth: width - insets.left - insets.right - 24,
            contentHeight: height - heroHeight - SCENES - TABS - bottom - 8
        };
    }
    const leftWidth = insets.left + Math.round(Math.max(270, Math.min(640, (width - insets.left - insets.right) * 0.42)));
    return {
        two, leftWidth, heroHeight: height - SCENES - bottom,
        contentWidth: width - leftWidth - insets.right - 20,
        contentHeight: height - insets.top - TABS - bottom - 14
    };
}
