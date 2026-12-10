/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-stack direction="row" gap="12" align="center" justify="space-between" wrap="true" padding="16">
    A flex container (Yoga). direction : row, column (default). align : start, center, end, stretch.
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
            this.apply();
        }
        apply() {
            const s = this.style;
            s.flexDirection = this.direction == "row" ? "row" : "column";
            s.alignItems = ALIGN[this.align] || this.align;
            s.justifyContent = ALIGN[this.justify] || this.justify;
            s.flexWrap = this.wrap ? "wrap" : "nowrap";
            s.paddingLeft = s.paddingRight = s.paddingTop = s.paddingBottom = this.padding;
            s.rowGap = this.gap;
            s.columnGap = this.gap;
        }
        propChanged(name) {
            if (name != "disabled" && this._uiValues) this.apply();
        }
    }
    UI.define("stack", Stack);
})();
