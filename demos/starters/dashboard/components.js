/* <ui-pulse-stat label value delta>: a stat card; its child (a sparkline) goes under the painted text. */
{
    class PulseStat extends UI.Component {
        static get props() {
            return {
                label: { type: String },
                value: { type: String },
                delta: { type: Number, default: 0 },
                live:  { type: Boolean, default: false }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.coating = 24;
            this.style.flexDirection = "column";
            this.style.flexShrink = 0;
            this.style.paddingTop = 78;
            this.style.paddingLeft = 16;
            this.style.paddingRight = 16;
            this.style.paddingBottom = 12;
            this.style.height = 132;
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.shadowColor = t.name == "light" ? UI.alpha(t.shadow, 0.08) : t.shadow; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h, 12);
            ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1; ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 13 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(this.label, 16, 24);
            const bf = { fontSize: 26, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, bf);
            ctx.fillStyle = t.cardForeground;
            ctx.fillText(this.value, 16, 54);
            if (this.live) {
                /* A pulsing dot */
                const k = (Date.now() % 1600) / 1600;
                ctx.fillStyle = UI.alpha(t.success, 0.35 * (1 - k));
                ctx.beginPath(); ctx.arc(w - 22, 24, 4 + 8 * k, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = t.success;
                ctx.beginPath(); ctx.arc(w - 22, 24, 4, 0, Math.PI * 2); ctx.fill();
                this._uiRepaintSoon();
            } else {
                const down = this.delta < 0, c = down ? t.destructive : t.success;
                const text = Math.abs(this.delta).toFixed(1) + "%";
                const f = { fontSize: 12, fontFamily: t.fontFamilyStrong };
                const bw = UI.measureText(text, f) + 30;
                ctx.fillStyle = UI.alpha(c, 0.14);
                ctx.fillRect(w - 16 - bw, 14, bw, 22, 11);
                UI.drawIcon(ctx, down ? "ion-arrow-down-b" : "ion-arrow-up-b", w - 16 - bw + 12, 25, 11, c);
                UI.setFont(ctx, f);
                ctx.fillStyle = c;
                ctx.fillText(text, w - 16 - bw + 22, 25.5);
            }
        }
    }
    UI.define("pulse-stat", PulseStat);
}
