/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-combobox placeholder="Country" options='["France", "Japan"]'></ui-combobox>

    An input with the options that contain what is typed (the ones that
    start with it first, the match in bold). Up/Down move in the list (and
    open it), Enter chooses, Escape closes, the chevron opens the whole list.
    options : strings or { value, label }, also <option> children.
    Events  : input { value } (typed), select { value, label }
*/
(function() {
    class Combobox extends UI.Input {
        static get props() {
            return {
                options: { type: Array },
                emptyText: { type: String, default: "No results" }
            };
        }

        constructor(attributes) {
            super(attributes);
            this._childOptions = [];
        }

        createTree(children) {
            return UI.Select.prototype.createTree.call(this, children);
        }

        get allItems() {
            return UI.normalizeOptions(this.options && this.options.length ? this.options : this._childOptions);
        }

        filtered(query) {
            const q = query.trim().toLowerCase();
            const all = this.allItems;
            if (!q) return all;
            const starts = [], contains = [];
            for (const item of all) {
                const l = item.label.toLowerCase();
                if (l.startsWith(q)) starts.push(item);
                else if (l.includes(q)) contains.push(item);
            }
            return starts.concat(contains);
        }

        extraAdornments() { return ["toggle"]; }

        adornmentIcon(which) {
            return which == "toggle" ? (this.isOpen ? "ion-chevron-up" : "ion-chevron-down")
                                     : super.adornmentIcon(which);
        }

        onAdornment(which) {
            if (which == "toggle") {
                this.isOpen ? this.close() : this.open(true);
            } else {
                super.onAdornment(which);
            }
        }

        get isOpen() { return !!(this._list && this._list.isOpen); }

        /* |all| : every option, not only the ones matching the text */
        open(all = false) {
            if (this.disabled || this.readonly) return;
            if (!this._list) {
                this._list = new UI.ListPopup({});
                this._list.onChoose = (item) => {
                    this.choose(item);
                    UI.focus(this);
                };
            }
            const items = all ? this.allItems : this.filtered(this.value);
            this._list.query = all ? "" : this.value.trim();
            this._list.emptyText = this.emptyText;
            this._list.selected = this._chosen ? this._chosen.value : null;
            this._list.active = items.length && this.value.trim() ? 0 : -1;
            if (this._list.isOpen) {
                this._list.setItems(items);
            } else {
                this._list.open(this, items);
                this.emit("open", {});
            }
            this.requestPaint();
        }

        close() {
            if (!this.isOpen) return;
            this._list.close();
            this.emit("close", {});
            this.requestPaint();
        }

        choose(item) {
            this._chosen = item;
            this.close();
            this.value = item.label;
            this.selectAll();
            this.emit("select", { value: item.value, label: item.label });
        }

        _edit(value, caret) {
            super._edit(value, caret);
            this._chosen = null;
            if (this.focused) {
                this.open();
            }
        }

        onBlur() {
            if (this._list && this._list.pressed) {
                return;
            }
            this.close();
            super.onBlur();
        }

        onKeyDown(e) {
            const open = this.isOpen;
            switch (e.keyCode) {
                case 38: case 40:
                    if (!open) {
                        this.open(!this.value || !!this._chosen);
                    }
                    return this._list.step(e.keyCode == 38 ? -1 : 1);
                case 13:
                    if (open && this._list.active >= 0) {
                        return this._list.choose();
                    }
                    return super.onKeyDown(e);
                case 27:
                    if (open) {
                        return this.close();
                    }
                    return super.onKeyDown(e);
            }
            super.onKeyDown(e);
        }
    }

    UI.define("combobox", Combobox);
})();
