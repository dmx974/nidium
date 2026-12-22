/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The floating things of the kit, and the popover.

    UI.Overlays : what every overlay (popover, menu, dialog, sheet, toast,
    command palette, tooltip) uses :
        host()              the element they are added to : UI.layer()
                            (children are placed in window coordinates)
        open(el, options)   adds |el| and stacks it : the topmost one closes on
                            Escape and on a click outside it ; returns an entry
                            with close(reason)
        place(anchor, w, h, { side, align, gap })
                            where a panel of w x h goes next to |anchor| (an
                            element, a rect or a point { x, y }), flipped and
                            kept in the window
        animate(ms, ease, step, done), whenLaidOut(el, fn)

    UI.popover(anchor, content, { side, align, gap, width, onClose })
        shows |content| (an element) in a card next to |anchor|, returns
        { panel, close(), get isOpen }

    <ui-popover side="bottom" align="start">
        <ui-button>Open</ui-button>        the first child is the trigger
        <section>...</section>              the others are the content
    </ui-popover>
    Methods : open(), close(), toggle(). Events : open, close.
*/
(function() {
    const Elements = require("Elements");
    const O = UI.Overlays = {};

    /* {{{ Host */

    /* The one overlay root of the kit (UI.layer() : above everything, the mouse
       goes through it to what is under it, only its children get it) */
    O.host = function() {
        return UI.layer();
    };

    O.windowSize = function() {
        return { width: window.innerWidth, height: window.innerHeight };
    };

    /* }}} */
    /* {{{ Animation */

    O.animate = function(ms, ease, step, done) {
        const start = Date.now();
        let stopped = false;
        const tick = () => {
            if (stopped) {
                return;
            }
            const p = ms > 0 ? Math.min(1, (Date.now() - start) / ms) : 1;
            step(ease(p), p);
            if (p < 1) {
                requestAnimationFrame(tick);
            } else if (done) {
                done();
            }
        };
        tick();
        return { stop() { stopped = true; } };
    };

    /* Calls |fn(dimensions)| once Yoga gave |el| a size (the next frame) */
    O.whenLaidOut = function(el, fn, tries = 20) {
        const d = el.getDimensions();
        if (d && d.width === d.width && d.height === d.height && (d.width > 0 || tries <= 0)) {
            fn(d);
            return;
        }
        requestAnimationFrame(() => O.whenLaidOut(el, fn, tries - 1));
    };

    /* }}} */
    /* {{{ Placement */

    function rectOf(anchor) {
        if (!anchor) {
            return { left: 0, top: 0, width: 0, height: 0 };
        }
        if (anchor.getDimensions) {
            return UI.bounds(anchor);
        }
        if ("x" in anchor) {
            return { left: anchor.x, top: anchor.y, width: 0, height: 0 };
        }
        return anchor;
    }
    O.rectOf = rectOf;

    /*
        side : top, bottom, left, right ; align : start, center, end.
        Flipped to the other side when it doesn't fit, then kept in the window.
    */
    O.place = function(anchor, w, h, { side = "bottom", align = "start", gap = 6, margin = 8 } = {}) {
        const r = rectOf(anchor);
        const win = O.windowSize();
        const vertical = side == "top" || side == "bottom";

        const at = (s) => {
            switch (s) {
                case "top":    return r.top - gap - h;
                case "bottom": return r.top + r.height + gap;
                case "left":   return r.left - gap - w;
                case "right":  return r.left + r.width + gap;
            }
            return 0;
        };
        const fits = (s, v) => vertical ? v >= margin && v + h <= win.height - margin
                                        : v >= margin && v + w <= win.width - margin;
        const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" };

        let main = at(side);
        if (!fits(side, main) && fits(opposite[side], at(opposite[side]))) {
            side = opposite[side];
            main = at(side);
        }

        let cross;
        const start = vertical ? r.left : r.top;
        const length = vertical ? r.width : r.height;
        const size = vertical ? w : h;
        if (align == "center") {
            cross = start + (length - size) / 2;
        } else if (align == "end") {
            cross = start + length - size;
        } else {
            cross = start;
        }

        let left = vertical ? cross : main;
        let top = vertical ? main : cross;
        left = Math.max(margin, Math.min(left, win.width - w - margin));
        top = Math.max(margin, Math.min(top, win.height - h - margin));

        return { left: Math.round(left), top: Math.round(top), side };
    };

    /* }}} */
    /* {{{ Stack : Escape, click outside, focus trap */

    const s_Stack = [];
    let s_Installed = false;
    let s_TrapKeyboard = false;

    function focusablesIn(root) {
        const list = [];
        (function walk(node) {
            if (node._uiFocusable && !node.disabled && node.isVisible && node.isVisible() !== false) {
                list.push(node);
            }
            for (const child of node.getChildren ? node.getChildren() : []) {
                walk(child);
            }
        })(root);
        return list;
    }
    O.focusablesIn = focusablesIn;

    function topTrap() {
        for (let i = s_Stack.length - 1; i >= 0; i--) {
            if (s_Stack[i].options.trapFocus) {
                return s_Stack[i];
            }
        }
        return null;
    }

    function install() {
        if (s_Installed) {
            return;
        }
        s_Installed = true;
        UI.install();

        /* Tab cycles in the topmost dialog */
        const baseFocusNext = UI.focusNext;
        UI.focusNext = function(direction = 1) {
            const trap = topTrap();
            if (!trap) {
                s_TrapKeyboard = false;
                return baseFocusNext(direction);
            }
            const list = focusablesIn(trap.el);
            if (!list.length) {
                return;
            }
            let i = list.indexOf(UI.focused());
            i = i < 0 ? (direction > 0 ? 0 : list.length - 1)
                      : (i + direction + list.length) % list.length;
            s_TrapKeyboard = true;
            UI.focus(list[i]);
        };
        const baseKeyboardFocus = UI.keyboardFocus;
        UI.keyboardFocus = () => s_TrapKeyboard || baseKeyboardFocus();

        /* Escape closes the topmost overlay (UI.onEscape() of base.js : once per
           event, from the keydown of the window or from onKeyDown() of the
           focused component) */
        const escape = (e) => {
            if (e._uiOverlayHandled) {
                return false;
            }
            const top = s_Stack[s_Stack.length - 1];
            if (top && top.options.closeOnEscape !== false) {
                e._uiOverlayHandled = true;
                top.close("escape");
                return true;
            }
            return false;
        };
        UI.onEscape(escape);

        /* What is open follows the window (a phone that turns, its keyboard, an edge that is dragged) */
        const follow = () => {
            for (const entry of s_Stack.slice()) {
                entry.options.onResize && entry.options.onResize();
            }
        };
        window.on("resize", follow);
        window.on("safeareachange", follow);

        document.canvas.on("mousedown", (e) => {
            s_TrapKeyboard = false;
            for (let i = s_Stack.length - 1; i >= 0; i--) {
                const entry = s_Stack[i];
                if (!entry.armed) {
                    break;
                }
                const inside = entry.options.inside || entry.el;
                if (UI.isInside(inside, e.target)
                    || (entry.options.anchor && entry.options.anchor.getParent
                        && UI.isInside(entry.options.anchor, e.target))) {
                    break;
                }
                if (entry.options.closeOnOutside === false) {
                    break;
                }
                entry.close("outside");
                if (entry.options.modal) {
                    break;
                }
            }
        });
    }

    /*
        options : anchor (a click on it isn't outside), inside (the element
        that counts as inside, default |el|), modal, trapFocus, closeOnEscape,
        closeOnOutside, restoreFocus (default true), onClose(reason) (removes
        the element : the default removes it at once), onResize() (the window
        has another size, or the system covers another part of it)
    */
    O.open = function(el, options = {}) {
        install();
        const entry = {
            el, options, armed: false, closed: false,
            previousFocus: UI.focused(),
            close(reason = "close") {
                if (entry.closed) {
                    return;
                }
                entry.closed = true;
                const i = s_Stack.indexOf(entry);
                i >= 0 && s_Stack.splice(i, 1);
                if (options.restoreFocus !== false) {
                    const f = UI.focused();
                    if (!f || UI.isInside(el, f)) {
                        const prev = entry.previousFocus;
                        UI.focus(prev && prev.getParent && prev.getParent() ? prev : null);
                    }
                }
                if (options.onClose) {
                    options.onClose(reason);
                } else {
                    el.getParent() && el.removeFromParent();
                }
            }
        };
        O.host().add(el);
        s_Stack.push(entry);
        /* The click that opened it isn't a click outside */
        setTimeout(() => { entry.armed = true; }, 0);
        return entry;
    };

    O.stack = () => s_Stack.slice();

    O.closeAll = function() {
        for (const entry of s_Stack.slice().reverse()) {
            entry.close("close");
        }
    };

    /* }}} */
    /* {{{ Painting helpers */

    /* A card : shadow, background, border */
    O.paintCard = function(ctx, w, h, { radius = UI.theme.radius + 2, background = UI.theme.popover,
                                        shadow = 24, alpha = 1 } = {}) {
        const t = UI.theme;
        ctx.save();
        ctx.globalAlpha = alpha;
        if (shadow) {
            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = shadow;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = Math.round(shadow / 3);
        }
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, w, h, radius);
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 1;
        ctx.strokeStyle = t.border;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1, radius);
        ctx.restore();
    };

    /* Fades and slides |el| in (from |side|) : the panels of the popovers and menus */
    O.reveal = function(el, side, ms = 160) {
        const dx = side == "left" ? 6 : side == "right" ? -6 : 0;
        const dy = side == "top" ? 6 : side == "bottom" ? -6 : 0;
        const left = el.style.left, top = el.style.top;
        return O.animate(ms, UI.ease.out, (p) => {
            el.style.opacity = p;
            el.style.left = Math.round(left + dx * (1 - p));
            el.style.top = Math.round(top + dy * (1 - p));
        });
    };

    /* Fades |el| out and removes it : |done| runs just before (its children are still in the tree) */
    O.dismiss = function(el, ms = 110, done) {
        const from = el.style.opacity === undefined ? 1 : el.style.opacity;
        return O.animate(ms, UI.ease.linear, (p) => {
            el.style.opacity = from * (1 - p);
        }, () => {
            done && done();
            el.getParent() && el.removeFromParent();
        });
    };

    /* Next to its anchor again, once the window that changed is laid out */
    O.follow = function(panel, anchor, options, stop) {
        clearTimeout(panel._followTimer);
        panel._followTimer = setTimeout(() => {
            const d = panel.getDimensions();
            if (!panel.getParent() || !(d.width > 0)) {
                return;
            }
            stop();
            const pos = O.place(anchor, d.width, d.height, options);
            panel.style.left = pos.left;
            panel.style.top = pos.top;
            panel.style.opacity = 1;
        }, 32);
    };

    /* }}} */
    /* {{{ Popover */

    class PopoverPanel extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.coating = 40;
            const s = this.style;
            s.position = "absolute";
            s.flexDirection = "column";
            s.paddingLeft = s.paddingRight = 16;
            s.paddingTop = s.paddingBottom = 14;
            s.gap = 10;
            s.opacity = 0;
            s.left = -10000;
            s.top = -10000;
        }

        paint(ctx, w, h) {
            O.paintCard(ctx, w, h);
        }
    }
    UI.define("popover-panel", PopoverPanel);

    UI.popover = function(anchor, content, options = {}) {
        const panel = new PopoverPanel({});
        if (options.width) {
            panel.style.width = options.width;
        }
        if (options.padding !== undefined) {
            const p = options.padding;
            Object.assign(panel.style, { paddingLeft: p, paddingRight: p, paddingTop: p, paddingBottom: p });
        }
        if (content) {
            /* Still in the panel of a popover that fades out */
            content.getParent() && content.removeFromParent();
            panel.add(content);
        }

        let anim = null;
        const entry = O.open(panel, {
            anchor: anchor && anchor.getParent ? anchor : null,
            restoreFocus: options.restoreFocus,
            onResize: () => O.follow(panel, anchor, options, () => anim && anim.stop()),
            onClose: (reason) => {
                anim && anim.stop();
                O.dismiss(panel, 110, () => {
                    /* The content can be shown again */
                    content && content.getParent() === panel && content.removeFromParent();
                });
                options.onClose && options.onClose(reason);
            }
        });

        O.whenLaidOut(panel, (d) => {
            if (entry.closed) {
                return;
            }
            const pos = O.place(anchor, d.width, d.height, options);
            panel.style.left = pos.left;
            panel.style.top = pos.top;
            panel.side = pos.side;
            anim = O.reveal(panel, pos.side);
            options.onShow && options.onShow(panel, pos);
        });

        return {
            panel,
            entry,
            close: () => entry.close("close"),
            get isOpen() { return !entry.closed; }
        };
    };

    class Popover extends UI.Component {
        static get props() {
            return {
                side:  { type: String, default: "bottom" },
                align: { type: String, default: "start" },
                panelWidth: { type: Number, default: 0 }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            this._handle = null;
            this._content = null;

            /* A click on the trigger (the first child) toggles it */
            this.on("mouseup", (e) => {
                if (e.which == 3) {
                    return;
                }
                const trigger = this.getChildren()[0];
                if (trigger && UI.isInside(trigger, e.target) && !(trigger.disabled)) {
                    this.toggle();
                }
            });
        }

        onload() {
            super.onload();
            this._takeContent();
        }

        /* The first one is the trigger, the others are created in the content : their bindings go on there */
        createTree(children) {
            const isElement = (n) => n.type != "comment" && (n.type != "textNode" || n.text.trim());
            const first = children.findIndex(isElement), rest = children.slice(first + 1);

            if (first < 0 || !rest.some(isElement)) {
                return super.createTree(children);
            }
            this._content = UI.bodyOf(this, 10);
            super.createTree(children.slice(0, first + 1));
            return this._content.createTree(rest);
        }

        /* The children but the first become the content of the panel */
        _takeContent() {
            const children = this.getChildren().slice(1);
            if (!children.length) {
                return this._content;
            }
            if (!this._content) {
                this._content = UI.bodyOf(this, 10);
            }
            for (const child of children) {
                child.removeFromParent();
                this._content.add(child);
            }
            return this._content;
        }

        get isOpen() {
            return !!(this._handle && this._handle.isOpen);
        }

        open() {
            if (this.isOpen) {
                return;
            }
            const trigger = this.getChildren()[0] || this;
            this._handle = UI.popover(trigger, this._takeContent(), {
                side: this.side, align: this.align, width: this.panelWidth || undefined,
                onClose: (reason) => this.emit("close", { reason })
            });
            this.emit("open", {});
        }

        close() {
            this._handle && this._handle.close();
        }

        toggle() {
            this.isOpen ? this.close() : this.open();
        }
    }

    UI.define("popover", Popover);
})();
