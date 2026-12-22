/*
    The list of the messages, whatever its length: 100 000 cost as much as 20.

    It never knows how long the whole is. It holds a run of rows around what is seen, each with its place in a space
    without origin: scrolling moves the space, and adds or takes away a row at an end. Nothing before or after is measured,
    so a jump to the middle is as fast as a step. When something changes (a page of the history comes, a text is edited, the
    window turns) the run is laid out again around a message that keeps its place.

    It knows nothing of the elements: its host shows the rows.
*/

import type { Scrollable } from "../motion/scroller.ts";
import type { MessageRecord } from "./bubble-layout.ts";

export interface Row {
    index: number;
    top: number;
    record: MessageRecord | null;
}

export interface RunHost<R extends Row> {
    count(): number;
    record(index: number): MessageRecord;
    /* A row nobody uses */
    takeRow(): R;
    releaseRow(row: R): void;
    /* Its record isn't the one it had */
    rowChanged(row: R): void;
    rowMoved(row: R): void;
    /* The space is at |scroll| */
    scrolled(): void;
    rested(): void;
}

/* Rows are ready that far out of the view */
const AHEAD = 260;
/* The room under the last message */
const END_GAP = 6;
/* Farther than any end: there are rows that way */
const FAR = 1e6;

export class MessageRun<R extends Row> implements Scrollable {
    readonly rows: R[] = [];
    scroll = 0;
    height = 0;
    /* What the header and the composer cover */
    top = 0;
    bottom = 0;

    constructor(private readonly host: RunHost<R>) {}

    /* {{{ The view */

    setView(height: number, top: number, bottom: number): void {
        const moved = (height - bottom) - (this.height - this.bottom);
        Object.assign(this, { height, top, bottom });
        if (this.rows.length) {
            /* What is over the composer stays over it */
            this.moveTo(this.scroll + moved);
            this.fill();
            this.settle();
        }
    }

    clear(): void {
        this.rows.forEach((row) => this.host.releaseRow(row));
        this.rows.length = 0;
    }

    /* The row at |y| of the view */
    rowAt(y: number): R | undefined {
        return this.rows.find((row) => this.bottomOf(row) + this.scroll > y);
    }

    /* The last message that is seen */
    get lastSeen(): number {
        const low = this.height - this.bottom + 8 - this.scroll;
        for (let i = this.rows.length - 1; i >= 0; i--) {
            const { top, record, index } = this.rows[i];
            if (top + Math.min(record!.height, 40) <= low) {
                return index;
            }
        }
        return 0;
    }

    private bottomOf(row: R): number {
        return row.top + row.record!.height;
    }

    private get first(): R { return this.rows[0]; }
    private get last(): R { return this.rows[this.rows.length - 1]; }

    /* }}} */
    /* {{{ Rows */

    private makeRow(index: number): R {
        const row = this.host.takeRow();
        row.index = index;
        this.bind(row);
        return row;
    }

    private bind(row: R): void {
        const record = this.host.record(row.index);
        if (row.record !== record) {
            row.record = record;
            this.host.rowChanged(row);
        }
    }

    private place(row: R, top: number): void {
        row.top = top;
        this.host.rowMoved(row);
    }

    private release(row: R): void {
        row.record = null;
        this.host.releaseRow(row);
    }

    /* Adds the rows that are missing at the ends, takes away the ones that are too far */
    private fill(): void {
        const { rows } = this, count = this.host.count();
        const from = -AHEAD - this.scroll, to = this.height + AHEAD - this.scroll;
        while (rows.length > 1 && this.bottomOf(this.first) < from) {
            this.release(rows.shift()!);
        }
        while (rows.length > 1 && this.last.top > to) {
            this.release(rows.pop()!);
        }
        while (rows.length && this.first.index > 1 && this.first.top > from) {
            const row = this.makeRow(this.first.index - 1);
            this.place(row, this.first.top - row.record!.height);
            rows.unshift(row);
        }
        while (rows.length && this.last.index < count && this.bottomOf(this.last) < to) {
            this.append();
        }
    }

    private append(): void {
        const row = this.makeRow(this.last.index + 1);
        this.place(row, this.bottomOf(this.last));
        this.rows.push(row);
    }

    /* Measured again. |keep| is the row that doesn't move: the lowest one that is seen, or the first one */
    relayout(keep: "bottom" | "top" = "bottom"): void {
        const { rows } = this, count = this.host.count();
        while (rows.length && this.last.index > count) {
            this.release(rows.pop()!);
        }
        if (!rows.length) {
            this.toEnd();
            return;
        }
        const low = this.height - this.bottom - this.scroll;
        let anchor = keep == "top" ? 0 : rows.length - 1;
        while (anchor > 0 && rows[anchor].top >= low) {
            anchor--;
        }
        const held = rows[anchor], bottom = this.bottomOf(held), top = held.top;
        rows.forEach((row) => this.bind(row));
        this.place(held, keep == "top" ? top : bottom - held.record!.height);
        for (let i = anchor - 1; i >= 0; i--) {
            this.place(rows[i], rows[i + 1].top - rows[i].record!.height);
        }
        for (let i = anchor + 1; i < rows.length; i++) {
            this.place(rows[i], this.bottomOf(rows[i - 1]));
        }
        this.fill();
    }

    /* }}} */
    /* {{{ Moving */

    /* Message |index| at |y| of the view */
    goTo(index: number, y: number): void {
        const count = this.host.count();
        this.clear();
        if (count) {
            const row = this.makeRow(Math.max(1, Math.min(count, index)));
            this.place(row, y);
            this.rows.push(row);
            this.moveTo(0);
            this.fill();
            this.settle();
        }
    }

    toEnd(): void {
        this.goTo(this.host.count(), this.height);
        if (this.rows.length) {
            this.shift(this.gap);
            this.settle();
        }
    }

    /* How far the end is, when it's near enough to go there by scrolling: null otherwise */
    reachEnd(): number | null {
        const count = this.host.count();
        if (!this.rows.length || count - this.last.index > 40) {
            return null;
        }
        while (this.last.index < count) {
            this.append();
        }
        return this.gap;
    }

    /* The room between the last message and the composer; negative: it's under it */
    get gap(): number {
        if (!this.rows.length || this.last.index < this.host.count()) {
            return -FAR;
        }
        return this.height - this.bottom - END_GAP - this.bottomOf(this.last) - this.scroll;
    }

    get isAtEnd(): boolean {
        return this.gap > -40;
    }

    /* In its limits */
    settle(): void {
        const over = this.over();
        if (over) {
            this.shift(-over);
        }
    }

    private moveTo(scroll: number): void {
        this.scroll = scroll;
        this.host.scrolled();
    }

    /* }}} */
    /* {{{ What the scroller asks */

    shift(distance: number): void {
        if (distance && this.rows.length) {
            this.moveTo(this.scroll + distance);
            if (this.needsRows()) {
                this.fill();
            }
        }
    }

    /* Most of the time no row comes nor goes */
    private needsRows(): boolean {
        const start = this.first.top + this.scroll, end = this.bottomOf(this.last) + this.scroll;
        return start > -60 && this.first.index > 1 || end < this.height + 60 && this.last.index < this.host.count() ||
            this.bottomOf(this.first) + this.scroll < -2 * AHEAD || this.last.top + this.scroll > this.height + 2 * AHEAD;
    }

    over(): number {
        if (!this.rows.length) {
            return 0;
        }
        const { gap } = this;
        const top = this.first.index > 1 ? -FAR : this.first.top + this.scroll - this.top - END_GAP;
        if (gap > 0.01) {
            return -gap;
        }
        /* A chat that is shorter than the view sits at the bottom */
        return top > 0.01 ? Math.min(top, -gap) : 0;
    }

    rested(): void {
        this.host.rested();
    }

    /* }}} */
}
