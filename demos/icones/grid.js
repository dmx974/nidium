/*
 * A single display list per visible row. UI.VirtualList supplies the recycled
 * rows, smooth scrolling, pointer capture and a draggable scrollbar.
 */
(function() {
    class IconGrid extends UI.VirtualList {
        static get props() {
            return {
                items: { type: Array },
                current: { type: String },
                compact: { type: Boolean, default: false }
            };
        }
        constructor(attrs) {
            super(attrs);
            this.columns = 1;
            this.hover = -1;
            this.renderRow = (i, row) => {
                if (row.paintContent) return;
                const cell = e => row.index * this.columns + Math.floor(e.layerX / this.cellWidth);
                row.on("mousemove", e => {
                    const next = cell(e);
                    if (next !== this.hover) {
                        this.hover = next;
                        row.requestPaint();
                    }
                });
                row.on("mouseleave", () => { this.hover = -1; row.requestPaint(); });
                row.onPress = e => this.choose(cell(e));
                row.paintContent = (ctx, w, h, index) => this.drawRow(ctx, w, h, index);
            };
            this.on("resize", () => this.resizeGrid());
        }

        resizeGrid() {
            const w = this.getDimensions().width;
            if (!w || !Number.isFinite(w)) return;
            this.columns = Math.max(1, Math.floor((w - 14) / (this.compact ? 54 : 100)));
            this.rowHeight = this.compact ? 54 : 88;
            this.count = Math.ceil((this.items || []).length / this.columns);
            this.rebind();
        }

        propChanged(key, ...args) {
            super.propChanged(key, ...args);
            if (key === "items" || key === "compact") {
                this.hover = -1;
                if (this.getDimensions().height) this.scrollTo(0, false);
                this.resizeGrid();
            }
            if (key === "current") this.rebind();
        }

        choose(index) {
            const name = this.items && this.items[index];
            if (name) this.emit("choose", { name });
        }

        onKeyDown(e) {
            const i = (this.items || []).indexOf(this.current);
            const delta = ({ 37: -1, 38: -this.columns, 39: 1, 40: this.columns })[e.keyCode];
            if (delta) {
                const next = Math.min(this.items.length - 1, Math.max(0, i < 0 ? 0 : i + delta));
                this.choose(next);
                this.scrollToIndex(Math.floor(next / this.columns));
            } else if (e.keyCode === 13) this.emit("copy", {});
            else super.onKeyDown(e);
        }

        drawRow(ctx, w, h, index) {
            const t = UI.theme, cw = this.cellWidth = w / this.columns;
            for (let j = 0; j < this.columns; j++) {
                const i = index * this.columns + j, name = this.items && this.items[i];
                if (!name) break;
                const sel = name === this.current, over = i === this.hover;
                const x = Math.round(j * cw) + 4, width = Math.round((j + 1) * cw) - x - 4;
                const cx = x + width / 2;
                ctx.fillStyle = sel ? t.accent : over ? t.secondary : t.card;
                ctx.fillRect(x, 4, width, h - 8, 9);
                if (sel || over) {
                    ctx.strokeStyle = sel ? t.primary : t.input;
                    ctx.lineWidth = 1;
                    ctx.strokeRect(x + 0.5, 4.5, width - 1, h - 9, 9);
                }
                UI.drawIcon(ctx, name, cx, this.compact ? h / 2 : 34, this.compact ? 22 : 27, sel ? t.primary : t.foreground);
                if (!this.compact) {
                    UI.setFont(ctx, { fontSize: 11 });
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillStyle = sel ? t.primary : t.mutedForeground;
                    let label = name.replace(/^(lucide:|fa-|ion-)/, "");
                    if (ctx.measureText(label).width > width - 9) label = label.slice(0, Math.floor((width - 16) / 6)) + "…";
                    ctx.fillText(label, cx, 63);
                }
            }
        }
    }
    UI.define("icon-grid", IconGrid);
})();
