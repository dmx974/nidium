/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-card hover="true">
        <ui-card-header title="Title" description="Description"></ui-card-header>
        <ui-card-content>...anything...</ui-card-content>
        <ui-card-footer>...buttons...</ui-card-footer>
    </ui-card>
    hover : the card lifts when the mouse is over it
*/
(function() {
    class Card extends UI.Component {
        static get props() {
            return { hover: { type: Boolean, default: false } };
        }
        get interactive() { return this.hover; }
        constructor(attributes) {
            super(attributes);
            this.coating = 24;
            /* The direction is the default of the element (column) : NSS and inline styles set before are kept */
            this.style.flexShrink = 0;
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            const lift = this.tween("lift", this.hover && this.hovered ? 1 : 0, 160);
            const dy = -2 * lift;
            ctx.shadowColor = t.name == "light" ? UI.alpha(t.shadow, 0.08) : t.shadow;
            ctx.shadowBlur = 8 + 14 * lift;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 2 + 6 * lift;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, dy, w, h, t.radius + 4);
            ctx.shadowColor = "rgba(0,0,0,0)";
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1;
            ctx.strokeStyle = lift > 0 ? t.input : t.border;
            ctx.strokeRect(0.5, dy + 0.5, w - 1, h - 1, t.radius + 4);
        }
    }
    UI.define("card", Card);

    class CardHeader extends UI.Component {
        static get props() {
            return {
                title:       { type: String, layout: true },
                description: { type: String, layout: true }
            };
        }
        get interactive() { return false; }
        measure() {
            this.style.height = 24 + 12 + (this.title ? 22 : 0) + (this.description ? 18 : 0);
            this.style.alignSelf = "stretch";
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            let y = 24 + 12;
            if (this.title) {
                UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.cardForeground;
                ctx.fillText(this.title, 24, y + 0.5);
                y += 22;
            }
            if (this.description) {
                UI.setFont(ctx, { fontSize: 13 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.description, 24, y + 0.5);
            }
        }
    }
    UI.define("card-header", CardHeader);

    class CardContent extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.alignSelf = "stretch";
            this.style.paddingLeft = this.style.paddingRight = 24;
            this.style.paddingTop = 16;
            this.style.paddingBottom = 24;
            this.style.rowGap = 12;
            this.style.columnGap = 12;
        }
    }
    UI.define("card-content", CardContent);

    class CardFooter extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "row";
            this.style.alignItems = "center";
            this.style.alignSelf = "stretch";
            this.style.paddingLeft = this.style.paddingRight = 24;
            this.style.paddingBottom = 20;
            this.style.rowGap = 8;
            this.style.columnGap = 8;
        }
    }
    UI.define("card-footer", CardFooter);
})();
