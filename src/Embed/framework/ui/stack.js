/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-stack direction="row" gap="12" align="center" justify="space-between" wrap="true" padding="16">
    A flex container (Yoga). direction : row, column (default). align : start, center, end, stretch.
    wrap="true" with direction="row": the stack is as high as its lines (Yoga would stop at the room of its parent,
    which is wrong in a scroll area): the height follows the extent of the children.
*/
(function() {
    const ALIGN = { start: "flex-start", end: "flex-end" };
    class Stack extends UI.Component {
        static get props() {
            return {
                direction: { type: String, default: "column" },
                gap:       { type: Number, default: 0 },
                align:     { type: String, default: "stretch" },
                justify:   { type: String, default: "start" },
                wrap:      { type: Boolean, default: false },
                padding:   { type: Number, default: 0 }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._fit = null;
            this.apply();
            this.on("change", (e) => {
                if (e.property == "contentHeight" && (!e.target || e.target === this)) this.fitLines();
            });
        }
        /* Where the last child ends (read from the children: the extent of the stack counts its own height once it is set) */
        fitLines() {
            if (!this.wrap || this.direction != "row") return;
            let end = 0;
            for (const c of this.getChildren()) {
                const d = c.getDimensions();
                if (d && !isNaN(d.top) && !isNaN(d.height)) end = Math.max(end, d.top + d.height);
            }
            const h = end + this.padding;
            if (h !== this._fit) {
                this._fit = h;
                this.style.height = h;
            }
        }
        apply() {
            const s = this.style;
            s.flexDirection = this.direction == "row" ? "row" : "column";
            s.alignItems = ALIGN[this.align] || this.align;
            s.justifyContent = ALIGN[this.justify] || this.justify;
            s.flexWrap = this.wrap ? "wrap" : "nowrap";
            s.paddingLeft = s.paddingRight = s.paddingTop = s.paddingBottom = this.padding;
            if (this._fit !== null && !(this.wrap && this.direction == "row")) {
                this._fit = null;
                s.height = undefined;
            }
            s.rowGap = this.gap;
            s.columnGap = this.gap;
        }
        propChanged(name) {
            if (name != "disabled" && this._uiValues) this.apply();
        }
    }
    UI.define("stack", Stack);
})();
