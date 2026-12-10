/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-collapsible label="Details" open="true"> ...content... </ui-collapsible>
    The header is painted by the component, the content is its children; the height animates.
    Events: open, close. Methods: toggle(), setOpen(bool). Used by <ui-accordion-item> too.
*/
(function() {
    const HEADER = 44;
    class Collapsible extends UI.Component {
        static get props() {
            return {
                label:      { type: String },
                open:       { type: Boolean, default: false },
                bordered:   { type: Boolean, default: false },
                contentHeight: { type: Number, default: 0 }
            };
        }
        get focusable() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.paddingTop = HEADER;
            this.style.overflow = "hidden";
            this.coating = 4;
            this._h = -1;
            this.measure();
        }
        /* Height of the content: what the children take once laid out */
        contentH() {
            if (this.contentHeight) return this.contentHeight;
            let h = 0;
            for (const child of this.getChildren()) {
                const d = child.getDimensions();
                if (d && isFinite(d.top) && isFinite(d.height)) h = Math.max(h, d.top + d.height - HEADER);
            }
            return h + 12;
        }
        measure() { this.style.height = this.open ? undefined : HEADER; }
        setOpen(v) {
            if (this.open === v) return;
            if (v && this._ch) this._ch = 0;
            this.open = v;
            this.emit(v ? "open" : "close", {});
        }
        toggle() { this.setOpen(!this.open); }
        onPress() { this.toggle(); }
        propChanged(name, value) {
            if (name == "open" && !this._ch) this._ch = this.contentH();
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            if (!this._ch || !isFinite(this._ch)) this._ch = this.contentH();
            const k = this.tween("open", this.open ? 1 : 0, 220, UI.ease.inOut);
            const target = HEADER + this._ch * k;
            if (Math.abs(target - h) > 0.5 && this._h !== target) {
                this._h = target;
                setTimeout(() => { this.style.height = k >= 1 ? undefined : target; this._h = -1; }, 0);
            }
            /* The children are not clipped by the component: they fade with the height */
            if (this._fade !== k) {
                this._fade = k;
                for (const child of this.getChildren()) child.style.opacity = k;
            }
            if (this.bordered) {
                ctx.fillStyle = t.card;
                ctx.fillRect(0, 0, w, h, t.radius);
                ctx.lineWidth = 1;
                ctx.strokeStyle = t.border;
                ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);
            }
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            if (hover > 0) {
                ctx.globalAlpha = hover * 0.5;
                ctx.fillStyle = t.accent;
                ctx.fillRect(0, 0, w, HEADER, t.radius);
                ctx.globalAlpha = 1;
            }
            const font = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, font);
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, 16, HEADER / 2 + 0.5);
            /* Chevron */
            ctx.save();
            ctx.translate(w - 24, HEADER / 2);
            ctx.rotate(Math.PI * k);
            UI.drawIcon(ctx, "ion-chevron-down", 0, 0, 14, t.mutedForeground);
            ctx.restore();
            this.paintFocusRing(ctx, w, HEADER, t.radius);
        }
    }
    UI.define("collapsible", Collapsible);
})();
