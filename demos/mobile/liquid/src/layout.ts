/* Where the interface goes: a panel along the bottom of a phone held upright, along its right side when it lies. */
export interface Layout {
    /** The panel is on the right side */
    readonly aside: boolean;
    readonly panelWidth: number;
    /** Around the panel, with what the system covers */
    readonly right: number;
    readonly bottom: number;
    readonly top: number;
    readonly left: number;
    /** What is in the panel fits its width */
    readonly knob: number;
    readonly pad: number;
}

const MARGIN = 12;
export const PANEL_PADDING = 14;

export function layoutOf(width: number, height: number, insets: NidiumInsets): Layout {
    const inner = width - insets.left - insets.right;
    const aside = width > height && height < 560;
    const panelWidth = Math.min(378, inner - 2 * MARGIN, aside ? 340 : Infinity);
    const content = panelWidth - 2 * PANEL_PADDING;
    const small = content < 330;
    return {
        aside, panelWidth,
        right: insets.right + MARGIN,
        left: insets.left + MARGIN,
        top: insets.top,
        bottom: Math.max(MARGIN, insets.bottom - 8),
        knob: small ? 46 : 52,
        pad: small ? 92 : 104
    };
}
