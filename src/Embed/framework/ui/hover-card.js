/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-hover-card side="bottom" align="start" open-delay="500" close-delay="250">
        <ui-button variant="link">@nidium</ui-button>    the first child is the trigger
        <section>...</section>                            the others are the card
    </ui-hover-card>

    A popover shown while the pointer rests on the trigger : the pointer can
    go from the trigger to the card (it stays open while either is hovered),
    and a short pause closes it. Events : open, close. Methods : open(), close().

    UI.hoverCard(trigger, content, options) does the same on any element.
*/
(function() {
    UI.hoverCard = function(trigger, content, options = {}) {
        const openDelay = options.openDelay === undefined ? 500 : options.openDelay;
        const closeDelay = options.closeDelay === undefined ? 250 : options.closeDelay;
        let handle = null, openTimer = null, closeTimer = null;
        let overTrigger = false, overCard = false;

        const cancel = () => {
            clearTimeout(openTimer);
            clearTimeout(closeTimer);
            openTimer = closeTimer = null;
        };

        const open = () => {
            cancel();
            if (handle && handle.isOpen) {
                return;
            }
            const c = typeof content == "function" ? content() : content;
            handle = UI.popover(trigger, c, {
                side: options.side || "bottom", align: options.align || "start", gap: 8,
                width: options.width, restoreFocus: false,
                onShow: (panel) => {
                    /* The card is hovered too (not interactive : it doesn't take the presses) */
                    panel._uiHover = true;
                    panel.on("mouseenter", () => { overCard = true; clearTimeout(closeTimer); });
                    panel.on("mouseleave", () => { overCard = false; maybeClose(); });
                },
                onClose: (reason) => {
                    overCard = false;
                    options.onClose && options.onClose(reason);
                }
            });
            options.onOpen && options.onOpen(handle);
        };

        const close = () => {
            cancel();
            handle && handle.close();
        };

        const maybeClose = () => {
            clearTimeout(closeTimer);
            closeTimer = setTimeout(() => {
                if (!overTrigger && !overCard) {
                    close();
                }
            }, closeDelay);
        };

        trigger._uiHover = true;
        Promise.resolve().then(() => { trigger._uiHover = true; });
        trigger.on("mouseenter", () => {
            overTrigger = true;
            clearTimeout(closeTimer);
            if (!(handle && handle.isOpen) && !openTimer) {
                openTimer = setTimeout(open, openDelay);
            }
        });
        trigger.on("mouseleave", () => {
            overTrigger = false;
            clearTimeout(openTimer);
            openTimer = null;
            maybeClose();
        });

        return { open, close, get isOpen() { return !!(handle && handle.isOpen); } };
    };

    class HoverCard extends UI.Component {
        static get props() {
            return {
                side:       { type: String, default: "bottom" },
                align:      { type: String, default: "start" },
                openDelay:  { type: Number, default: 500 },
                closeDelay: { type: Number, default: 250 },
                panelWidth: { type: Number, default: 0 }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            this._content = null;
            this._card = null;
        }

        onload() {
            super.onload();
            this._takeContent();
            const trigger = this.getChildren()[0];
            if (trigger && !this._card) {
                const self = this;
                this._card = UI.hoverCard(trigger, () => this._takeContent(), {
                    get side() { return self.side; },
                    get align() { return self.align; },
                    get openDelay() { return self.openDelay; },
                    get closeDelay() { return self.closeDelay; },
                    get width() { return self.panelWidth || undefined; },
                    onOpen: () => this.emit("open", {}),
                    onClose: (reason) => this.emit("close", { reason })
                });
            }
        }

        _takeContent() {
            const Elements = require("Elements");
            const children = this.getChildren().slice(1);
            if (children.length && !this._content) {
                this._content = new Elements.element({});
                this._content.style.flexDirection = "column";
                this._content.style.gap = 8;
            }
            for (const child of children) {
                child.removeFromParent();
                this._content.add(child);
            }
            return this._content;
        }

        get isOpen() { return !!(this._card && this._card.isOpen); }
        open() { this._card && this._card.open(); }
        close() { this._card && this._card.close(); }
    }

    UI.define("hover-card", HoverCard);
})();
