/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    A list of any length: only the rows in view exist. It scrolls by itself: an element can't be higher than
    33 554 432 pixels in Chrome, 280 000 of these rows, so two million can't be scrolled by the browser.
*/

export class VirtualList {
    constructor(view, { count, rowHeight, create, bind, placed, moved }) {
        Object.assign(this, { view, count, rowHeight, create, bind, placed, moved });
        this.rows = [];
        this.top = this.target = 0;
        this.first = this.last = 0;
        this.thumb = view.appendChild(document.createElement("div"));
        this.thumb.className = "thumb";
        this.height = view.clientHeight;
        new ResizeObserver(() => { this.height = view.clientHeight; this.layout(); }).observe(view);
        view.addEventListener("wheel", (event) => { event.preventDefault(); this.scrollTo(this.target + event.deltaY); }, { passive: false });
        this.thumb.addEventListener("pointerdown", (event) => {
            const from = this.top, y = event.clientY;
            this.thumb.setPointerCapture(event.pointerId);
            this.thumb.onpointermove = (move) => this.scrollTo(from + (move.clientY - y) * this.max / (this.height - 36), false);
            this.thumb.onpointerup = () => { this.thumb.onpointermove = null; };
        });
    }

    get max() {
        return Math.max(0, this.count * this.rowHeight - this.height);
    }

    scrollTo(top, smooth = true) {
        this.target = Math.min(this.max, Math.max(0, top));
        if (!smooth) {
            this.top = this.target;
            this.layout();
        } else if (!this.moving) {
            this.moving = true;
            let before = performance.now();
            const step = (now) => {
                this.top += (this.target - this.top) * (1 - Math.exp(-Math.min(64, now - before) / 70));
                before = now;
                if (Math.abs(this.target - this.top) < 0.5) this.top = this.target;
                this.layout();
                this.moving = this.top !== this.target;
                if (this.moving) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        }
    }

    layout() {
        const { rowHeight, rows, top } = this;
        const need = Math.min(this.count, Math.ceil(this.height / rowHeight) + 1);

        while (rows.length < need) {
            const row = this.create();
            rows.push(row);
            this.view.insertBefore(row.element, this.thumb);
        }

        this.first = Math.floor(top / rowHeight);
        this.last = Math.min(this.count - 1, Math.floor((top + this.height - 1) / rowHeight));
        this.moved?.(this);
        for (let i = this.first; i < Math.min(this.count, this.first + rows.length); i++) {
            const row = rows[i % rows.length];
            if (row.index !== i) this.bind(row, i);
            const y = Math.round(i * rowHeight - top);
            row.element.style.transform = `translateY(${y}px)`;
            this.placed(row, y);
        }
        this.thumb.style.transform = `translateY(${Math.round(top / this.max * (this.height - 36))}px)`;
    }
}
