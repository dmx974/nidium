/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const Elements = require("Elements");
    const { StyleContainer, ElementStyle } = require("ElementsStyles");

    /*
        One Image per URL, shared by the elements that show it (an icon used a
        hundred times is read and decoded once). Kept while it fits in 64 URLs,
        the oldest first out; an element keeps the Image it was given.

        What is shared must not go stale: a URL that is a file of the disk is
        checked against the file (size and time of the last write) the first
        time it's asked in each job, so a file that was rewritten is read
        again, and one that went is dropped. An entry whose load failed is
        dropped, and setting the same src again on an element reloads it.
    */
    const images = new Map();
    const MAX_IMAGES = 64;
    const MTIME_TOLERANCE = 2;
    let checked = new Set();

    function stat(url) {
        try {
            return File.statSync(url);
        } catch (e) {
            return null;
        }
    }

    function sameFile(a, b) {
        return a.size == b.size &&
               Math.abs(+a.mtime - +b.mtime) <= MTIME_TOLERANCE;
    }

    function valid(url, entry) {
        if (!entry.stat || checked.has(url)) return true;

        if (checked.size == 0) {
            Promise.resolve().then(() => { checked = new Set(); });
        }
        checked.add(url);

        const now = stat(url);
        return !!now && sameFile(entry.stat, now);
    }

    function imageOf(url, reload) {
        const shared = typeof url == "string";
        let entry = shared ? images.get(url) : null;

        if (entry && (reload || !valid(url, entry))) {
            images.delete(url);
            entry = null;
        }

        if (!entry) {
            const img = new Image();
            entry = { img, loaded: false, waiting: [], stat: shared ? stat(url) : null };
            if (shared) {
                if (images.size >= MAX_IMAGES) {
                    images.delete(images.keys().next().value);
                }
                images.set(url, entry);
            }
            img.onload = () => {
                entry.loaded = true;
                const waiting = entry.waiting;
                entry.waiting = [];
                for (const fn of waiting) fn();
            };
            img.onerror = () => {
                if (images.get(url) === entry) images.delete(url);
                entry.waiting = [];
            };
            img.src = url;
        }

        return entry;
    }

    Elements.img = class extends Elements.Element {
        constructor(attributes={}) {
            super(attributes);
            this.src = attributes.src;
            this._loaded = false;
            this._built = true;

            if (attributes.width) {
                this.style.width = attributes.width;
            }
            if (attributes.height) {
                this.style.height = attributes.height;
            }
        }

        set src(value) {
            if (!value) return;

            /* The URL it shows, set again: read again. Another URL takes the shared Image. */
            const again = this._built === true && value === this._src;

            this._src = value;
            const entry = imageOf(value, again);
            this._img = entry.img;

            const onload = () => {
                if (this._img !== entry.img) return;
                var w = this._img.width;
                var h = this._img.height;

                var ar = w/h;

                this._loaded = true;

                if (this.attributes.onload) {
                    this.attributes.onload.call(this, this._img);
                }

                if (this.style.width && !this.style.height ||
                    !this.style.width && this.style.height) {
                    this.style.aspectRatio = ar;
                }

                this.requestPaint();
            };

            this._loaded = false;
            if (entry.loaded) {
                /* Already decoded: told right after the constructor, not in it */
                Promise.resolve().then(onload);
            } else {
                entry.waiting.push(onload);
            }
        }

        get src() {
            return this._src;
        }

        paint(ctx, width, height) {
            if (this._loaded) {
                ctx.drawImage(this._img, 0, 0, width, height);
            }
        }

    }

    ElementStyle.Inherit(Elements.img);
})();
