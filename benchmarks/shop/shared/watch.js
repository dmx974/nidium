/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* How fast a list goes, for the loader of its pictures: it's told each time the list moves */

export class Watch {
    constructor(pictures, rowHeight, count) {
        Object.assign(this, { pictures, rowHeight, count });
        this.top = 0;
        this.at = 0;
        this.velocity = 0;
    }

    moved(top, target, first, last) {
        const now = performance.now(), spent = now - this.at;

        if (spent > 0) {
            const rows = (top - this.top) / this.rowHeight;
            /* A jump isn't a speed */
            const speed = Math.abs(rows) > 200 ? 0 : rows * 1000 / Math.max(spent, 4);
            this.velocity = spent > 200 ? speed : this.velocity + (speed - this.velocity) * Math.min(1, spent / 60);
        }
        this.top = top;
        this.at = now;

        this.pictures.look({ first, last, velocity: this.velocity, target: Math.floor(target / this.rowHeight), count: this.count });

        /* It stopped: the rows around are asked too */
        clearTimeout(this.rest);
        this.rest = setTimeout(() => {
            this.velocity = 0;
            this.pictures.look({ first, last, count: this.count });
        }, 120);
    }
}
