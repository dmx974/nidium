/*
    Where the three pages are. They are used in turn: the one that leaves by the top is given the item
    that will come from the bottom, once nothing moves. A page that is asked before is filled at once.
    The positions are plain numbers, read at each frame; nothing here knows how a page is drawn.
*/

import type { FeedItem } from "../sources/types.ts";
import { clamp } from "../util/numbers.ts";
import { Spring } from "../util/spring.ts";
import type { Axis } from "./gestures.ts";

export interface PagerSource {
    /* The item |rows| after the one that is read, |columns| tabs aside */
    itemAt(rows: number, columns: number): FeedItem | undefined;
    hasColumn(columns: number): boolean;
    /* The feed goes on to another item, or to another tab */
    onTurn(rows: number, columns: number): void;
    /* Pulled from the top, far enough, and let go */
    onPull(): void;
}

export class Page {
    item: FeedItem | null = null;
    /* From the page that is read */
    row = 0;
    column = 0;
    /* Tells who draws it that it has another item */
    onItem: (item: FeedItem | null) => void = () => {};

    set(item: FeedItem | undefined, row: number, column: number): void {
        this.row = row;
        this.column = column;
        if (this.item === (item || null)) return;
        this.item = item || null;
        this.onItem(this.item);
    }
}

/* A release turns the page past this part of it, or over this speed (points per second) */
const FAR = 0.33, FAST = 380;
const RUBBER = 0.36, PULL = 78, HELD = 64;

export class Pager {
    readonly pages: readonly Page[] = [new Page(), new Page(), new Page()];
    readonly x = new Spring(300, 1);
    readonly y = new Spring(280, 1);
    /* The feed is held a little lower while it's refreshed */
    private held = false;
    private grabbed = { x: 0, y: 0 };
    /* It was still moving when the finger came */
    private arriving = false;
    private width = 1;
    private height = 1;

    constructor(private readonly source: PagerSource) {}

    get current(): Page {
        return this.pages.find((page) => page.row == 0 && page.column == 0) || this.pages[0];
    }

    get resting(): boolean {
        return this.x.resting && this.y.resting;
    }

    /* How far the feed is pulled, 0 to 1 when letting go would refresh it */
    get pulled(): number {
        return this.source.itemAt(-1, 0) ? 0 : clamp(this.y.value / PULL, 0, 1);
    }

    resize(width: number, height: number): void {
        this.width = width;
        this.height = height;
        this.x.set(0);
        this.y.set(this.held ? HELD : 0);
    }

    /* Everything again, from the item that is read */
    reload(): void {
        this.pages.forEach((page, i) => page.set(this.source.itemAt(i - 1, 0), i - 1, 0));
    }

    /* The two pages around the one that is read */
    refill(): void {
        const [before, after] = this.pages.filter((page) => page !== this.current).sort((a, b) => a.row - b.row);
        const current = this.current;
        /* The one that has its item already keeps it, wherever it was */
        const has = (page: Page, row: number): boolean => !!page.item && page.item === this.source.itemAt(row, 0);
        const [first, second] = has(after, -1) || has(before, 1) ? [after, before] : [before, after];
        first.set(this.source.itemAt(-1, 0), -1, 0);
        second.set(this.source.itemAt(1, 0), 1, 0);
        current.set(this.source.itemAt(0, 0), 0, 0);
    }

    grab(): void {
        this.grabbed = { x: this.x.value, y: this.y.value };
        /* Turned again before the pages were filled */
        this.arriving = !this.resting;
        if (this.arriving) this.refill();
        this.x.set(this.x.value);
        this.y.set(this.y.value);
    }

    drag(axis: Axis, distance: number): void {
        if (axis == "y") {
            this.y.set(this.resist(this.grabbed.y + distance, this.height, (side) => !!this.source.itemAt(side, 0)));
            return;
        }
        const x = this.grabbed.x + distance, side = x > 0 ? -1 : 1;
        if (this.source.hasColumn(side)) this.borrow(side, side);
        this.x.set(this.resist(x, this.width, (column) => this.source.hasColumn(column)));
    }

    release(axis: Axis, velocity: number): void {
        const spring = axis == "x" ? this.x : this.y, size = axis == "x" ? this.width : this.height;
        const value = spring.value, thrown = Math.abs(velocity) > FAST;
        /* A throw says where to go, even while the page before is still coming; a slow drag goes to what is seen */
        const side = (thrown ? velocity : value) > 0 ? -1 : 1;
        const exists = axis == "x" ? this.source.hasColumn(side) : !!this.source.itemAt(side, 0);
        /* Thrown back to where it was */
        const back = thrown && value * velocity < 0 && Math.abs(value) < size / 2 && !this.arriving;

        spring.velocity = velocity;
        if (exists && !back && (thrown || Math.abs(value) > size * FAR)) {
            this.turn(axis == "y" ? side : 0, axis == "x" ? side : 0);
        } else if (axis == "y" && value > PULL && !exists) {
            this.held = true;
            spring.target = HELD;
            this.source.onPull();
        } else {
            spring.target = axis == "y" && this.held ? HELD : 0;
        }
    }

    /* Goes to another page, or to another tab, as a finger would */
    go(rows: number, columns: number = 0): void {
        if (columns) {
            if (!this.source.hasColumn(columns)) return;
            this.borrow(columns, Math.sign(columns));
        } else if (!this.source.itemAt(rows, 0)) {
            return;
        } else if (!this.resting) {
            this.refill();
        }
        this.turn(rows, columns);
    }

    hold(on: boolean): void {
        this.held = on;
        if (this.y.target == 0 || this.y.target == HELD) this.y.target = on ? HELD : 0;
    }

    /* True while something moves */
    step(seconds: number): boolean {
        const moves = !this.resting;
        if (moves) {
            const x = this.x.step(seconds, 0.4), y = this.y.step(seconds, 0.4);
            if (!x && !y) this.refill();
        }
        return moves;
    }

    /* The place of a page in the window */
    left(page: Page): number {
        return page.column * this.width + this.x.value;
    }

    top(page: Page): number {
        return page.column ? 0 : page.row * this.height + this.y.value;
    }

    private turn(rows: number, columns: number): void {
        /* A tab that is further away comes from the side too, as the next one */
        const side = Math.sign(columns);

        this.source.onTurn(rows, columns);
        for (const page of this.pages) {
            page.row -= rows;
            page.column -= side;
        }
        this.held = false;
        this.y.value += rows * this.height;
        this.x.value += side * this.width;
        this.x.target = this.y.target = 0;
    }

    /* The page of another tab, at a side, in the place of one that isn't seen */
    private borrow(tab: number, side: number): void {
        const current = this.current;
        const page = this.pages.find((p) => p.column == side) || this.pages.find((p) => p !== current)!;
        page.set(this.source.itemAt(0, tab), 0, side);
    }

    /* One to one, and less and less where there is nothing */
    private resist(value: number, size: number, exists: (side: number) => boolean): number {
        const limited = clamp(value, -size, size);
        if (value == 0 || exists(value > 0 ? -1 : 1)) return limited;
        return Math.sign(limited) * size * (1 - 1 / (Math.abs(limited) * RUBBER * 1.6 / size + 1));
    }
}
