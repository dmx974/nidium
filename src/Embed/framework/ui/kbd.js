/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-kbd>Ctrl</ui-kbd>: a key cap
*/
(function() {
    class Kbd extends UI.Component {
        static get props() {
            return { label: { type: String, layout: true } };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            this.measure();
        }
        measure() {
            this.style.height = 24;
            this.style.width = Math.max(24, Math.ceil(UI.measureText(this.label, { fontSize: 12, fontFamily: UI.theme.fontFamilyMono }) + 14));
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.border;
            ctx.fillRect(0, 2, w, h - 2, 5);
            ctx.fillStyle = t.muted;
            ctx.fillRect(0, 0, w, h - 3, 5);
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 4, 5);
            const font = { fontSize: 12, fontFamily: t.fontFamilyMono };
            UI.setFont(ctx, font);
            ctx.fillStyle = t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, (w - UI.measureText(this.label, font)) / 2, (h - 3) / 2 + 0.5);
        }
    }
    UI.define("kbd", Kbd);
})();
