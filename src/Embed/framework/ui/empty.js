/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-empty icon="ion-ios-box-outline" title="No results" description="Try another search.">
        <ui-button>Clear filters</ui-button>      (anything: the slot, under the text)
    </ui-empty>
*/
(function() {
    class Empty extends UI.Component {
        static get props() {
            return {
                icon:        { type: String, default: "ion-ios-box-outline" },
                title:       { type: String },
                description: { type: String, layout: true }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.alignItems = "center";
            this.style.alignSelf = "stretch";
            this.style.paddingTop = 32 + 56 + 14 + 24 + 6 + 20 + 16;
            this.style.paddingBottom = 28;
            this.style.rowGap = 8;
            this.style.columnGap = 8;
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.input;
            ctx.setLineDash && ctx.setLineDash([5, 4]);
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius + 4);
            ctx.setLineDash && ctx.setLineDash([]);
            ctx.fillStyle = t.muted;
            ctx.beginPath();
            ctx.arc(w / 2, 32 + 28, 28, 0, Math.PI * 2);
            ctx.fill();
            ctx.textBaseline = "middle";
            UI.drawIcon(ctx, this.icon, w / 2, 32 + 28, 26, t.mutedForeground);
            let y = 32 + 56 + 14 + 12;
            const tf = { fontSize: 16, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, tf);
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title, (w - UI.measureText(this.title, tf)) / 2, y + 0.5);
            y += 24 + 6;
            const df = { fontSize: 13 };
            UI.setFont(ctx, df);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(this.description, (w - UI.measureText(this.description, df)) / 2, y + 10 + 0.5);
        }
    }
    UI.define("empty", Empty);
})();
