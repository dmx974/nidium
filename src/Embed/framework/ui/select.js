/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-select value="b" placeholder="Pick one">
        <option value="a">First</option>
        <option value="b">Second</option>
    </ui-select>
    <ui-select options='["One", "Two"]'></ui-select>
    <ui-select options='[{"value": "a", "label": "First"}]'></ui-select>

    Events  : select { value, label, index }

    Keyboard: Up/Down/Enter/Space open it; in the list Up/Down/Home/End/Page
    move, Enter/Space choose, Escape closes. Typing a letter goes to the next
    option starting with it, open or closed.

    UI.ListPopup is the floating list (in UI.Overlays.host(), a 0x0 element :
    a full window layer would take every click of the application), also used by
    <ui-combobox>.
*/
(function() {
    const Elements = require("Elements");
    const ROW = 32, PAD = 4, MAX_ROWS = 8;

    /* "x" or { value, label, disabled } */
    UI.normalizeOptions = function(options) {
        return (options || []).map((o) => typeof o == "object" && o !== null
            ? { value: String(o.value !== undefined ? o.value : o.label),
                label: String(o.label !== undefined ? o.label : o.value), disabled: !!o.disabled }
            : { value: String(o), label: String(o), disabled: false });
    };

    /* {{{ ListPopup */

    /*
        Where the lists float : the host of the overlays (popover.js), else a
        0x0 element of our own. Never UI.layer() : nidium gives a click to the
        topmost canvas containing the point, so a full window layer would take
        them all.
    */
    let s_Host = null;
    function floatingHost() {
        if (UI.Overlays && UI.Overlays.host) {
            return UI.Overlays.host();
        }
        if (!s_Host || !s_Host.getParent()) {
            s_Host = new Elements.element({});
            Object.assign(s_Host.style, { position: "absolute", left: 0, top: 0, width: 0, height: 0 });
            document.canvas.add(s_Host);
        }
        s_Host.bringToFront();
        return s_Host;
    }

    class ListPopup extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.items = [];
            this.active = -1;
            this.selected = null;
            this.onChoose = null;
            this._scroll = 0;
            this.style.position = "absolute";
            this.coating = 24;

            this.on("mousemove", (e) => {
                const i = this.rowAt(e.layerY);
                if (i != this.active && i >= 0 && !this.items[i].disabled) {
                    this.active = i;
                    this.requestPaint();
                }
            });

            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this._scroll = Math.max(0, Math.min(this.maxScroll(), this._scroll + (e.relY || 0)));
                this.requestPaint();
            });
        }

        get visibleRows() { return Math.min(MAX_ROWS, Math.max(1, this.items.length)); }
        maxScroll() { return Math.max(0, this.items.length - MAX_ROWS) * ROW; }

        rowAt(y) {
            const i = Math.floor((y - PAD + this._scroll) / ROW);
            return i >= 0 && i < this.items.length ? i : -1;
        }

        /* Below |anchor| (above it when there is no room), at least as wide */
        open(anchor, items) {
            this.setItems(items);
            const b = UI.bounds(anchor);
            const win = document.canvas.getDimensions();
            const h = this.visibleRows * ROW + PAD * 2 + (this.items.length ? 0 : 8);
            const below = b.top + b.height + 6;
            const top = below + h > win.height - 8 && b.top - h - 6 > 8 ? b.top - h - 6 : below;
            this._up = top < b.top;
            this.style.left = Math.round(b.left);
            this.style.top = Math.round(top);
            this.style.width = Math.max(Math.round(b.width), 160);
            this.style.height = h;
            this._openedAt = Date.now();
            this._uiTweens.open = { value: 0, from: 0, target: 0, start: Date.now() };
            const host = floatingHost();
            if (this.getParent() !== host) {
                this.getParent() && this.removeFromParent();
                host.add(this);
            }
            this.requestPaint();
        }

        setItems(items) {
            this.items = items;
            this.style.height = this.visibleRows * ROW + PAD * 2 + (items.length ? 0 : 8);
            if (this.active >= items.length) {
                this.active = items.length - 1;
            }
            this._scroll = Math.min(this._scroll, this.maxScroll());
            this.reveal();
            this.requestPaint();
        }

        close() {
            if (this.getParent()) {
                this.removeFromParent();
            }
        }

        get isOpen() { return !!this.getParent(); }

        /* Moves the active row by |n|, over the disabled ones */
        step(n) {
            const count = this.items.length;
            if (!count) return;
            let i = this.active;
            for (let k = 0; k < count; k++) {
                i = i < 0 ? (n > 0 ? 0 : count - 1) : Math.max(0, Math.min(count - 1, i + n));
                if (!this.items[i].disabled) break;
                if (i == 0 || i == count - 1) n = n > 0 ? 1 : -1;
            }
            this.active = i;
            this.reveal();
            this.requestPaint();
        }

        reveal() {
            if (this.active < 0) return;
            const y = this.active * ROW;
            const view = MAX_ROWS * ROW;
            if (y < this._scroll) this._scroll = y;
            else if (y + ROW > this._scroll + view) this._scroll = y + ROW - view;
        }

        choose(i = this.active) {
            const item = this.items[i];
            if (item && !item.disabled && this.onChoose) {
                this.onChoose(item, i);
            }
        }

        onPress(e) {
            const b = UI.bounds(this);
            this.choose(this.rowAt(e.y - b.top));
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const open = this.tween("open", 1, 160);
            const scroll = this.tween("scroll", this._scroll, 120);

            /* Fades in, sliding from the trigger */
            ctx.globalAlpha = open;
            ctx.translate(0, (1 - open) * (this._up ? 6 : -6));

            ctx.shadowColor = t.shadow;
            ctx.shadowBlur = 18;
            ctx.shadowOffsetY = 6;
            ctx.fillStyle = t.popover;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, PAD, w, h - PAD * 2);
            ctx.clip();

            if (!this.items.length) {
                UI.setFont(ctx, { fontSize: 13 });
                ctx.fillStyle = t.mutedForeground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.emptyText || "No results", 12, h / 2);
            }

            /* The highlight glides from row to row */
            if (this.active >= 0) {
                const y = this.tween("active", this.active * ROW, 90);
                ctx.fillStyle = t.accent;
                ctx.fillRect(PAD, PAD + y - scroll, w - PAD * 2, ROW, t.radius - 2);
            }

            const first = Math.floor(scroll / ROW);
            const last = Math.min(this.items.length - 1, first + MAX_ROWS);
            for (let i = first; i <= last; i++) {
                const item = this.items[i];
                const y = PAD + i * ROW - scroll + ROW / 2;
                const sel = this.selected !== null && item.value === this.selected;
                ctx.globalAlpha = open * (item.disabled ? 0.45 : 1);
                if (sel) {
                    UI.drawIcon(ctx, "ion-checkmark", w - 20, y, 13, t.foreground);
                }
                UI.setFont(ctx, { fontSize: 14, fontFamily: sel ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = t.popoverForeground;
                ctx.textBaseline = "middle";
                this.paintLabel(ctx, item, 12, y, w - 44);
            }
            ctx.restore();

            if (this.maxScroll() > 0) {
                const track = h - 12;
                const thumb = Math.max(20, track * MAX_ROWS / this.items.length);
                ctx.globalAlpha = open * 0.6;
                ctx.fillStyle = UI.alpha(t.foreground, 0.3);
                ctx.fillRect(w - 6, 6 + (track - thumb) * scroll / this.maxScroll(), 3, thumb, 1.5);
            }
            ctx.globalAlpha = 1;
        }

        /* The label, with the part matching |this.query| in bold (combobox) */
        paintLabel(ctx, item, x, y, max) {
            const label = item.label;
            const q = this.query;
            const at = q ? label.toLowerCase().indexOf(q.toLowerCase()) : -1;
            if (at < 0) {
                ctx.fillText(label, x, y + 0.5);
                return;
            }
            const parts = [label.slice(0, at), label.slice(at, at + q.length), label.slice(at + q.length)];
            const fonts = [UI.theme.fontFamily, UI.theme.fontFamilyStrong, UI.theme.fontFamily];
            for (let k = 0; k < 3; k++) {
                if (!parts[k]) continue;
                UI.setFont(ctx, { fontSize: 14, fontFamily: fonts[k] });
                ctx.fillStyle = k == 1 ? UI.theme.foreground : UI.theme.popoverForeground;
                ctx.fillText(parts[k], x, y + 0.5);
                x += ctx.measureText(parts[k]).width;
            }
        }
    }

    UI.ListPopup = ListPopup;
    require("ElementsStyles").ElementStyle.Inherit(ListPopup);

    /* }}} */
    /* {{{ Select */

    class Select extends UI.Component {
        static get props() {
            return {
                value:       { type: String },
                placeholder: { type: String, default: "Select..." },
                options:     { type: Array },
                size:        { type: String, default: "md", layout: true }
            };
        }

        get focusable() { return true; }
        get acceptsText() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 4;
            this.style.flexShrink = 0;
            this._childOptions = [];
        }

        createTree(children) {
            const rest = [];
            for (const child of children || []) {
                if (child.type == "option") {
                    const a = child.attributes || {};
                    const text = (child.children || []).filter(c => c.type == "textNode")
                        .map(c => c.text.trim()).join(" ");
                    this._childOptions.push({
                        value: a.value !== undefined ? a.value : text,
                        label: text || a.value,
                        disabled: a.disabled == "true"
                    });
                } else if (child.type != "textNode" || child.text.trim()) {
                    rest.push(child);
                }
            }
            return super.createTree(rest);
        }

        get items() {
            return UI.normalizeOptions(this.options && this.options.length ? this.options : this._childOptions);
        }

        get selectedIndex() {
            return this.items.findIndex(i => i.value === this.value);
        }

        get selectedLabel() {
            const item = this.items[this.selectedIndex];
            return item ? item.label : "";
        }

        measure() {
            const s = UI.inputSizes[this.size] || UI.inputSizes.md;
            this.style.height = s.height;
            if (this.style.width === undefined || this.style.width === null || this.style.width === "") {
                this.style.width = 200;
            }
        }

        /* {{{ The list */

        get isOpen() { return !!(this._list && this._list.isOpen); }

        open() {
            if (this.disabled || this.isOpen) return;
            if (!this._list) {
                this._list = new ListPopup({});
                this._list.onChoose = (item) => {
                    this.choose(item);
                    this.close();
                    UI.focus(this);
                };
            }
            UI.focus(this);
            this._list.selected = this.value;
            this._list.active = this.selectedIndex;
            this._list.open(this, this.items);
            this.emit("open", {});
            this.requestPaint();
        }

        close() {
            if (!this.isOpen) return;
            this._list.close();
            this.emit("close", {});
            this.requestPaint();
        }

        toggle() {
            this.isOpen ? this.close() : this.open();
        }

        choose(item) {
            const index = this.items.findIndex(i => i.value === item.value);
            this.value = item.value;
            this.emit("select", { value: item.value, label: item.label, index });
        }

        /* }}} */

        onPress(e) {
            this.toggle();
        }

        onBlur() {
            /* A click in the list takes the focus away : the list closes after the choice */
            if (this._list && this._list.pressed) {
                return;
            }
            this.close();
        }

        onKeyDown(e) {
            if (this.disabled) return;
            const list = this._list;
            const open = this.isOpen;
            switch (e.keyCode) {
                case 38: case 40:
                    if (!open) {
                        return this.open();
                    }
                    return list.step(e.keyCode == 38 ? -1 : 1);
                case 33: case 34:
                    return open && list.step(e.keyCode == 33 ? -MAX_ROWS : MAX_ROWS);
                case 36: case 35:
                    return open && list.step(e.keyCode == 36 ? -1e6 : 1e6);
                case 13: case 32:
                    if (open) {
                        return list.choose();
                    }
                    return this.open();
                case 27:
                    return open ? this.close() : UI.blur();
            }
        }

        /* Typeahead : the next option starting with the typed letters */
        onText(text) {
            const now = Date.now();
            this._typed = (now - (this._typedAt || 0) < 700 ? this._typed || "" : "") + text.toLowerCase();
            this._typedAt = now;
            if (text == " ") return;
            const items = this.items;
            const from = this.isOpen ? this._list.active : this.selectedIndex;
            const single = this._typed.length == 1;
            for (let k = single ? 1 : 0; k <= items.length; k++) {
                const i = ((from < 0 ? 0 : from) + k) % items.length;
                if (!items[i].disabled && items[i].label.toLowerCase().startsWith(this._typed)) {
                    if (this.isOpen) {
                        this._list.active = i;
                        this._list.reveal();
                        this._list.requestPaint();
                    } else {
                        this.choose(items[i]);
                    }
                    return;
                }
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const s = UI.inputSizes[this.size] || UI.inputSizes.md;
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 120);
            const open = this.tween("open", this.isOpen ? 1 : 0, 180);
            const focus = this.tween("focus", this.focused ? 1 : 0, 140);
            const r = t.radius;

            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            ctx.fillStyle = UI.alpha(t.background, 0.6);
            ctx.fillRect(0, 0, w, h, r);
            if (hover > 0) {
                ctx.globalAlpha = (this.disabled ? 0.5 : 1) * hover;
                ctx.fillStyle = t.accent;
                ctx.fillRect(0, 0, w, h, r);
                ctx.globalAlpha = this.disabled ? 0.5 : 1;
            }
            const ringOn = Math.max(open, UI.keyboardFocus() ? focus : 0);
            if (ringOn > 0) {
                ctx.globalAlpha = ringOn * 0.35;
                ctx.lineWidth = 3;
                ctx.strokeStyle = t.ring;
                ctx.strokeRect(-1.5, -1.5, w + 3, h + 3, r + 1.5);
                ctx.globalAlpha = this.disabled ? 0.5 : 1;
            }
            ctx.lineWidth = 1;
            ctx.strokeStyle = ringOn > 0.5 ? t.ring : t.input;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, r);

            const label = this.selectedLabel;
            UI.setFont(ctx, { fontSize: s.fontSize });
            ctx.textBaseline = "middle";
            ctx.fillStyle = label ? t.foreground : t.mutedForeground;
            ctx.save();
            ctx.beginPath();
            ctx.rect(s.padding, 0, w - s.padding * 2 - 20, h);
            ctx.clip();
            ctx.fillText(label || this.placeholder, s.padding, h / 2 + 0.5);
            ctx.restore();

            /* The chevron turns over when it opens */
            const cx = w - s.padding - 6, cy = h / 2;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(Math.PI * open);
            UI.drawIcon(ctx, "ion-chevron-down", 0, 0, 12, t.mutedForeground);
            ctx.restore();
            ctx.globalAlpha = 1;
        }
    }

    UI.define("select", Select);

    /* }}} */
})();
