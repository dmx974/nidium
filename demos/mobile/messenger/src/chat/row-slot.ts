/* A row of the list: the element that shows a message, used again for another one once it's out of sight */

import type { Row } from "./message-run.ts";
import type { MessageRecord } from "./bubble-layout.ts";

let count = 0;

export class RowSlot implements Row {
    readonly id = ++count;
    index = 0;
    top = 0;
    record: MessageRecord | null = null;
    /* Stops the animation it has */
    stop: (() => void) | null = null;
    private element: NidiumElement | null = null;
    private shown = false;

    /* The element comes a little after the row: it takes the state the row has by then */
    attach(element: NidiumElement): void {
        this.element = element;
        this.show(this.shown);
        this.resize();
        this.move();
    }

    show(shown: boolean): void {
        this.shown = shown;
        if (this.element) {
            this.element.visible = shown;
        }
        if (!shown) {
            this.stop?.();
            this.stop = null;
            this.slide(0);
            this.pop(1, 1, 0.5);
        }
    }

    resize(): void {
        if (this.element && this.record) {
            this.element.height = Math.max(1, this.record.height);
            this.repaint();
        }
    }

    repaint(): void {
        this.element?.requestPaint();
    }

    move(): void {
        if (this.element) {
            this.element.translateY = this.top;
        }
    }

    slide(x: number): void {
        if (this.element) {
            this.element.translateX = x;
        }
    }

    /* How it comes: from the corner |origin| of its side */
    pop(scale: number, opacity: number, origin: number): void {
        const { element } = this;
        if (element) {
            element.originX = origin;
            element.originY = 1;
            element.scale = scale;
            element.opacity = opacity;
        }
    }
}
