/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-grid columns="3" gap="12"> children are placed in equal columns, rows wrap.
*/
(function() {
    class Grid extends UI.Component {
        static get props() {
            return {
                columns: { type: Number, default: 2 },
                gap:     { type: Number, default: 12 }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "row";
            this.style.flexWrap = "wrap";
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.alignContent = "flex-start";
            this.apply();
            this._cw = -1;
        }
        apply() {
            this.style.rowGap = this.gap;
            this.style.columnGap = this.gap;
            this._cw = -1;
        }
        propChanged(name) {
            if (name == "gap") this.apply();
            if (name == "columns") this._cw = -1;
        }
        /* The columns are in percents of the width, less their share of the gaps: pixels, known once laid out */
        paint(ctx, w, h) {
            if (!(w > 0)) return;
            const cols = Math.max(1, this.columns);
            const cw = Math.floor((w - this.gap * (cols - 1)) / cols * 100) / 100;
            if (cw !== this._cw) {
                this._cw = cw;
                setTimeout(() => {
                    for (const child of this.getChildren()) child.style.width = cw;
                }, 0);
            }
        }
        add(child) {
            super.add(child);
            if (this._cw > 0) child.style.width = this._cw;
            this.requestPaint();
        }
    }
    UI.define("grid", Grid);
})();
