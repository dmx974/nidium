/* Where the picture (or the video) of an item is in its page, and how the page is shaded for the text */

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Framing {
    box: Box;
    /* The picture fades in its blurred version over this height, at its bottom */
    melt: number;
    /* How dark the page is at the top, at the bottom and at the left, 0 to 1 */
    shade: readonly [top: number, bottom: number, left: number];
}

export interface PageShape {
    width: number;
    height: number;
    /* What the system and the tabs take at the top, the bar at the bottom */
    top: number;
    bottom: number;
}

const TALL = 0.8;

export function framingOf(page: PageShape, ratio: number, plays: boolean): Framing {
    const { width, height } = page;
    const full: Box = { x: 0, y: 0, width, height };

    if (width > height) {
        if (!plays || width / height < ratio) return { box: full, melt: 0, shade: [0.35, 0.35, 0.82] };
        /* All of the video, at the right: the text is at the left */
        const w = Math.min(width, height * ratio);
        return { box: { x: (width - w) * 0.7, y: 0, width: w, height }, melt: 0, shade: [0.35, 0.35, 0.72] };
    }
    if (ratio < TALL && !plays) return { box: full, melt: 0, shade: [0.45, 0.78, 0] };
    /* All of its width: what is written in a video stays in the window. Its end is under the text */
    if (ratio < TALL) {
        const h = width / ratio;
        return { box: { x: 0, y: h < height ? 0 : (height - h) / 2, width, height: h }, melt: 0, shade: [0.3, 0.6, 0] };
    }

    if (plays) {
        const h = width / ratio, room = height * 0.62 - page.top;
        return { box: { x: 0, y: page.top + Math.max(0, (room - h) * 0.55), width, height: h }, melt: 0, shade: [0.3, 0.6, 0] };
    }
    const h = Math.min(height * 0.62, Math.max(width / ratio, width * 1.18));
    return { box: { x: 0, y: 0, width, height: h }, melt: h * 0.42, shade: [0.5, 0.55, 0] };
}

/* The part of a picture that fills a box: x, y, width, height from 0 to 1. |along| moves it from one end to the other */
export function coverOf(ratio: number, box: Box, along: number, zoom: number): [number, number, number, number] {
    const target = box.width / box.height;
    const w = Math.min(1, target / ratio) / zoom, h = Math.min(1, ratio / target) / zoom;
    return [(1 - w) * along, (1 - h) * (ratio > target ? 0.5 : 0.3 + along * 0.2), w, h];
}
