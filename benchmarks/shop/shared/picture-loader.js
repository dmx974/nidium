/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Which pictures a list asks for, and when. It knows nothing of who draws: |open(url)| starts one and
    returns { ready, close() }, |ready| being a promise of what is shown, once it's decoded.

        const pictures = new PictureLoader({ open, urlOf: (index) => ..., shown: (index, picture) => ... });
        pictures.look({ first, last, velocity, target })      each time the list moves (rows, rows a second)

    What it does with that:

    - the rows in view come first, from the middle, then the ones that are about to come, further ahead
      the faster the list goes, then a few behind;
    - a row that will be gone before its picture can be there isn't asked at all: the time a picture takes
      is measured;
    - when the list knows where it will stop (a jump, a fling that slows down) the rows of that place are
      asked before it's there;
    - what isn't wanted anymore is given up, on its way or not, so the few connections there are always
      work for what is seen;
    - the last pictures are kept, decoded: going back shows them at once.
*/

export class PictureLoader {
    constructor({ open, urlOf, shown, together = 6, keep = 160 }) {
        Object.assign(this, { open, urlOf, shown, together, keep });
        this.kept = new Map();
        this.loading = new Map();
        this.wanted = [];
        /* How long a picture takes, in ms, from what the last ones did */
        this.delay = 60;
        this.counts = { asked: 0, shown: 0, dropped: 0 };
    }

    /* The picture of a row, if it's there */
    get(index) {
        const picture = this.kept.get(index);
        if (picture) {
            /* The one used last goes last */
            this.kept.delete(index);
            this.kept.set(index, picture);
        }
        return picture;
    }

    look({ first, last, velocity = 0, target = null, count = Infinity }) {
        const rows = last - first + 1, speed = Math.abs(velocity), ahead = velocity < 0 ? -1 : 1;
        const wanted = new Set();
        const want = (index) => { if (index >= 0 && index < count) wanted.add(index); };

        /* Where it's going to be when what is asked now comes */
        const moved = Math.round(velocity * this.delay / 1000);

        if (target !== null && Math.abs(target - first) > rows) {
            for (let i = 0; i < rows; i++) want(target + i);
        }
        if (Math.abs(moved) < rows) {
            const middle = (first + last) >> 1;
            for (let i = 0; i <= rows; i++) {
                const index = middle + (i & 1 ? (i + 1) >> 1 : -(i >> 1)) * ahead;
                /* Still there by then */
                if (index >= first + moved && index <= last + moved) want(index);
            }
        }
        /* The faster, the further, as long as they stay long enough to be seen */
        if (speed * this.delay / 1000 < 4 * rows) {
            const edge = ahead > 0 ? last : first;
            const more = Math.min(3 * rows, Math.ceil(rows / 2 + 2 * Math.abs(moved)));
            for (let i = 1; i <= more; i++) if (i >= Math.abs(moved) - rows) want(edge + i * ahead);
        }
        if (speed < rows) {
            for (let i = 1; i <= rows >> 1; i++) want((ahead > 0 ? first : last) - i * ahead);
        }

        for (const [index, one] of this.loading) {
            if (!wanted.has(index) && (index < first || index > last)) {
                this.loading.delete(index);
                this.counts.dropped++;
                one.close();
            }
        }

        this.wanted = [...wanted].filter((index) => !this.kept.has(index) && !this.loading.has(index)).reverse();
        this.next();
    }

    next() {
        while (this.loading.size < this.together && this.wanted.length) this.load(this.wanted.pop());
    }

    async load(index) {
        const startedAt = performance.now();
        const one = this.open(this.urlOf(index));
        let picture = null;

        this.loading.set(index, one);
        this.counts.asked++;
        try {
            picture = await one.ready;
        } catch { /* It isn't there, or nobody wants it anymore: the row keeps its color */ }

        if (this.loading.get(index) !== one) return;
        this.loading.delete(index);

        if (picture) {
            this.delay += (Math.min(1000, performance.now() - startedAt) - this.delay) * 0.1;
            this.counts.shown++;
            this.kept.set(index, picture);
            if (this.kept.size > this.keep) this.kept.delete(this.kept.keys().next().value);
            this.shown(index, picture);
        }
        this.next();
    }
}
