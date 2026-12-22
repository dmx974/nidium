/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Relief: a piece is a color and shadows, the ones it casts, and inside it the light its edges catch and
    the side that is in the shade. Each one is worked out from where the lamp is, so the relief turns with it,
    as the one of a real object would.

    A material is a list of shadows, [inset, how far along the shadow, blur, spread, color]. "How far" is
    multiplied by the direction the shadows have at this place, (sx, sy): -1 to 1, away from the lamp.
*/

const HEIGHT_OF_LAMP = 520;

export const WHITE = (alpha) => `rgba(255, 255, 255, ${alpha})`;
export const SHADE = (alpha) => `rgba(18, 22, 30, ${alpha})`;

/* Which way the shadows go at (x, y), and how long they are: shorter under the lamp */
export function shadowAt(x, y, lamp) {
    const dx = x - lamp.x, dy = y - lamp.y;
    const far = Math.hypot(dx, dy, HEIGHT_OF_LAMP);
    return { sx: Math.round(dx / far * 100) / 100, sy: Math.round(dy / far * 100) / 100 };
}

/* The shadows where they go to (sx, sy), as the style of an element of nidium takes them */
export function shadowList(material, { sx, sy }) {
    return material.map(([inset, far, blur, spread, color]) => ({ x: far * sx, y: far * sy, blur, spread, color, inset }));
}

/* The same as a rule of CSS that follows the variables --sx and --sy of what the piece is in */
export function boxShadowRule(material) {
    return material.map(([inset, far, blur, spread, color]) =>
        `${inset ? "inset " : ""}calc(var(--sx) * ${far}px) calc(var(--sy) * ${far}px) ${blur}px ${spread}px ${color}`).join(", ");
}
