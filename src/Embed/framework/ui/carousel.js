/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-carousel autoplay="4000" loop="true" arrows="true" dots="true">
        <section>slide 1</section>
        <section>slide 2</section>
    </ui-carousel>

    Each child is a slide, as large as the carousel (give the carousel a
    height, its width follows its parent). Like a phone : the slides follow
    the finger, a flick goes to the next one (one at a time), the ends
    stretch like a rubber band, and a spring that keeps the speed of the
    flick settles them. Arrows (on hover), dots (a click goes there), Left /
    Right when focused, autoplay (paused while hovered or dragged, and it
    stops when the carousel isn't displayed : it's driven by its paint).

    Props   : index, autoplay (ms, 0 : off), loop, arrows, dots
    Methods : next(), prev(), goTo(i)
    Events  : select { index }
*/
(function() {
    const Elements = require("Elements");

    class Dots extends UI.Component {
        cursorStyle() { return "pointer"; }

        constructor(attributes) {
            super(attributes);
            this.carousel = null;
            this.style.position = "relative";
            this.style.height = 20;
        }

        onPress(e) {
            const b = UI.bounds(this);
            const n = this.carousel.count();
            const i = Math.floor((e.x - b.left) / 16);
            if (i >= 0 && i < n) {
                this.carousel.goTo(i);
            }
        }

        paint(ctx, w, h) {
            const c = this.carousel;
            if (!c) {
                return;
            }
            const n = c.count();
            /* The position, fractional while it moves : the pill slides between the dots */
            const pos = c._w ? c.offset / c._w : 0;
            ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
            ctx.fillRect(0, 2, w, h - 4, (h - 4) / 2);
            for (let i = 0; i < n; i++) {
                const d = Math.max(0, 1 - Math.abs(pos - i));
                const dw = 6 + 8 * d;
                const x = 8 + i * 16 - (dw - 6) / 2;
                ctx.globalAlpha = 0.45 + 0.55 * d;
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(x, h / 2 - 3, dw, 6, 3);
            }
            ctx.globalAlpha = 1;
        }
    }
    UI.define("carousel-dots", Dots);

    class Carousel extends UI.Component {
        static get props() {
            return {
                index:    { type: Number, default: 0 },
                autoplay: { type: Number, default: 0 },
                loop:     { type: Boolean, default: false },
                arrows:   { type: Boolean, default: true },
                dots:     { type: Boolean, default: true }
            };
        }

        get focusable() { return true; }
        cursorStyle() { return "grab"; }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "pan-y";
            this.coating = 4;
            this.style.overflow = false;
            this.style.flexShrink = 0;
            if (!this.style.height) {
                this.style.height = 240;
            }
            this.offset = 0;
            this.velocity = 0;
            /* Its size (|width| and |height| are the ones of the canvas) */
            this._w = 0;
            this._h = 0;
            this._anim = false;
            this._timer = null;
            this._samples = [];

            this.track = new Elements.element({});
            const t = this.track.style;
            t.position = "relative";
            t.left = 0;
            t.top = 0;
            t.flexDirection = "row";

            this.prevButton = UI.create("button", { variant: "secondary", size: "icon", icon: "ion-chevron-left" });
            this.nextButton = UI.create("button", { variant: "secondary", size: "icon", icon: "ion-chevron-right" });
            for (const b of [this.prevButton, this.nextButton]) {
                b.style.position = "relative";
                b.style.width = 34;
                b.style.height = 34;
                b.style.opacity = 0;
            }
            this.prevButton.on("press", () => this.prev());
            this.nextButton.on("press", () => this.next());

            this.dotsEl = new Dots({});
            this.dotsEl.carousel = this;

            this.on("resize", () => this.layoutSlides());
            this.on("mouseenter", () => this.requestPaint());
            this.on("mouseleave", () => this.requestPaint());
        }

        onload() {
            super.onload();
            /* The slides go in the track */
            for (const child of this.getChildren()) {
                if (child !== this.track && child !== this.prevButton && child !== this.nextButton
                    && child !== this.dotsEl) {
                    child.removeFromParent();
                    child.style.flexShrink = 0;
                    this.track.add(child);
                }
            }
            if (!this.track.getParent()) {
                this.add(this.track);
                this.add(this.prevButton);
                this.add(this.nextButton);
                this.add(this.dotsEl);
            }
            requestAnimationFrame(() => this.layoutSlides());
        }

        slides() {
            return this.track.getChildren();
        }

        count() {
            return this.slides().length;
        }

        /* Sizes the slides to the carousel (at load and on resize) */
        layoutSlides() {
            UI.Overlays.whenLaidOut(this, (d) => {
                this._w = d.width;
                this._h = d.height;
                const n = this.count();
                for (const s of this.slides()) {
                    s.style.width = d.width;
                    s.style.height = d.height;
                }
                this.track.style.width = d.width * n;
                this.track.style.height = d.height;
                this.prevButton.style.left = 12;
                this.nextButton.style.left = d.width - 34 - 12;
                this.prevButton.style.top = this.nextButton.style.top = Math.round((d.height - 34) / 2);
                this.dotsEl.style.width = n * 16;
                this.dotsEl.style.left = Math.round((d.width - n * 16) / 2);
                this.dotsEl.style.top = d.height - 30;
                this.dotsEl.style.visible = this.dots && n > 1;
                this.offset = this.index * d.width;
                this.apply();
            });
        }

        apply() {
            this.track.style.left = -Math.round(this.offset);
            this.dotsEl.requestPaint();
        }

        maxOffset() {
            return Math.max(0, (this.count() - 1) * this._w);
        }

        /* {{{ Navigation */

        goTo(i, velocity = 0) {
            const n = this.count();
            if (!n) {
                return;
            }
            if (this.loop) {
                i = (i % n + n) % n;
            } else {
                i = Math.max(0, Math.min(n - 1, i));
            }
            const changed = i != this.index;
            this._uiValues.index.value = i;
            this.velocity = velocity;
            this.settle();
            changed && this.emit("select", { index: i });
            this._restartAutoplay();
        }

        next() { this.goTo(this.index + 1); }
        prev() { this.goTo(this.index - 1); }

        propChanged(name, value, old, initial) {
            if (name == "index" && !initial && this._w) {
                this.settle();
            }
            if (name == "autoplay") {
                this._restartAutoplay();
            }
        }

        /* A spring (slightly under-damped) from where it is, at its speed, to the slide */
        settle() {
            if (this._anim) {
                return;
            }
            this._anim = true;
            let last = Date.now();
            const step = () => {
                if (this._dragging) {
                    this._anim = false;
                    return;
                }
                const now = Date.now();
                const dt = Math.min(0.032, (now - last) / 1000);
                last = now;
                const target = this.index * this._w;
                const k = 210, c = 26;
                this.velocity += (-k * (this.offset - target) - c * this.velocity) * dt;
                this.offset += this.velocity * dt;
                if (Math.abs(this.offset - target) < 0.4 && Math.abs(this.velocity) < 8) {
                    this.offset = target;
                    this.velocity = 0;
                    this._anim = false;
                    this.apply();
                    return;
                }
                this.apply();
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        }

        /* }}} */
        /* {{{ Drag */

        onPointerDown(e) {
            this._dragging = true;
            this._start = this.offset;
            this._samples = [{ t: Date.now(), x: 0 }];
            this.velocity = 0;
            this.style.cursor = "grabbing";
        }

        onPointerMove(dx, dy, e) {
            let o = this._start - dx;
            /* The ends stretch (rubber band), unless it loops */
            const max = this.maxOffset();
            if (o < 0) {
                o = -this._rubber(-o);
            } else if (o > max) {
                o = max + this._rubber(o - max);
            }
            this.offset = o;
            const now = Date.now();
            this._samples.push({ t: now, x: dx });
            while (this._samples.length > 2 && now - this._samples[0].t > 100) {
                this._samples.shift();
            }
            this.apply();
        }

        _rubber(d) {
            const w = this._w || 1;
            return (1 - 1 / (d * 0.55 / w + 1)) * w;
        }

        onPointerUp(dx, dy, e) {
            this._dragging = false;
            this.style.cursor = "grab";
            /* The speed of the last 100 ms (pixels / s, in offset units) : a
               pointer that rested before it was released has no speed */
            const now = Date.now();
            this._samples.push({ t: now, x: dx });
            while (this._samples.length > 2 && now - this._samples[0].t > 100) {
                this._samples.shift();
            }
            const a = this._samples[0], b = this._samples[this._samples.length - 1];
            const dt = Math.max(1, b.t - a.t) / 1000;
            const v = -(b.x - a.x) / dt;
            const w = this._w || 1;
            const from = this._start / w;
            let i = Math.round(this.offset / w);
            /* A flick goes to the next slide, even when it moved little */
            if (Math.abs(v) > 300) {
                i = v > 0 ? Math.floor(this.offset / w) + 1 : Math.ceil(this.offset / w) - 1;
            }
            /* One slide at a time from where the drag started */
            i = Math.max(Math.round(from) - 1, Math.min(Math.round(from) + 1, i));
            const n = this.count();
            if (this.loop && (i < 0 || i >= n)) {
                /* Past an end : back to the other end (no clones) */
                i = Math.max(0, Math.min(n - 1, i));
            }
            this.goTo(i, v);
        }

        onPress() {}

        onKeyDown(e) {
            if (e.keyCode == 37) {
                this.prev();
            } else if (e.keyCode == 39) {
                this.next();
            } else if (e.keyCode == 36) {
                this.goTo(0);
            } else if (e.keyCode == 35) {
                this.goTo(this.count() - 1);
            } else {
                super.onKeyDown(e);
            }
        }

        /* }}} */
        /* {{{ Autoplay : scheduled from paint(), so it stops when the carousel isn't displayed */

        _restartAutoplay() {
            clearTimeout(this._timer);
            this._timer = null;
            this.requestPaint();
        }

        _scheduleAutoplay() {
            if (!this.autoplay || this._timer || this._dragging || this.hovered) {
                return;
            }
            this._timer = setTimeout(() => {
                this._timer = null;
                if (this.hovered || this._dragging) {
                    this.requestPaint();
                    return;
                }
                const n = this.count();
                this.goTo(this.loop || this.index < n - 1 ? this.index + 1 : 0);
            }, this.autoplay);
        }

        /* }}} */

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.muted;
            ctx.fillRect(0, 0, w, h);

            /* The arrows show on hover */
            const shown = this.arrows && this.count() > 1 ? this.tween("arrows", this.hovered ? 1 : 0, 160) : 0;
            const n = this.count();
            this.prevButton.style.opacity = shown * (this.loop || this.index > 0 ? 1 : 0.35);
            this.nextButton.style.opacity = shown * (this.loop || this.index < n - 1 ? 1 : 0.35);
            this.prevButton.style.visible = shown > 0.01;
            this.nextButton.style.visible = shown > 0.01;

            this._scheduleAutoplay();
            this.paintFocusRing(ctx, w, h, 0);
        }
    }

    UI.define("carousel", Carousel);
})();
