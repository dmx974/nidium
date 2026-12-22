/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-scroll-area style="height: 200px"> ...content... </ui-scroll-area>

    The content scrolls with the wheel (smoothly, with inertia), an overlay
    scrollbar shows while it moves and can be dragged.

    scrollTo(y, { smooth }), scrollToBottom({ smooth }), scrollBy(dy),
    scrollPosition (read only), maxScroll, stick-to-bottom="true" (chat-style :
    the view follows the content while it is at the bottom)
    Events : scroll { top }

    UI.Scroller (used by <ui-virtual-list> too) : the smooth scrolling of an
    element. The element is scrollableY for nidium to send the wheel events,
    but the position is the one of the animation, not the one of the engine.
*/
(function() {
    const Elements = require("Elements");
    const s_ShadowRoot = require("../../Symbols.js").ElementShadowRoot;

    class Scroller {
        // The native wheel is normalized once in UIInterface. By default a
        // downward notch gives positive relY, moving rows up and the thumb down.
        static invert = false;
        // The layout counts in floats: from 2^24 points on, a box is no longer where nor as big as it's asked
        // (8 points off at 120 million, a list of a million rows). What is longer than this is scrolled by a
        // viewport of this length, which has both ends of it and stays in its middle in between.
        static LONGEST = 131072;

        constructor(viewport, onScroll) {
            this.viewport = viewport;
            this.onScroll = onScroll;
            this.pos = 0;
            this.target = 0;
            this.time = 0;
            this.raf = false;
            this.page = 1;
            this.invert = false;
            viewport.scrollableY = true;
            viewport.uiScroller = this;
            viewport.on("scroll", e => this.wheel(e));
        }

        wheel(e) {
            // CanvasHandler applies the native step *after* listeners run.
            // Smooth scroll owns that step, including over the overlay bar.
            e.preventDefault?.();
            if (this.max <= 0) {
                /* Nothing to scroll here : it's for the area around, if any */
                for (let node = this.viewport.getParent(); node; node = node.getParent()) {
                    if (node.uiScroller) {
                        node.uiScroller.wheel(e);
                        return;
                    }
                }
            }
            this.by(this.invert || Scroller.invert ? -e.relY : e.relY);
        }

        get max() {
            const d = this.viewport.getDimensions();
            return Math.max(0, (this.content || this.viewport.innerHeight) - d.height);
        }

        /* What the viewport is given for a content of this length, and for this position in it */
        static nativeLength(length) {
            return Math.min(length, Scroller.LONGEST);
        }

        nativeTop(pos) {
            const top = Math.round(pos), half = Scroller.LONGEST / 2;
            if (!(this.content > Scroller.LONGEST) || top < half) {
                return top;
            }
            return Math.max(half, top - (this.content - Scroller.LONGEST));
        }

        clamp(v) {
            return Math.min(Math.max(0, v), this.max);
        }

        by(dy) {
            this.to(this.target + dy);
        }

        to(y, animate = true) {
            this.target = this.clamp(y);
            this.viewport.scrollTop = this.nativeTop(this.pos);
            if (!animate) {
                this.pos = this.target;
                this.apply();
                return;
            }
            this.start();
        }

        start() {
            if (this.raf) {
                return;
            }
            this.raf = true;
            this.time = Date.now();
            requestAnimationFrame(() => this.step());
        }

        step() {
            this.raf = false;
            const now = Date.now();
            const dt = Math.min(64, now - this.time);
            this.time = now;
            /* Exponential approach : fast at first, slows down while arriving */
            this.pos += (this.target - this.pos) * (1 - Math.exp(-dt / 70));
            if (Math.abs(this.target - this.pos) < 0.5) {
                this.pos = this.target;
            }
            this.apply();
            if (this.pos !== this.target) {
                this.raf = true;
                requestAnimationFrame(() => this.step());
            }
        }

        apply() {
            this.viewport.scrollTop = this.nativeTop(this.pos);
            this.onScroll && this.onScroll(this.pos);
        }
    }
    UI.Scroller = Scroller;

    /* The overlay scrollbar : a child above the content */
    class ScrollBar extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.top = 0;
            this.style.width = 12;
            this.style.height = "100%";
            this.owner = null;
            this.scrollableY = true;
            this.touchAction = "none";
            this.on("scroll", e => this.owner?.scroller?.wheel(e));
            this._thumb = { y: 0, h: 0 };
        }

        /* On the right edge of its parent : the width is known after the layout */
        syncEdge() {
            const parent = this.getParent();
            const pw = parent && parent.getDimensions().width;
            if (pw && !isNaN(pw) && pw !== this._pw) {
                this._pw = pw;
                this.style.left = pw - 12;
            }
        }

        onload() {
            super.onload();
            setTimeout(() => this.syncEdge(), 0);
            const parent = this.getParent();
            parent && parent.on("resize", () => this.syncEdge());
        }

        /* The thumb in the bar : { y, h } or null when nothing scrolls */
        thumb() {
            const o = this.owner;
            const h = this.getDimensions().height;
            if (!o || !o.maxScroll || !h) {
                return null;
            }
            const total = h + o.maxScroll;
            const th = Math.max(28, h * h / total);
            return { y: (h - th) * o.scroller.pos / o.maxScroll, h: th };
        }

        onPointerDown(e) {
            const th = this.thumb();
            if (!th) {
                return;
            }
            if (e.layerY < th.y || e.layerY > th.y + th.h) {
                /* The track : a page */
                this.owner.scroller.by((e.layerY < th.y ? -1 : 1) * this.getDimensions().height * 0.9);
                this._start = null;
                return;
            }
            this._start = this.owner.scroller.pos;
        }

        onPointerMove(dx, dy) {
            const th = this.thumb();
            if (this._start == null || !th) {
                return;
            }
            const h = this.getDimensions().height;
            this.owner.scroller.to(this._start + dy * this.owner.maxScroll / (h - th.h), false);
        }

        paint(ctx, w, h) {
            this.syncEdge();
            const th = this.thumb();
            const o = this.owner;
            if (!th) {
                return;
            }
            const active = this.hovered || this.pressed || Date.now() - o._lastScroll < 900;
            const a = this.tween("a", active ? 1 : 0, active ? 100 : 400);
            if (active || a > 0) {
                /* Repaint once the delay is over, to fade out */
                if (!this.hovered && !this.pressed) {
                    clearTimeout(this._fade);
                    this._fade = setTimeout(() => this.requestPaint(), Math.max(0, 920 - (Date.now() - o._lastScroll)));
                }
            }
            if (a <= 0) {
                return;
            }
            const grow = this.tween("grow", this.hovered || this.pressed ? 1 : 0, 120);
            const tw = 4 + grow * 3;
            ctx.globalAlpha = a * (this.pressed ? 0.9 : 0.6);
            ctx.fillStyle = UI.theme.mutedForeground;
            ctx.fillRect(w - tw - 3, th.y + 2, tw, th.h - 4, tw / 2);
            ctx.globalAlpha = 1;
        }
    }

    class ScrollArea extends UI.Component {
        static get props() {
            return {
                stickToBottom: { type: Boolean },
                invert: { type: Boolean, default: false }
            };
        }
        propChanged(name, value) {
            if (name === "invert" && this.scroller) {
                this.scroller.invert = Boolean(value);
            }
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.overflow = false;
            this.style.flexDirection = "row";
            /* In a column it shrinks to the room it has (and scrolls) instead of taking the height of its content */
            this.style.flexShrink = 1;
            this.style.minHeight = 0;
            this._lastScroll = 0;

            this.viewport = new Elements.element({});
            this.viewport.style.flexGrow = 1;
            this.viewport.style.flexShrink = 1;
            this.viewport.style.flexDirection = "column";
            this.viewport.overflow = false;
            this.add(this.viewport);

            this.bar = new ScrollBar({});
            this.bar.owner = this;
            this.add(this.bar);

            this.viewport.on("change", (e) => {
                (e.property == "contentHeight" || e.property == "height") && this._contentChanged();
            });
            this._stuck = true;
            this.scroller = new Scroller(this.viewport, (pos) => {
                this._lastScroll = Date.now();
                this._stuck = this.scroller.target >= this.scroller.max - 4;
                this.bar.requestPaint();
                UI.contentMoved(this.viewport);
                this.emit("scroll", { top: pos });
            });
            this.scroller.invert = Boolean(this.invert);
        }

        /* The children go in the viewport */
        createTree(children) {
            /* In the shadow root the element is in (an application, a component) */
            NML.CreateTree(children, this.viewport, this.shadowRoot || this[s_ShadowRoot]);
        }

        get maxScroll() {
            return this.scroller.max;
        }

        get scrollPosition() {
            return this.scroller.pos;
        }

        /*
            scrollTo(y, { smooth }) : smooth by default (a boolean works too).
            The layout of what was just added is waited for : the target is
            computed again once it is done.
        */
        scrollTo(y, options = {}) {
            const smooth = typeof options == "boolean" ? options : options.smooth !== false;
            this.scroller.to(y, smooth);
            this.afterLayout(() => this.scroller.to(y, smooth));
        }

        /* The end of the content, once the layout of the last children is done */
        scrollToBottom(options = {}) {
            const smooth = typeof options == "boolean" ? options : options.smooth !== false;
            this._stuck = true;
            this.scroller.to(this.scroller.max, smooth);
            this.afterLayout(() => this.scroller.to(this.scroller.max, smooth));
        }

        afterLayout(fn) {
            clearTimeout(this._layoutTimer);
            this._layoutTimer = setTimeout(fn, 40);
        }

        /* Chat-style : the content grows while the view is at the bottom, the view follows */
        _contentChanged() {
            /* The content got shorter (a filter, a conversation closed): stay inside it */
            if (this.scroller.target > this.scroller.max) {
                this.scroller.to(this.scroller.max, false);
            }
            if (this.stickToBottom && this._stuck) {
                this.scroller.to(this.scroller.max, true);
            }
            this.bar.requestPaint();
        }

        scrollBy(dy) {
            this.scroller.by(dy);
        }

        paint() {}
    }

    UI.define("scroll-bar", ScrollBar);
    UI.define("scroll-area", ScrollArea);
})();
