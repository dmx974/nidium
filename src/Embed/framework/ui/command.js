/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The command palette.

    UI.command(items, { placeholder, onSelect, emptyText })
        items : [{ label, group, icon, shortcut, keywords, value, onSelect(item) }]
        Returns { panel, close(), result } : |result| is a Promise of the item
        chosen (null when dismissed).
    UI.command.bind(items, options) : Ctrl+K opens it (returns the function
        that removes the binding).

    Typing filters the items with a fuzzy match (the letters in order :
    "nf" finds "New file") ranked by quality (start of words, consecutive
    letters), the matched letters are highlighted. Up / Down (wrap), Page Up
    / Page Down, Enter, Escape, Backspace (Ctrl+Backspace : the last word).
    The highlight slides from a row to the other.
*/
(function() {
    const O = UI.Overlays;
    const WIDTH = 580;
    const INPUT = 54;
    const ROW = 40;
    const GROUP = 28;
    const FOOTER = 36;
    const MAX_HEIGHT = 340;

    /* {{{ Fuzzy match : null, or { score, indices } */

    function fuzzy(query, text) {
        if (!query) {
            return { score: 0, indices: [] };
        }
        const q = query.toLowerCase(), t = text.toLowerCase();
        const indices = [];
        let score = 0, ti = 0, prev = -2;
        for (let qi = 0; qi < q.length; qi++) {
            const c = q[qi];
            if (c == " ") {
                continue;
            }
            /* Prefers a letter at the start of a word */
            let found = -1;
            for (let k = ti; k < t.length; k++) {
                if (t[k] == c && (k == 0 || /[\s\-_/.]/.test(t[k - 1]))) {
                    if (k == prev + 1 || found < 0) {
                        found = k;
                    }
                    break;
                }
            }
            const next = t.indexOf(c, ti);
            if (next < 0) {
                return null;
            }
            if (found < 0 || next == prev + 1) {
                found = next;
            }
            const wordStart = found == 0 || /[\s\-_/.]/.test(t[found - 1]);
            score += 1 + (found == prev + 1 ? 3 : 0) + (wordStart ? 4 : 0) + (found == 0 ? 2 : 0);
            score -= Math.min(3, (found - ti) * 0.1);
            indices.push(found);
            prev = found;
            ti = found + 1;
        }
        return { score: score - t.length * 0.02, indices };
    }
    UI.fuzzy = fuzzy;

    /* }}} */

    class CommandPanel extends UI.Component {
        get focusable() { return true; }
        get acceptsText() { return true; }
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            this.coating = 60;
            this.items = [];
            this.query = "";
            this.placeholder = "Type a command or search...";
            this.emptyText = "No results.";
            this.results = [];
            this.selectables = [];
            this.rows = [];
            this.listHeight = 0;
            this.active = 0;
            this.scroll = 0;
            this.style.position = "absolute";
            this.style.width = WIDTH;

            this.on("mousemove", (e) => {
                const i = this.indexAt(e.layerY);
                if (i >= 0 && i != this.active) {
                    this.active = i;
                    this.requestPaint();
                }
            });
        }

        setItems(items) {
            this.items = items;
            this.filter();
        }

        filter() {
            const results = [];
            this.items.forEach((item, order) => {
                const label = fuzzy(this.query, item.label);
                const extra = !label && item.keywords ? fuzzy(this.query, item.keywords) : null;
                const m = label || (extra && { score: extra.score - 2, indices: [] });
                if (m) {
                    results.push({ item, score: m.score, indices: m.indices, order });
                }
            });
            if (this.query) {
                results.sort((a, b) => b.score - a.score || a.order - b.order);
            }
            this.results = results;

            /* The rows : grouped (groups in the order of their best result) */
            const groups = new Map();
            for (const r of results) {
                const g = this.query ? "" : (r.item.group || "");
                if (!groups.has(g)) {
                    groups.set(g, []);
                }
                groups.get(g).push(r);
            }
            this.rows = [];
            let y = 0;
            for (const [name, list] of groups) {
                if (name) {
                    this.rows.push({ heading: name, y, h: GROUP });
                    y += GROUP;
                }
                for (const r of list) {
                    this.rows.push({ result: r, y, h: ROW });
                    y += ROW;
                }
            }
            this.listHeight = Math.max(y, 64);
            this.selectables = this.rows.filter(r => r.result);
            this.active = 0;
            this.scroll = 0;
            this.style.height = INPUT + 1 + Math.min(MAX_HEIGHT, this.listHeight) + 12 + FOOTER;
            this.requestPaint();
        }

        indexAt(y) {
            const ly = y - INPUT - 1 - 6 + this.scroll;
            if (y < INPUT || y > INPUT + 7 + Math.min(MAX_HEIGHT, this.listHeight)) {
                return -1;
            }
            return this.selectables.findIndex(r => ly >= r.y && ly < r.y + r.h);
        }

        setActive(i) {
            const n = this.selectables.length;
            if (!n) {
                return;
            }
            this.active = (i + n) % n;
            const r = this.selectables[this.active];
            const view = Math.min(MAX_HEIGHT, this.listHeight);
            /* Keeps it visible (and its group title above the first one) */
            if (r.y - (this.active == 0 ? r.y : 0) < this.scroll) {
                this.scroll = this.active == 0 ? 0 : r.y;
            } else if (r.y + r.h > this.scroll + view) {
                this.scroll = r.y + r.h - view;
            }
            this.requestPaint();
        }

        onText(text) {
            this.query += text;
            this.filter();
        }

        onKeyDown(e) {
            switch (e.keyCode) {
                case 40: this.setActive(this.active + 1); break;
                case 38: this.setActive(this.active - 1); break;
                case 34: this.setActive(Math.min(this.selectables.length - 1, this.active + 8)); break;
                case 33: this.setActive(Math.max(0, this.active - 8)); break;
                case 13: this.choose(); break;
                case 8:
                    if (this.query) {
                        this.query = e.ctrlKey ? this.query.replace(/\S*\s*$/, "") : this.query.slice(0, -1);
                        this.filter();
                    }
                    break;
            }
        }

        onPress() {
            this.choose();
        }

        choose() {
            const r = this.selectables[this.active];
            if (r && this.onChoose) {
                this.onChoose(r.result.item);
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            O.paintCard(ctx, w, h, { radius: t.radius + 4, shadow: 48 });

            /* The query */
            UI.drawIcon(ctx, "ion-ios-search", 24, INPUT / 2, 20, t.mutedForeground);
            const qf = { fontSize: 16, fontFamily: t.fontFamily };
            UI.setFont(ctx, qf);
            ctx.textBaseline = "middle";
            let caretX = 46;
            if (this.query) {
                ctx.fillStyle = t.popoverForeground;
                ctx.fillText(this.query, 46, INPUT / 2 + 0.5);
                caretX += UI.measureText(this.query, qf) + 1;
            } else {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.placeholder, 46, INPUT / 2 + 0.5);
            }
            ctx.fillStyle = t.primary;
            ctx.fillRect(caretX, INPUT / 2 - 10, 2, 20, 1);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, INPUT, w, 1);

            /* The list, clipped */
            const top = INPUT + 1 + 6;
            const view = Math.min(MAX_HEIGHT, this.listHeight);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, top, w, view);
            ctx.clip();

            if (!this.selectables.length) {
                UI.setFont(ctx, { fontSize: 14 });
                ctx.fillStyle = t.mutedForeground;
                const tw = UI.measureText(this.emptyText, { fontSize: 14 });
                ctx.fillText(this.emptyText, (w - tw) / 2, top + view / 2);
            }

            const sel = this.selectables[this.active];
            if (sel) {
                const y = this.tween("hy", sel.y, 90);
                ctx.fillStyle = t.accent;
                ctx.fillRect(8, top + y - this.scroll, w - 16, ROW, t.radius);
            }

            for (const row of this.rows) {
                const y = top + row.y - this.scroll;
                if (y + row.h < top || y > top + view) {
                    continue;
                }
                if (row.heading) {
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(row.heading.toUpperCase(), 18, y + row.h / 2 + 2);
                    continue;
                }
                const item = row.result.item;
                const cy = y + ROW / 2;
                const active = row === sel;
                let x = 18;
                if (item.icon) {
                    UI.drawIcon(ctx, item.icon, x + 9, cy, 16, active ? t.popoverForeground : t.mutedForeground);
                    x += 30;
                }
                this.paintLabel(ctx, item.label, row.result.indices, x, cy);

                if (item.shortcut) {
                    /* Keys in boxes, from the right */
                    const kf = { fontSize: 11, fontFamily: t.fontFamily };
                    let kx = w - 18;
                    for (const key of item.shortcut.split("+").reverse()) {
                        const kw = Math.max(20, UI.measureText(key, kf) + 10);
                        kx -= kw;
                        ctx.fillStyle = t.muted;
                        ctx.fillRect(kx, cy - 10, kw, 20, 4);
                        ctx.lineWidth = 1;
                        ctx.strokeStyle = t.border;
                        ctx.strokeRect(kx + 0.5, cy - 9.5, kw - 1, 19, 4);
                        UI.setFont(ctx, kf);
                        ctx.fillStyle = t.mutedForeground;
                        ctx.fillText(key, kx + (kw - UI.measureText(key, kf)) / 2, cy + 0.5);
                        kx -= 4;
                    }
                }
            }
            ctx.restore();

            /* Scroll indicator */
            if (this.listHeight > view) {
                const bh = Math.max(24, view * view / this.listHeight);
                const by = top + (view - bh) * this.scroll / (this.listHeight - view);
                ctx.fillStyle = t.border;
                ctx.fillRect(w - 5, by, 3, bh, 1.5);
            }

            /* The footer */
            const fy = h - FOOTER;
            ctx.fillStyle = t.border;
            ctx.fillRect(0, fy, w, 1);
            const ff = { fontSize: 12, fontFamily: t.fontFamily };
            UI.setFont(ctx, ff);
            ctx.fillStyle = t.mutedForeground;
            let fx = 18;
            for (const [keys, label] of [["↑↓", "navigate"], ["enter", "select"], ["esc", "close"]]) {
                const kw = UI.measureText(keys, ff) + 10;
                ctx.fillStyle = t.muted;
                ctx.fillRect(fx, fy + 8, kw, 20, 4);
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(keys, fx + 5, fy + 18.5);
                fx += kw + 6;
                ctx.fillText(label, fx, fy + 18.5);
                fx += UI.measureText(label, ff) + 16;
            }
            const count = `${this.selectables.length} result${this.selectables.length == 1 ? "" : "s"}`;
            ctx.fillText(count, w - 18 - UI.measureText(count, ff), fy + 18.5);
        }

        /* The label, its matched letters highlighted */
        paintLabel(ctx, label, indices, x, cy) {
            const t = UI.theme;
            const f = { fontSize: 14, fontFamily: t.fontFamily };
            const strong = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            const set = new Set(indices);
            let i = 0;
            while (i < label.length) {
                const matched = set.has(i);
                let j = i;
                while (j < label.length && set.has(j) == matched) {
                    j++;
                }
                const part = label.slice(i, j);
                const font = matched ? strong : f;
                UI.setFont(ctx, font);
                ctx.fillStyle = matched ? t.primary : t.popoverForeground;
                ctx.fillText(part, x, cy + 0.5);
                x += UI.measureText(part, font);
                i = j;
            }
        }
    }
    UI.define("command-panel", CommandPanel);

    UI.command = function(items, options = {}) {
        const backdrop = O.backdrop();
        backdrop.style.backgroundColor = "rgba(0, 0, 0, 0.45)";
        const panel = new CommandPanel({});
        options.placeholder && (panel.placeholder = options.placeholder);
        options.emptyText && (panel.emptyText = options.emptyText);
        panel.setItems(items || []);
        let top = 0;
        const fit = () => {
            const win = O.windowSize();
            const width = Math.min(WIDTH, win.width - 32);
            panel.style.width = width;
            panel.style.left = Math.round((win.width - width) / 2);
            top = Math.round(Math.max(16, win.height * 0.14));
            panel.style.top = top;
        };
        fit();
        panel.style.opacity = 0;
        backdrop.add(panel);

        let resolve, chosen = null, anim = null;
        const result = new Promise((r) => { resolve = r; });

        const entry = O.open(backdrop, {
            inside: panel, modal: true, trapFocus: true, onResize: fit,
            onClose: () => {
                anim && anim.stop();
                const from = panel.style.opacity;
                O.animate(120, UI.ease.out, (p) => {
                    backdrop.style.opacity = from * (1 - p);
                    panel.style.opacity = from * (1 - p);
                }, () => backdrop.getParent() && backdrop.removeFromParent());
                resolve(chosen);
                if (chosen) {
                    chosen.onSelect && chosen.onSelect(chosen);
                    options.onSelect && options.onSelect(chosen);
                }
            }
        });

        panel.onChoose = (item) => {
            chosen = item;
            entry.close("select");
        };

        anim = O.animate(220, UI.ease.out, (p) => {
            backdrop.style.opacity = p;
            panel.style.opacity = Math.min(1, p * 1.6);
            panel.style.top = Math.round(top - 10 * (1 - UI.ease.spring(p)));
        });
        UI.focus(panel);

        return {
            panel,
            close: () => entry.close("close"),
            result,
            /* Types in it (tests, or a query to start with) */
            type: (text) => panel.onText(text)
        };
    };

    UI.command.bind = function(items, options = {}) {
        UI.install();
        let open = null;
        const onKey = (e) => {
            if (e.ctrlKey && e.keyCode == 75) {
                if (open && !open.closed) {
                    return;
                }
                const h = UI.command(typeof items == "function" ? items() : items, options);
                open = { closed: false };
                const state = open;
                h.result.then(() => { state.closed = true; });
            }
        };
        window.on("keydown", onKey);
        return () => window.removeEventListener && window.removeEventListener("keydown", onKey);
    };
})();
