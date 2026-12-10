/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-context-menu items='[{"label": "Copy", "shortcut": "Ctrl+C"}, "-", ...]'>
        ... the area : a right click in it opens the menu at the pointer
    </ui-context-menu>
    Events : select { item, value }, open, close. Method : openAt(x, y).

    UI.contextMenu(el, items, { onSelect }) does the same on any element ;
    |items| can be a function of the event (a menu for what was clicked).
    The items are the ones of UI.menu() (see dropdown-menu.js).
*/
(function() {
    UI.contextMenu = function(el, items, options = {}) {
        let handle = null;
        const open = (x, y, e) => {
            handle && handle.close();
            const list = typeof items == "function" ? items(e) : items;
            if (!list || !list.length) {
                return null;
            }
            /* Like a native menu : its corner at the pointer */
            handle = UI.menu({ x, y }, list, {
                side: "bottom", align: "start", gap: 2,
                onSelect: options.onSelect, onClose: options.onClose
            });
            options.onOpen && options.onOpen(handle);
            return handle;
        };
        el.on("mousedown", (e) => {
            if (e.which == 3) {
                open(e.x, e.y, e);
            }
        });
        return { open, close: () => handle && handle.close() };
    };

    class ContextMenu extends UI.Component {
        static get props() {
            return {
                items: { type: Array, default: [] }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this._menu = UI.contextMenu(this, () => this.items, {
                onSelect: (item) => this.emit("select", { item, value: item.value === undefined ? item.label : item.value }),
                onOpen: () => this.emit("open", {}),
                onClose: (reason) => this.emit("close", { reason })
            });
        }

        /* Opens it at a point of the window */
        openAt(x, y) {
            return this._menu.open(x, y, null);
        }

        close() {
            this._menu.close();
        }
    }

    UI.define("context-menu", ContextMenu);
})();
