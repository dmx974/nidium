/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    UI.dialog({ title, description, body, actions, width, dismissible })
        body    : an element (or a text)
        actions : [{ label, variant, value, icon }] : the buttons, right aligned
                  (the last one gets the focus)
        Returns { card, close(value), result } : |result| is a Promise of the
        value of the action pressed (null when dismissed).

    <ui-dialog id="d" title="Edit profile" description="..." panel-width="440" open="false">
        ... the body
        <section slot="actions"><ui-button>Save</ui-button></section>
    </ui-dialog>
    Methods : open(), close(value). open="true" opens it at load.
    Events : open, close { value }.

    A dimmed backdrop fades in and the card comes with a spring. Escape, a
    click on the backdrop or the close button dismiss it (unless
    dismissible="false"), Tab and Shift+Tab cycle in it.

    UI.Overlays.Surface : the card (title, description, close button), also
    used by the sheets.
*/
(function() {
    const Elements = require("Elements");
    const O = UI.Overlays;

    const titleFont = (size = 17) => ({ fontSize: size, fontFamily: UI.theme.fontFamilyStrong });
    const descFont = () => ({ fontSize: 13, fontFamily: UI.theme.fontFamily });

    /* {{{ Surface : a card with its header painted, the body as children */

    class Surface extends UI.Component {
        static get props() {
            return {
                title:       { type: String, layout: true },
                description: { type: String, layout: true },
                closable:    { type: Boolean, default: true }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.coating = 60;
            this.radius = UI.theme.radius + 4;
            this.padding = 24;
            this.cardWidth = 440;
            /* What the system covers of a panel that touches the edges of the window (a sheet on a phone) */
            this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
            const s = this.style;
            s.flexDirection = "column";
            s.gap = 16;
            s.paddingLeft = s.paddingRight = s.paddingBottom = this.padding;

            this.closeButton = UI.create("button", { variant: "ghost", size: "icon", icon: "ion-close-round" });
            this.closeButton.style.position = "relative";
            this.closeButton.style.width = 30;
            this.closeButton.style.height = 30;
            this.closeButton.on("press", () => this.onCloseButton && this.onCloseButton());
        }

        onload() {
            super.onload();
            if (this.closable && !this.closeButton.getParent()) {
                this.add(this.closeButton);
            }
        }

        headerLines() {
            const width = this.cardWidth - this.insets.left - this.insets.right - this.padding * 2 - (this.closable ? 28 : 0);
            return {
                title: this.title ? UI.wrapText(this.title, width, titleFont()) : [],
                description: this.description ? UI.wrapText(this.description, width, descFont()) : []
            };
        }

        measure() {
            /* Asked by the constructor of the component, before this one has set anything */
            if (!this.closeButton) {
                return;
            }
            const { title, description } = this.headerLines();
            let header = title.length * 24 + (description.length ? 6 + description.length * 19 : 0);
            this.style.paddingTop = this.insets.top + this.padding + header + (header ? 4 : 0);
            this.closeButton.style.left = this.cardWidth - this.insets.right - 30 - 12;
            this.closeButton.style.top = this.insets.top + 12;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            O.paintCard(ctx, w, h, { radius: this.radius, background: t.card, shadow: 40 });
            const { title, description } = this.headerLines();
            const x = this.insets.left + this.padding;
            let y = this.insets.top + this.padding;
            ctx.textBaseline = "middle";
            UI.setFont(ctx, titleFont());
            ctx.fillStyle = t.cardForeground;
            for (const line of title) {
                ctx.fillText(line, x, y + 12);
                y += 24;
            }
            y += 6;
            UI.setFont(ctx, descFont());
            ctx.fillStyle = t.mutedForeground;
            for (const line of description) {
                ctx.fillText(line, x, y + 9.5);
                y += 19;
            }
        }
    }
    UI.define("dialog-surface", Surface);
    O.Surface = Surface;

    /* A row of buttons, right aligned */
    O.actionsRow = function(actions, onAction) {
        const row = new Elements.element({});
        const s = row.style;
        s.flexDirection = "row";
        s.justifyContent = "flex-end";
        s.gap = 8;
        s.marginTop = 8;
        const buttons = actions.map((a, i) => {
            const b = UI.create("button", {
                variant: a.variant || (i == actions.length - 1 ? "default" : "outline"),
                icon: a.icon || ""
            }, a.label);
            b.on("press", () => onAction(a));
            row.add(b);
            return b;
        });
        return { row, buttons };
    };

    O.textBody = function(text) {
        const el = new Elements.element({});
        el.paint = function(ctx, w, h) {
            UI.setFont(ctx, { fontSize: 14 });
            ctx.fillStyle = UI.theme.foreground;
            ctx.textBaseline = "middle";
            UI.wrapText(text, w, { fontSize: 14 }).forEach((line, i) => ctx.fillText(line, 0, 10 + i * 21));
        };
        return el;
    };

    /* }}} */
    /* {{{ Backdrop */

    O.backdrop = function() {
        const el = new Elements.element({});
        const s = el.style;
        s.position = "absolute";
        s.left = 0;
        s.top = 0;
        /* All of the layer it's in, whatever size the window gets */
        s.width = "100%";
        s.height = "100%";
        s.backgroundColor = "rgba(0, 0, 0, 0.6)";
        s.opacity = 0;
        return el;
    };

    /* }}} */
    /* {{{ Dialog */

    UI.dialog = function(options = {}) {
        const dismissible = options.dismissible !== false;
        const backdrop = O.backdrop();
        backdrop.style.alignItems = "center";
        backdrop.style.justifyContent = "center";

        const card = new Surface({});
        card.closable = dismissible;
        card.title = options.title || "";
        card.description = options.description || "";
        card.style.opacity = 0;

        let body = options.body;
        if (typeof body == "string") {
            body = O.textBody(body);
        }
        body && card.add(body);

        /* As wide as it asks for, in the window (a phone is narrower than most dialogs) */
        const fit = () => {
            card.cardWidth = Math.min(options.width || 440, O.windowSize().width - 32);
            card.style.width = card.cardWidth;
            card.measure();
            if (typeof options.body == "string") {
                body.style.height = UI.wrapText(options.body, card.cardWidth - 48, { fontSize: 14 }).length * 21;
            }
            card.requestPaint();
        };
        fit();

        let resolve;
        const result = new Promise((r) => { resolve = r; });
        let value = null;

        let buttons = [];
        if (options.actions && options.actions.length) {
            const a = O.actionsRow(options.actions, (action) => {
                if (action.onPress && action.onPress(action) === false) {
                    return;
                }
                close(action.value === undefined ? action.label : action.value);
            });
            card.add(a.row);
            buttons = a.buttons;
        }
        backdrop.add(card);

        let anim = null;
        const entry = O.open(backdrop, {
            inside: card,
            modal: true,
            trapFocus: true,
            closeOnEscape: dismissible,
            closeOnOutside: dismissible,
            onResize: fit,
            onClose: () => {
                anim && anim.stop();
                const from = card.style.opacity;
                O.animate(140, UI.ease.out, (p) => {
                    backdrop.style.opacity = from * (1 - p);
                    card.style.opacity = from * (1 - p);
                    card.style.marginTop = Math.round(8 * p);
                }, () => {
                    backdrop.getParent() && backdrop.removeFromParent();
                });
                options.onClose && options.onClose(value);
                resolve(value);
            }
        });

        const close = (v = null) => {
            value = v;
            entry.close("close");
        };
        card.onCloseButton = () => close(null);

        /* The backdrop fades, the card comes up with a spring */
        anim = O.animate(420, UI.ease.linear, (p) => {
            backdrop.style.opacity = Math.min(1, p * 2.8);
            card.style.opacity = Math.min(1, p * 3.5);
            const s = UI.ease.spring(p);
            card.style.marginTop = Math.round(24 * (1 - s));
        });

        /* The focus : the last action (the default one), else the card */
        setTimeout(() => {
            if (entry.closed) {
                return;
            }
            const target = buttons[buttons.length - 1] || O.focusablesIn(card)[0];
            target && UI.focus(target);
        }, 0);

        return { card, backdrop, close, result, entry };
    };

    class Dialog extends UI.Component {
        static get props() {
            return {
                title:       { type: String },
                description: { type: String },
                panelWidth:  { type: Number, default: 440 },
                dismissible: { type: Boolean, default: true }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            /* Takes no room where it's declared */
            this.style.position = "relative";
            this.style.width = 0;
            this.style.height = 0;
            this.style.visible = false;
            this._handle = null;
            this._body = null;
            this._openAtLoad = attributes && (attributes.open === "true" || attributes.open === true);
        }

        /* As in <ui-sheet> : created where it stays, its bindings go on */
        createTree(children) {
            this._body = UI.bodyOf(this, 12);
            return this._body.createTree(children);
        }

        onload() {
            super.onload();
            this._takeBody();
            if (this._openAtLoad) {
                this._openAtLoad = false;
                setTimeout(() => this.open(), 0);
            }
        }

        _takeBody() {
            const children = this.getChildren();
            if (!children.length) {
                return this._body;
            }
            if (!this._body) {
                this._body = UI.bodyOf(this, 12);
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
            this._handle = UI.dialog({
                title: this.title, description: this.description, width: this.panelWidth,
                dismissible: this.dismissible, body,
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

    UI.define("dialog", Dialog);
})();
