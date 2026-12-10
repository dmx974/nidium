/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-tree row-height="28" style="height: 320"></ui-tree>

    tree.items = [
        { label: "src", children: [ { label: "main.js" }, ... ], open: true },
        { label: "remote", children: true },        // lazy : loaded when opened
        ...
    ];
    tree.loadChildren = (node) => Promise or array of children (for children: true)

    A tree of any size : only the rows on screen are painted (100 000 rows cost
    the same as 20), and the list of visible rows is only computed again when
    a node opens or closes.
    Mouse : a click selects the row, a click on the chevron (or a double click)
    opens or closes it, the wheel scrolls.
    Keyboard : Up/Down, Page Up/Down, Home/End move the selection, Right opens
    the node (or goes to its first child), Left closes it (or goes to its
    parent), Enter or Space opens/closes it and emits "activate", "*" opens its
    siblings.
    Node fields : label, children (array, or true when lazy), open, icon (a
    character), iconColor, color (of the label), detail (muted text on the
    right), detailColor, disabled.
    Events : select { node, path }, toggle { node, open }, activate { node },
    hover { node } (null when the pointer leaves the rows)
    Methods : expand(node), collapse(node), toggle(node), expandAll(),
    collapseAll(), select(node), reveal(node), refresh() (after changing items)
*/
{
    const INDENT = 18, PAD = 8, BAR = 6;

    class Tree extends UI.Component {
        static get props() {
            return {
                rowHeight: { type: Number, default: 28 },
                indent:    { type: Number, default: INDENT },
                guides:    { type: Boolean, default: true }
            };
        }

        get focusable() { return !this.disabled; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.overflow = false;
            this._items = [];
            this._rows = [];        /* the visible rows : { node, depth, parent, last } */
            this._scroll = 0;
            this._hover = -1;
            this.selected = null;
            this.loadChildren = null;
            this._lastPress = { t: 0, index: -1 };
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                this.scrollLeft = 0;
                this.scrollBy(e.relY || 0);
            });
            this.on("mousemove", (e) => {
                const i = this.rowAt(e.layerY);
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                    this.emit("hover", { node: i >= 0 ? this._rows[i].node : null });
                }
            });
            this.on("mouseleave", () => {
                if (this._hover >= 0) {
                    this._hover = -1;
                    this.requestPaint();
                    this.emit("hover", { node: null });
                }
            });
        }

        measure() {
            if (!this.style.height || isNaN(this.style.height)) this.style.height = 320;
        }

        /* {{{ Data */

        get items() { return this._items; }
        set items(list) {
            this._items = Array.isArray(list) ? list : [];
            this.selected = null;
            this._scroll = 0;
            this.refresh();
        }

        /* The rows : the nodes whose parents are all open */
        refresh() {
            const rows = [];
            const walk = (list, depth, parent) => {
                for (let i = 0; i < list.length; i++) {
                    const node = list[i];
                    rows.push({ node, depth, parent, last: i == list.length - 1 });
                    if (node.open && Array.isArray(node.children) && node.children.length) {
                        walk(node.children, depth + 1, node);
                    }
                }
            };
            walk(this._items, 0, null);
            this._rows = rows;
            this._index = null;
            this.clampScroll();
            this.requestPaint();
        }

        get rowCount() { return this._rows.length; }

        indexOf(node) {
            if (!this._index) {
                this._index = new Map();
                this._rows.forEach((r, i) => this._index.set(r.node, i));
            }
            const i = this._index.get(node);
            return i === undefined ? -1 : i;
        }

        hasChildren(node) {
            return node.children === true || (Array.isArray(node.children) && node.children.length > 0);
        }

        /* The parents of |node|, from the root (searched once, the tree may be big) */
        pathOf(node) {
            const path = [];
            const find = (list) => {
                for (const n of list) {
                    if (n === node) return true;
                    if (Array.isArray(n.children)) {
                        path.push(n);
                        if (find(n.children)) return true;
                        path.pop();
                    }
                }
                return false;
            };
            return find(this._items) ? path : null;
        }

        /* }}} */
        /* {{{ Opening */

        expand(node) {
            if (!node || !this.hasChildren(node) || node.open) return;
            node.open = true;
            if (node.children === true) {
                this.load(node);
            }
            this.refresh();
            this.emit("toggle", { node, open: true });
        }

        collapse(node) {
            if (!node || !node.open) return;
            node.open = false;
            /* The selection can't stay in a closed node */
            if (this.selected && this.selected !== node) {
                const path = this.pathOf(this.selected);
                if (path && path.includes(node)) this.selected = node;
            }
            this.refresh();
            this.emit("toggle", { node, open: false });
        }

        toggle(node) {
            node.open ? this.collapse(node) : this.expand(node);
        }

        expandAll() {
            const walk = (list) => {
                for (const n of list) {
                    if (Array.isArray(n.children) && n.children.length) {
                        n.open = true;
                        walk(n.children);
                    }
                }
            };
            walk(this._items);
            this.refresh();
        }

        collapseAll() {
            const walk = (list) => {
                for (const n of list) {
                    if (Array.isArray(n.children)) {
                        n.open = false;
                        walk(n.children);
                    }
                }
            };
            walk(this._items);
            if (this.selected && this.indexOf(this.selected) < 0) {
                const path = this.pathOf(this.selected);
                this.selected = path && path.length ? path[0] : this.selected;
            }
            this.refresh();
        }

        /* Lazy children : |loadChildren| gives an array or a Promise of one */
        load(node) {
            if (node._loading) return;
            node._loading = true;
            const loaded = (children) => {
                node._loading = false;
                node.children = Array.isArray(children) ? children : [];
                this.refresh();
                this.emit("load", { node });
            };
            const failed = (err) => {
                node._loading = false;
                node.children = [];
                node.open = false;
                node.error = String(err && err.message || err);
                this.refresh();
            };
            let r;
            try {
                r = this.loadChildren ? this.loadChildren(node) : [];
            } catch (e) {
                return failed(e);
            }
            if (r && typeof r.then == "function") {
                this._spin();
                r.then(loaded, failed);
            } else {
                loaded(r);
            }
        }

        _spin() {
            /* The spinner of the rows that load */
            if (this._spinning) return;
            this._spinning = true;
            const tick = () => {
                if (!this._rows.some((r) => r.node._loading)) {
                    this._spinning = false;
                    return;
                }
                this.requestPaint();
                setTimeout(tick, 50);
            };
            setTimeout(tick, 50);
        }

        /* }}} */
        /* {{{ Selection and scrolling */

        select(node, emit = true) {
            if (!node || node.disabled) return;
            const path = this.pathOf(node);
            if (path) {
                /* Opens its parents */
                let changed = false;
                for (const p of path) {
                    if (!p.open) { p.open = true; changed = true; }
                }
                if (changed) this.refresh();
            }
            const old = this.selected;
            this.selected = node;
            this.reveal(node);
            this.requestPaint();
            if (emit && old !== node) this.emit("select", { node, path: path || [] });
        }

        selectIndex(i) {
            if (!this._rows.length) return;
            i = Math.max(0, Math.min(this._rows.length - 1, i));
            this.select(this._rows[i].node);
        }

        reveal(node) {
            const i = this.indexOf(node);
            if (i < 0) return;
            const h = this.viewHeight(), rh = this.rowHeight;
            if (i * rh < this._scroll) this._scroll = i * rh;
            else if ((i + 1) * rh > this._scroll + h) this._scroll = (i + 1) * rh - h;
            this.clampScroll();
            this.requestPaint();
        }

        viewHeight() {
            const d = this.getDimensions();
            return d && d.height > 0 ? d.height : (Number(this.style.height) || 320);
        }

        get maxScroll() {
            return Math.max(0, this._rows.length * this.rowHeight - this.viewHeight());
        }

        get scrollPosition() { return this._scroll; }
        set scrollPosition(v) {
            this._scroll = v;
            this.clampScroll();
            this.requestPaint();
        }

        scrollBy(dy) {
            const before = this._scroll;
            this._scroll += dy;
            this.clampScroll();
            if (this._scroll !== before) {
                this._showBar = Date.now();
                this.requestPaint();
                setTimeout(() => this.requestPaint(), 1000);
            }
        }

        clampScroll() {
            this._scroll = Math.max(0, Math.min(this._scroll, this.maxScroll));
        }

        rowAt(y) {
            const i = Math.floor((y + this._scroll) / this.rowHeight);
            return i >= 0 && i < this._rows.length ? i : -1;
        }

        /* }}} */
        /* {{{ Input */

        onPointerDown(e) {
            const d = this.getDimensions();
            const x = e.layerX, y = e.layerY;
            /* The scroll bar */
            if (this.maxScroll > 0 && x > d.width - BAR - 6) {
                const h = this.viewHeight();
                const thumb = Math.max(24, h * h / (this._rows.length * this.rowHeight));
                const ratio = this.maxScroll / Math.max(1, h - thumb);
                const ty = (this._scroll / this.maxScroll) * (h - thumb);
                if (y < ty || y > ty + thumb) {
                    this.scrollPosition = (y - thumb / 2) / Math.max(1, h - thumb) * this.maxScroll;
                }
                const from = this._scroll;
                this._barDrag = (dy) => { this.scrollPosition = from + dy * ratio; this._showBar = Date.now(); };
                return;
            }
            this._barDrag = null;
            const i = this.rowAt(y);
            if (i < 0) return;
            const row = this._rows[i];
            const node = row.node;
            const chevronX = PAD + row.depth * this.indent;
            const now = Date.now();
            const double = this._lastPress.index == i && now - this._lastPress.t < 400;
            this._lastPress = { t: double ? 0 : now, index: i };
            if (this.hasChildren(node) && (double || (x >= chevronX - 4 && x <= chevronX + 18))) {
                this.toggle(node);
                if (!double) return;
            }
            if (!double) this.select(node);
            else this.emit("activate", { node });
        }

        onPointerMove(dx, dy) {
            this._barDrag && this._barDrag(dy);
        }

        onPointerUp() {
            this._barDrag = null;
        }

        onKeyDown(e) {
            const rows = this._rows;
            if (!rows.length) return super.onKeyDown(e);
            const cur = this.selected ? this.indexOf(this.selected) : -1;
            const page = Math.max(1, Math.floor(this.viewHeight() / this.rowHeight) - 1);
            const node = cur >= 0 ? rows[cur].node : null;
            switch (e.keyCode) {
                case 40: return this.selectIndex(cur < 0 ? 0 : this.nextEnabled(cur, 1));
                case 38: return this.selectIndex(cur < 0 ? 0 : this.nextEnabled(cur, -1));
                case 34: return this.selectIndex(cur + page);
                case 33: return this.selectIndex(cur - page);
                case 36: return this.selectIndex(0);
                case 35: return this.selectIndex(rows.length - 1);
                case 39: /* Right : open, then the first child */
                    if (!node) return this.selectIndex(0);
                    if (this.hasChildren(node) && !node.open) return this.expand(node);
                    if (node.open && Array.isArray(node.children) && node.children.length) {
                        return this.select(node.children[0]);
                    }
                    return;
                case 37: /* Left : close, then the parent */
                    if (!node) return;
                    if (node.open) return this.collapse(node);
                    if (rows[cur].parent) return this.select(rows[cur].parent);
                    return;
                case 13:
                case 32:
                    if (!node) return;
                    if (this.hasChildren(node)) this.toggle(node);
                    this.emit("activate", { node });
                    return;
                case 106: /* "*" of the keypad : opens the siblings */
                case 56:
                    if (!node || (e.keyCode == 56 && !e.shiftKey)) break;
                    {
                        const parent = rows[cur].parent;
                        const list = parent ? parent.children : this._items;
                        for (const n of list) if (this.hasChildren(n) && !n.open) {
                            n.open = true;
                            if (n.children === true) this.load(n);
                        }
                        this.refresh();
                    }
                    return;
            }
            super.onKeyDown(e);
        }

        nextEnabled(i, dir) {
            let j = i + dir;
            while (j >= 0 && j < this._rows.length && this._rows[j].node.disabled) j += dir;
            return j < 0 || j >= this._rows.length ? i : j;
        }

        onFocus() { this.requestPaint(); }
        onBlur() { this.requestPaint(); }

        /* }}} */
        /* {{{ Painting */

        paint(ctx, w, h) {
            const t = UI.theme, rh = this.rowHeight, ind = this.indent;
            const t0 = Date.now();
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();

            const first = Math.max(0, Math.floor(this._scroll / rh));
            const last = Math.min(this._rows.length - 1, Math.ceil((this._scroll + h) / rh));
            const font = { fontSize: 13, fontFamily: t.fontFamily };
            UI.setFont(ctx, font);
            ctx.textBaseline = "middle";
            const sel = this.selected;
            const right = w - (this.maxScroll > 0 ? BAR + 8 : 4);

            for (let i = first; i <= last; i++) {
                const row = this._rows[i], node = row.node;
                const y = i * rh - this._scroll;
                const x0 = PAD + row.depth * ind;
                const isSel = node === sel;
                if (isSel) {
                    ctx.fillStyle = this.focused ? UI.mix(t.primary, t.card, 0.72) : t.accent;
                    ctx.fillRect(4, y + 1, right - 4, rh - 2, 6);
                } else if (i === this._hover && !node.disabled) {
                    ctx.fillStyle = UI.mix(t.accent, t.card, 0.5);
                    ctx.fillRect(4, y + 1, right - 4, rh - 2, 6);
                }
                /* Indentation guides */
                if (this.guides && row.depth > 0) {
                    ctx.fillStyle = t.border;
                    for (let d = 0; d < row.depth; d++) {
                        ctx.fillRect(PAD + d * ind + 8, y, 1, rh);
                    }
                }
                const cy = y + rh / 2;
                if (this.hasChildren(node)) {
                    if (node._loading) {
                        const a = (Date.now() / 120) % (Math.PI * 2);
                        ctx.strokeStyle = t.mutedForeground;
                        ctx.lineWidth = 1.5;
                        ctx.beginPath();
                        ctx.arc(x0 + 8, cy, 5, a, a + Math.PI * 1.4);
                        ctx.stroke();
                    } else {
                        const open = this.tween("c" + (node.id || node.label) + row.depth, node.open ? 1 : 0, 120);
                        ctx.save();
                        ctx.translate(x0 + 8, cy);
                        ctx.rotate(open * Math.PI / 2);
                        ctx.strokeStyle = isSel ? t.foreground : t.mutedForeground;
                        ctx.lineWidth = 1.6;
                        ctx.beginPath();
                        ctx.moveTo(-2, -4);
                        ctx.lineTo(2, 0);
                        ctx.lineTo(-2, 4);
                        ctx.stroke();
                        ctx.restore();
                    }
                }
                let x = x0 + 20;
                if (node.icon) {
                    ctx.fillStyle = node.iconColor || t.mutedForeground;
                    ctx.fillText(node.icon, x, cy + 1);
                    x += 20;
                }
                ctx.fillStyle = node.disabled ? t.mutedForeground : node.error ? t.destructive : node.color || t.foreground;
                ctx.globalAlpha = node.disabled ? 0.6 : 1;
                let label = String(node.label === undefined ? "" : node.label);
                if (node.error) label += "  (" + node.error + ")";
                const detail = node.detail ? String(node.detail) : "";
                const dw = detail ? ctx.measureText(detail).width + 12 : 0;
                ctx.fillText(this.fit(ctx, label, right - x - dw - 8), x, cy + 1);
                if (detail) {
                    ctx.fillStyle = node.detailColor || t.mutedForeground;
                    ctx.fillText(detail, right - dw, cy + 1);
                }
                ctx.globalAlpha = 1;
            }

            if (!this._rows.length) {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText("Empty", 12, rh / 2 + 1);
            }

            /* The scroll bar */
            const max = this.maxScroll;
            if (max > 0) {
                const thumb = Math.max(24, h * h / (this._rows.length * rh));
                const ty = (this._scroll / max) * (h - thumb);
                ctx.fillStyle = t.mutedForeground;
                ctx.globalAlpha = this.hovered || Date.now() - (this._showBar || 0) < 900 ? 0.55 : 0.25;
                ctx.fillRect(w - BAR - 3, ty + 2, BAR, thumb - 4, BAR / 2);
                ctx.globalAlpha = 1;
            }
            ctx.restore();
            ctx.strokeStyle = this.focused ? t.ring : t.border;
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            this.paintTime = Date.now() - t0;
            this.paintedRows = Math.max(0, last - first + 1);
        }

        /* |text| cut to |width| with an ellipsis */
        fit(ctx, text, width) {
            if (width <= 0) return "";
            if (ctx.measureText(text).width <= width) return text;
            let lo = 0, hi = text.length;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (ctx.measureText(text.slice(0, mid) + "…").width <= width) lo = mid;
                else hi = mid - 1;
            }
            return text.slice(0, lo) + "…";
        }

        /* }}} */
    }

    UI.define("tree", Tree);
}
