/*
 * Where the controls and the instruments are, for the size of the window and what the system covers of it. The
 * components show them there, and the fingers are looked for there: one place for both.
 */
export interface Insets { top: number; right: number; bottom: number; left: number }

/* A round thing: its middle and its radius */
export interface Spot { x: number; y: number; r: number }

export type ButtonName = "go" | "brake" | "drift" | "horn" | "door" | "run" | "jump" | "crouch" | "attack" | "aim" | "weapon" | "use" | "menu" | "skip";

export interface HudLayout {
    readonly wide: boolean;
    readonly stick: Spot;
    readonly buttons: Record<ButtonName, Spot>;
    readonly minimap: Spot;
    readonly speed: Spot;
    /* Who looks for the player */
    readonly heat: { x: number; y: number };
    /* The card of the job, and the messages */
    readonly card: { x: number; y: number; width: number };
    /* Where what is said ends, over the controls and in a scene */
    readonly line: { x: number; bottom: number; width: number };
    /* Where it ends in a scene */
    readonly said: number;
    /* How high the black bars of a scene are: none upright, where the picture needs the whole screen */
    readonly bars: { top: number; bottom: number };
}

const EDGE = 14;

export function layoutHud(width: number, height: number, insets: Insets): HudLayout {
    const wide = width > height, small = Math.min(width, height) < 390;
    const right = width - insets.right - EDGE, bottom = height - Math.max(insets.bottom, 12) - (wide ? 6 : 16), left = insets.left + EDGE, top = insets.top + 8;
    const go = small ? 38 : 42, brake = small ? 31 : 34, little = 25, map = wide ? 50 : small ? 50 : 56;
    const goX = right - go, goY = bottom - go;
    /* A low window has no room for a column over the pedal: it folds */
    const low = height < 350, at = (dx: number, dy: number, r: number): Spot => ({ x: goX + dx, y: goY + dy, r });
    /* Upright, the dial is between the stick and the pedals */
    const between = [left + 118, goX - go - 2 * brake - 12] as const, dial = wide ? 44 : Math.min(44, (between[1] - between[0]) / 2 - 1);
    const cardWidth = wide ? Math.min(330, width * 0.36) : Math.min(380, width - insets.left - insets.right - 2 * EDGE);
    return {
        wide,
        stick: { x: left + 62, y: bottom - 62, r: 56 },
        buttons: {
            go: { x: goX, y: goY, r: go },
            brake: { x: goX - go - brake - 12, y: bottom - brake, r: brake },
            drift: { x: goX - go - 18, y: bottom - 2 * brake - little - 8, r: little + 2 },
            door: { x: goX + go - little - 6, y: goY - go - little - 14, r: little + 4 },
            horn: { x: goX + go - little, y: goY - go - 3 * little - 28, r: little },
            attack: { x: goX, y: goY, r: go },
            run: at(-go - 42, go - 32, 30),
            jump: at(-62, -62, 27),
            crouch: at(-124, -52, 23),
            weapon: at(-58, -130, 26),
            aim: low ? at(-124, -106, 26) : at(go - 34, -162, 27),
            use: low ? at(-190, -100, 30) : at(-132, -124, 31),
            menu: wide ? { x: right - 2 * map - 36, y: top + 26, r: 24 } : { x: right - map, y: top + 2 * map + 36, r: 24 },
            skip: { x: right - 26, y: height - Math.max(insets.bottom, 12) - 26, r: 26 }
        },
        minimap: { x: right - map, y: top + map, r: map },
        speed: { x: wide ? width / 2 : (between[0] + between[1]) / 2, y: bottom - dial, r: dial },
        heat: { x: left, y: top + 48 },
        card: { x: left, y: wide ? top + 94 : top + 2 * map + 72, width: cardWidth },
        line: wide ? { x: width / 2 - Math.min(width * 0.44, 560) / 2 - 18, bottom: bottom - 2 * dial - 14, width: Math.min(width * 0.44, 560) }
            : { x: left, bottom: goY - 206, width: Math.min(560, width - insets.left - insets.right - 2 * EDGE) },
        said: wide ? height - Math.round(height * 0.13) - 10 : height - Math.max(insets.bottom, 12) - 76,
        bars: wide ? { top: Math.round(height * 0.1), bottom: Math.round(height * 0.13) } : { top: 0, bottom: 0 }
    };
}
