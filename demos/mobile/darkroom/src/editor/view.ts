/* Where the picture is on the stage: fitted, then zoomed and panned by the fingers. Pure numbers, in points. */
export interface Box { x: number; y: number; w: number; h: number }

export class View {
    zoom = 1;
    panX = 0;
    panY = 0;

    reset(): void {
        this.zoom = 1;
        this.panX = this.panY = 0;
    }

    /* The scale that fits a picture in the stage, keeping a margin */
    static fit(stageW: number, stageH: number, pictureW: number, pictureH: number, margin: number): number {
        return Math.min((stageW - margin * 2) / pictureW, (stageH - margin * 2) / pictureH);
    }

    rect(stageW: number, stageH: number, pictureW: number, pictureH: number, margin: number): Box {
        const k = View.fit(stageW, stageH, pictureW, pictureH, margin) * this.zoom;
        const w = pictureW * k, h = pictureH * k;
        /* A picture smaller than the stage stays centred, a larger one cannot leave it */
        const rx = Math.max(0, (w - stageW) / 2 + margin), ry = Math.max(0, (h - stageH) / 2 + margin);
        this.panX = Math.min(rx, Math.max(-rx, this.panX));
        this.panY = Math.min(ry, Math.max(-ry, this.panY));
        return { x: (stageW - w) / 2 + this.panX, y: (stageH - h) / 2 + this.panY, w, h };
    }

    /* Zooms keeping the point (x, y), from the centre of the stage, under the fingers */
    zoomAt(factor: number, x: number, y: number): void {
        const next = Math.min(8, Math.max(1, this.zoom * factor));
        const k = next / this.zoom;
        this.panX = x - (x - this.panX) * k;
        this.panY = y - (y - this.panY) * k;
        this.zoom = next;
    }
}
