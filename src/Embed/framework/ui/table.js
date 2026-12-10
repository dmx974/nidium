/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-table columns='[{"key":"name","label":"Name"},{"key":"qty","label":"Qty","align":"right","width":80}]'
              rows='[{"name":"Apple","qty":3}]' striped="true" sortable="true">
    columns : [{ key, label, width (pixels, the others share the rest), align, sortable }]
    rows    : [{ key: value }] (or JS arrays: set table.rows = [...])
    A press on a header sorts by it: ascending, descending, none. Events: sort { key, direction }, select { index, row }
*/
(function() {
    const ROW = 40;
    class Table extends UI.Component {
        static get props() {
            return {
                columns:  { type: Array, default: [] },
                rows:     { type: Array, default: [], layout: true },
                striped:  { type: Boolean, default: true },
                sortable: { type: Boolean, default: true }
            };
        }
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.coating = 0;
            this._sortKey = null;
            this._sortDir = 0;
            this._row = -1;
            this.on("mousemove", (e) => {
                const r = Math.floor(e.layerY / ROW) - 1;
                if (r !== this._row) { this._row = r; this.requestPaint(); }
            });
            this.measure();
        }
        stateChanged(name, value) {
            if (name == "hovered" && !value) this._row = -1;
        }
        sortedRows() {
            const rows = (this.rows || []).slice();
            if (this._sortKey && this._sortDir) {
                const k = this._sortKey, d = this._sortDir;
                rows.sort((a, b) => {
                    const x = a[k], y = b[k];
                    const c = (typeof x == "number" && typeof y == "number") ? x - y : String(x).localeCompare(String(y));
                    return c * d;
                });
            }
            return rows;
        }
        measure() {
            this.style.height = ROW * ((this.rows || []).length + 1) + 2;
        }
        widths(w) {
            const cols = this.columns || [];
            let fixed = 0, free = 0;
            for (const c of cols) c.width ? fixed += c.width : free++;
            const each = free ? Math.max(40, (w - fixed) / free) : 0;
            return cols.map(c => c.width || each);
        }
        onPress(e) {
            const y = e.layerY, x = e.layerX;
            if (y === undefined) return;
            if (y < ROW) {
                const ws = this.widths(this.getDimensions().width);
                let cx = 0;
                for (let i = 0; i < ws.length; i++) {
                    if (x >= cx && x < cx + ws[i]) { this.sortBy(this.columns[i]); break; }
                    cx += ws[i];
                }
            } else {
                const index = Math.floor(y / ROW) - 1, row = this.sortedRows()[index];
                if (row) this.emit("select", { index, row });
            }
        }
        sortBy(col) {
            if (!this.sortable || col.sortable === false) return;
            if (this._sortKey !== col.key) { this._sortKey = col.key; this._sortDir = 1; }
            else { this._sortDir = this._sortDir == 1 ? -1 : this._sortDir == -1 ? 0 : 1; }
            this.emit("sort", { key: col.key, direction: this._sortDir });
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const t = UI.theme, cols = this.columns || [], ws = this.widths(w), rows = this.sortedRows();
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();
            ctx.textBaseline = "middle";
            /* Header */
            ctx.fillStyle = t.muted;
            ctx.fillRect(0, 0, w, ROW);
            let x = 0;
            const hf = { fontSize: 12, fontFamily: t.fontFamilyStrong };
            for (let i = 0; i < cols.length; i++) {
                const c = cols[i], label = String(c.label || c.key);
                UI.setFont(ctx, hf);
                ctx.fillStyle = this._sortKey === c.key && this._sortDir ? t.foreground : t.mutedForeground;
                const lw = UI.measureText(label, hf);
                const tx = c.align == "right" ? x + ws[i] - 16 - lw - (this.sortable ? 14 : 0) : x + 16;
                ctx.fillText(label, tx, ROW / 2 + 0.5);
                if (this.sortable && c.sortable !== false) {
                    const active = this._sortKey === c.key && this._sortDir;
                    ctx.globalAlpha = active ? 1 : 0.35;
                    UI.drawIcon(ctx, active && this._sortDir < 0 ? "ion-arrow-down-b" : "ion-arrow-up-b", tx + lw + 9, ROW / 2, 11, ctx.fillStyle);
                    ctx.globalAlpha = 1;
                }
                x += ws[i];
            }
            /* Rows */
            const bf = { fontSize: 13 };
            for (let r = 0; r < rows.length; r++) {
                const y = (r + 1) * ROW;
                if (r === this._row) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(0, y, w, ROW);
                } else if (this.striped && r % 2 == 1) {
                    ctx.fillStyle = UI.alpha(t.muted, 0.45);
                    ctx.fillRect(0, y, w, ROW);
                }
                ctx.fillStyle = t.border;
                ctx.fillRect(0, y, w, 1);
                x = 0;
                UI.setFont(ctx, bf);
                ctx.fillStyle = t.foreground;
                for (let i = 0; i < cols.length; i++) {
                    const v = String(rows[r][cols[i].key] ?? "");
                    const tw = UI.measureText(v, bf);
                    ctx.fillText(v, cols[i].align == "right" ? x + ws[i] - 16 - tw : x + 16, y + ROW / 2 + 0.5);
                    x += ws[i];
                }
            }
            ctx.restore();
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
        }
    }
    UI.define("table", Table);
})();
