/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    UI.sheet({ side, title, description, body, actions, size, dismissible })
        side : right (default), left, top, bottom ; size : its width (or height)
        Returns { panel, close(value), result } like UI.dialog().

    <ui-sheet side="right" title="Settings" size="380">... the body</ui-sheet>
    Methods : open(), close(). Events : open, close { value }. Prop actions : the footer buttons.

    A panel sliding from a side of the window over a dimmed backdrop (it
    decelerates like a thrown panel, and leaves faster than it came).
*/
(function() {
    const Elements = require("Elements");
    const { ElementShadowRoot } = require("../../Symbols.js");
    const O = UI.Overlays;
    const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);

    UI.sheet = function(options = {}) {
        const side = options.side || "right";
        const vertical = side == "top" || side == "bottom";
        const dismissible = options.dismissible !== false;
        const backdrop = O.backdrop();
        const panel = new O.Surface({});
        const s = panel.style;
        /* Where it is once open, and when it's out of the window */
        const rest = { left: 0, top: 0 }, away = { left: 0, top: 0 };
        let body = options.body, shown = 0;

        /* Its place and its size in the window, which can change while it's open (a phone that turns) */
        const fit = () => {
            const win = O.windowSize();
            /* What the system covers of the edges it touches (a phone whose application draws there : zeros otherwise) */
            const covered = Object.assign({ top: 0, right: 0, bottom: 0, left: 0 }, window.safeAreaInsets);
            const insets = {
                top: side == "bottom" ? 0 : covered.top, right: side == "left" ? 0 : covered.right,
                bottom: side == "top" ? 0 : covered.bottom, left: side == "right" ? 0 : covered.left
            };
            /* What it asks for is what it shows, and it's never larger than the window */
            const size = Math.min((options.size || (vertical ? Math.round(win.height * 0.4) : 380)) + insets[side],
                                  vertical ? win.height : win.width);
            panel.cardWidth = vertical ? win.width : size;
            panel.insets = insets;
            s.paddingLeft = panel.padding + insets.left;
            s.paddingRight = panel.padding + insets.right;
            s.paddingBottom = panel.padding + insets.bottom;
            s.width = vertical ? win.width : size;
            s.height = vertical ? size : win.height;
            rest.left = side == "right" ? win.width - size : 0;
            rest.top = side == "bottom" ? win.height - size : 0;
            away.left = side == "right" ? win.width : side == "left" ? -size : 0;
            away.top = side == "bottom" ? win.height : side == "top" ? -size : 0;
            panel.measure();
            if (typeof options.body == "string") {
                body.style.height = UI.wrapText(options.body, panel.cardWidth - insets.left - insets.right - 48, { fontSize: 14 }).length * 21;
            }
            slide(shown);
            panel.requestPaint();
        };

        const slide = (p) => {
            shown = p;
            s.left = Math.round(away.left + (rest.left - away.left) * p);
            s.top = Math.round(away.top + (rest.top - away.top) * p);
        };

        panel.radius = 0;
        panel.closable = dismissible;
        panel.title = options.title || "";
        panel.description = options.description || "";
        s.position = "absolute";
        if (typeof body == "string") {
            body = O.textBody(body);
        }
        fit();
        if (body) {
            body.style.flexGrow = 1;
            panel.add(body);
        }

        let value = null, resolve;
        const result = new Promise((r) => { resolve = r; });

        if (options.actions && options.actions.length) {
            const a = O.actionsRow(options.actions, (action) => {
                if (action.onPress && action.onPress(action) === false) {
                    return;
                }
                close(action.value === undefined ? action.label : action.value);
            });
            panel.add(a.row);
        }
        backdrop.add(panel);

        let anim = null;
        const entry = O.open(backdrop, {
            inside: panel, modal: true, trapFocus: true,
            closeOnEscape: dismissible, closeOnOutside: dismissible,
            onResize: fit,
            onClose: () => {
                anim && anim.stop();
                const from = backdrop.style.opacity;
                const start = shown;
                O.animate(200, UI.ease.inOut, (p) => {
                    backdrop.style.opacity = from * (1 - p);
                    slide(start * (1 - p));
                }, () => backdrop.getParent() && backdrop.removeFromParent());
                options.onClose && options.onClose(value);
                resolve(value);
            }
        });

        const close = (v = null) => {
            value = v;
            entry.close("close");
        };
        panel.onCloseButton = () => close(null);

        anim = O.animate(380, easeOutQuint, (p) => {
            backdrop.style.opacity = Math.min(1, p * 1.5);
            slide(p);
        });

        setTimeout(() => {
            if (!entry.closed) {
                const first = O.focusablesIn(panel).filter(el => el !== panel.closeButton)[0];
                first && UI.focus(first);
            }
        }, 0);

        return { panel, backdrop, close, result, entry };
    };

    class Sheet extends UI.Component {
        static get props() {
            return {
                side:        { type: String, default: "right" },
                title:       { type: String },
                description: { type: String },
                size:        { type: Number, default: 0 },
                dismissible: { type: Boolean, default: true },
                /* [{ label, variant, value }]: the buttons of the footer; the one pressed is the value of the close event */
                actions:     { type: Array, default: [] }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.width = 0;
            this.style.height = 0;
            this.style.visible = false;
            this._handle = null;
            this._body = null;
        }

        /* The children of the tag are the body of the sheet: created in a detached column (it comes with open()),
           so the n-for, n-if and bindings of a template keep their place */
        createTree(children) {
            this._body = Elements.Create("element", {}, this[ElementShadowRoot]);
            this._body.style.flexDirection = "column";
            this._body.style.gap = 12;
            return this._body.createTree(children);
        }

        onload() {
            super.onload();
            this._takeBody();
        }

        _takeBody() {
            const children = this.getChildren();
            if (children.length && !this._body) {
                this._body = new Elements.element({});
                this._body.style.flexDirection = "column";
                this._body.style.gap = 12;
            }
            for (const child of children) {
                child.removeFromParent();
                this._body.add(child);
            }
            return this._body;
        }

        get isOpen() {
            return !!(this._handle && !this._handle.entry.closed);
        }

        open() {
            if (this.isOpen) {
                return;
            }
            const body = this._takeBody();
            this._handle = UI.sheet({
                side: this.side, title: this.title, description: this.description,
                size: this.size || undefined, dismissible: this.dismissible, body,
                actions: this.actions.length ? this.actions : undefined,
                onClose: (value) => {
                    body && body.getParent() && body.removeFromParent();
                    this.emit("close", { value });
                }
            });
            this.emit("open", {});
        }

        close(value = null) {
            this._handle && this._handle.close(value);
        }
    }

    UI.define("sheet", Sheet);
})();
