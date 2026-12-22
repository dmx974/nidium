/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Menus : UI.menu(anchor, items, options), used by <ui-dropdown-menu>,
    <ui-context-menu> and whoever needs a menu.

    items : [
        { label: "New file", icon: "ion-document", shortcut: "Ctrl+N", value: "new",
          onSelect(item) {}, disabled, destructive, checked: true|false },
        "-",                                         a separator
        { heading: "Recent" },                       a title
        { label: "Share", items: [ ... ] }           a submenu
    ]
    anchor : an element, a rect or a point { x, y }
    options : side, align, onSelect(item), onClose(reason), minWidth

    Keyboard : Up / Down (wraps), Home / End, Enter / Space, Right opens a
    submenu, Left closes it, a letter jumps to the next item starting with it,
    Escape. The highlight slides from an item to the other.

    <ui-dropdown-menu items='[...]' side="bottom" align="start">
        <ui-button>Options</ui-button>
    </ui-dropdown-menu>
    Events : select { item, value }, open, close. Methods : open(), close().
*/
(function() {
    const O = UI.Overlays;
    const PAD = 5;
    const ITEM = 32;
    const SEPARATOR = 9;
    const HEADING = 28;

    function kind(item) {
        if (item === "-" || (item && item.separator)) {
            return "separator";
        }
        if (item && item.heading) {
            return "heading";
        }
        return "item";
    }

    const font = () => ({ fontSize: 13, fontFamily: UI.theme.fontFamily });
    const fontShortcut = () => ({ fontSize: 12, fontFamily: UI.theme.fontFamily });

    class MenuPanel extends UI.Component {
        get focusable() { return true; }
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            this.coating = 40;
            this.items = [];
            this._rows = [];
            this.active = -1;
            this.child = null;          /* the handle of the open submenu */
            this.parentMenu = null;
            this.onSelectItem = null;
            this.minWidth = 180;
            this._subTimer = null;
            this._typeahead = "";
            this.style.position = "absolute";
            this.style.left = -10000;
            this.style.top = -10000;
            this.style.opacity = 0;

            this.on("mousemove", (e) => {
                const i = this.indexAt(e.layerY);
                if (i != this.active) {
                    this.setActive(i, true);
                }
            });
            this.on("mouseleave", () => {
                if (!this.child) {
                    this.setActive(-1);
                }
            });
        }

        setItems(items) {
            this.items = items || [];
            this.layoutItems();
        }

        layoutItems() {
            let y = PAD;
            let width = this.minWidth;
            this._hasIcon = this.items.some(it => kind(it) == "item" && (it.icon || it.checked !== undefined));
            this._rows = this.items.map((item) => {
                const k = kind(item);
                const h = k == "separator" ? SEPARATOR : k == "heading" ? HEADING : ITEM;
                const row = { item, kind: k, y, h };
                y += h;
                if (k != "separator") {
                    const label = k == "heading" ? item.heading : item.label;
                    let w = 12 + (this._hasIcon ? 24 : 0) + UI.measureText(label || "", font()) + 12;
                    if (item.shortcut) {
                        w += 28 + UI.measureText(item.shortcut, fontShortcut());
                    }
                    if (item.items) {
                        w += 24;
                    }
                    width = Math.max(width, w);
                }
                return row;
            });
            this.style.width = Math.ceil(width) + PAD * 2;
            this.style.height = y + PAD;
            this.requestPaint();
        }

        indexAt(y) {
            const rows = this._rows || [];
            for (let i = 0; i < rows.length; i++) {
                if (y >= rows[i].y && y < rows[i].y + rows[i].h) {
                    return this.selectable(i) ? i : -1;
                }
            }
            return -1;
        }

        selectable(i) {
            const row = this._rows[i];
            return !!row && row.kind == "item" && !row.item.disabled;
        }

        setActive(i, fromPointer = false) {
            this.active = i;
            this.requestPaint();
            clearTimeout(this._subTimer);
            const row = this._rows[i];
            if (this.child && (!row || this.child.item !== row.item)) {
                this.child.close();
                this.child = null;
            }
            if (fromPointer && row && row.item.items && !this.child) {
                /* Opens the submenu after a short pause (moving across doesn't open it) */
                this._subTimer = setTimeout(() => this.openSub(false), 120);
            }
        }

        move(direction) {
            const n = this._rows.length;
            let i = this.active;
            for (let k = 0; k < n; k++) {
                i = i < 0 ? (direction > 0 ? 0 : n - 1) : (i + direction + n) % n;
                if (this.selectable(i)) {
                    this.setActive(i);
                    return;
                }
            }
        }

        openSub(focus) {
            const row = this._rows[this.active];
            if (!row || !row.item.items || this.child) {
                return;
            }
            const b = UI.bounds(this);
            const rect = { left: b.left, top: b.top + row.y - PAD, width: b.width, height: row.h };
            this.child = UI.menu(rect, row.item.items, {
                side: "right", align: "start", gap: 2,
                parentMenu: this,
                onSelect: (item) => this.choose(item, true)
            });
            this.child.item = row.item;
            if (!focus) {
                /* The pointer opened it : the keyboard stays here */
                UI.focus(this);
            } else {
                this.child.panel.move(1);
            }
        }

        choose(item, fromChild = false) {
            if (!item || item.disabled) {
                return;
            }
            if (!fromChild && item.items) {
                this.openSub(true);
                return;
            }
            if (!fromChild) {
                item.onSelect && item.onSelect(item);
            }
            if (this.onSelectItem) {
                this.onSelectItem(item);
            }
        }

        onPress() {
            const row = this._rows[this.active];
            row && this.choose(row.item);
        }

        onKeyDown(e) {
            switch (e.keyCode) {
                case 40: this.move(1); break;
                case 38: this.move(-1); break;
                case 36: this.active = -1; this.move(1); break;
                case 35: this.active = -1; this.move(-1); break;
                case 39: this.openSub(true); break;
                case 37:
                    if (this.parentMenu) {
                        this.handle && this.handle.close();
                    }
                    break;
                case 13:
                case 32: {
                    const row = this._rows[this.active];
                    row && this.choose(row.item);
                    break;
                }
                default:
                    if (e.keyCode >= 65 && e.keyCode <= 90 && !e.ctrlKey) {
                        this.jumpTo(String.fromCharCode(e.keyCode).toLowerCase());
                    }
            }
        }

        jumpTo(letter) {
            const n = this._rows.length;
            for (let k = 1; k <= n; k++) {
                const i = ((this.active < 0 ? -1 : this.active) + k) % n;
                const row = this._rows[i];
                if (this.selectable(i) && (row.item.label || "").toLowerCase().startsWith(letter)) {
                    this.setActive(i);
                    return;
                }
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            O.paintCard(ctx, w, h, { radius: t.radius + 2 });

            /* The highlight slides to the active item */
            const row = this._rows[this.active];
            const shown = this.tween("hl", row ? 1 : 0, 90);
            const y = this.tween("hy", row ? row.y : (this._lastY || PAD), this._lastY === undefined ? 0 : 110);
            if (row) {
                this._lastY = row.y;
            }
            if (shown > 0.01) {
                ctx.globalAlpha = shown;
                ctx.fillStyle = row && row.item.destructive ? UI.alpha(t.destructive, 0.16) : t.accent;
                ctx.fillRect(PAD, y, w - PAD * 2, ITEM, t.radius - 2);
                ctx.globalAlpha = 1;
            }

            const textX = PAD + 12 + (this._hasIcon ? 24 : 0);
            ctx.textBaseline = "middle";
            for (const r of this._rows) {
                const it = r.item;
                const cy = r.y + r.h / 2;
                if (r.kind == "separator") {
                    ctx.fillStyle = t.border;
                    ctx.fillRect(0, r.y + 4, w, 1);
                    continue;
                }
                if (r.kind == "heading") {
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(it.heading.toUpperCase(), PAD + 12, cy + 1);
                    continue;
                }
                const color = it.disabled ? UI.alpha(t.mutedForeground, 0.6)
                            : it.destructive ? t.destructive : t.popoverForeground;
                if (it.checked) {
                    UI.drawIcon(ctx, "ion-checkmark", PAD + 20, cy, 14, color);
                } else if (it.icon) {
                    UI.drawIcon(ctx, it.icon, PAD + 20, cy, 15, it.disabled ? color : (it.destructive ? color : t.mutedForeground));
                }
                UI.setFont(ctx, font());
                ctx.fillStyle = color;
                ctx.fillText(it.label || "", textX, cy + 0.5);
                if (it.shortcut) {
                    const sf = fontShortcut();
                    UI.setFont(ctx, sf);
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(it.shortcut, w - PAD - 12 - UI.measureText(it.shortcut, sf), cy + 0.5);
                }
                if (it.items) {
                    UI.drawIcon(ctx, "ion-chevron-right", w - PAD - 14, cy, 11, t.mutedForeground);
                }
            }
        }
    }
    UI.define("menu-panel", MenuPanel);

    UI.menu = function(anchor, items, options = {}) {
        const panel = new MenuPanel({});
        if (options.minWidth) {
            panel.minWidth = options.minWidth;
        }
        panel.parentMenu = options.parentMenu || null;
        panel.setItems(items);

        let anim = null;
        const entry = O.open(panel, {
            anchor: anchor && anchor.getParent ? anchor : null,
            inside: panel,
            restoreFocus: !options.parentMenu,
            onResize: () => entry.close("resize"),
            onClose: (reason) => {
                anim && anim.stop();
                clearTimeout(panel._subTimer);
                if (panel.child) {
                    panel.child.close();
                    panel.child = null;
                }
                if (panel.parentMenu) {
                    if (panel.parentMenu.child === handle) {
                        panel.parentMenu.child = null;
                    }
                    if (reason == "escape" || reason == "close") {
                        UI.focus(panel.parentMenu);
                    }
                }
                O.dismiss(panel, 90);
                options.onClose && options.onClose(reason);
            }
        });

        const handle = {
            panel,
            entry,
            close: (reason = "close") => entry.close(reason),
            get isOpen() { return !entry.closed; }
        };
        panel.handle = handle;

        panel.onSelectItem = (item) => {
            if (options.onSelect) {
                options.onSelect(item);
            }
            if (!options.parentMenu) {
                /* The whole chain closes (the submenus with their parent) */
                entry.close("select");
            }
        };

        /* Its size is known : placed at once, no frame to wait */
        const w = panel.style.width, h = panel.style.height;
        const pos = O.place(anchor, w, h, {
            side: options.side || "bottom", align: options.align || "start", gap: options.gap === undefined ? 6 : options.gap
        });
        panel.style.left = pos.left;
        panel.style.top = pos.top;
        anim = O.reveal(panel, pos.side, 140);
        UI.focus(panel);
        return handle;
    };

    class DropdownMenu extends UI.Component {
        static get props() {
            return {
                items: { type: Array, default: [] },
                side:  { type: String, default: "bottom" },
                align: { type: String, default: "start" }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            this._handle = null;
            this.on("mouseup", (e) => {
                if (e.which == 3) {
                    return;
                }
                const trigger = this.getChildren()[0];
                if (trigger && UI.isInside(trigger, e.target) && !trigger.disabled) {
                    this.toggle();
                }
            });
        }

        get isOpen() {
            return !!(this._handle && this._handle.isOpen);
        }

        open() {
            if (this.isOpen) {
                return;
            }
            const trigger = this.getChildren()[0] || this;
            this._handle = UI.menu(trigger, this.items, {
                side: this.side, align: this.align,
                minWidth: Math.max(180, UI.bounds(trigger).width || 0),
                onSelect: (item) => this.emit("select", { item, value: item.value === undefined ? item.label : item.value }),
                onClose: (reason) => this.emit("close", { reason })
            });
            this.emit("open", {});
            return this._handle;
        }

        close() {
            this._handle && this._handle.close();
        }

        toggle() {
            this.isOpen ? this.close() : this.open();
        }
    }

    UI.define("dropdown-menu", DropdownMenu);
})();
