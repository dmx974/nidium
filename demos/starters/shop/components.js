/* Shopfront components: the generative art, a product card, a cart line, the totals. */
const { SHOP_COLORS, shopMoney } = require("./data.js");
const { useShop } = require("./store.js");
{
    const shop = useShop();
    const hsl = (h, s, l) => `hsl(${((h % 360) + 360) % 360}, ${s}, ${l})`;

    /* A generative product picture: a gradient, a big shape and blobs, all from the hue and shape of the product */
    UI.shopArt = function(ctx, x, y, w, h, p, variant = 0, radius = 12) {
        const hue = p.hue + variant * 32;
        const g = ctx.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, hsl(hue, 75, 80));
        g.addColorStop(1, hsl(hue + 35, 70, 58));
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h, radius);
        const m = Math.min(w, h), cx = x + w / 2, cy = y + h / 2;
        ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
        ctx.beginPath(); ctx.arc(x + w * (0.2 + 0.1 * variant), y + h * 0.25, m * 0.16, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x + w * 0.78, y + h * (0.78 - 0.08 * variant), m * 0.17, 0, Math.PI * 2); ctx.fill();
        ctx.shadowColor = "rgba(0, 0, 0, 0.25)"; ctx.shadowBlur = m * 0.1; ctx.shadowOffsetY = m * 0.04;
        ctx.fillStyle = hsl(hue + 180, 60, 96);
        const s = m * 0.36;
        switch ((p.shape + variant) % 4) {
            case 0: ctx.beginPath(); ctx.arc(cx, cy, s, 0, Math.PI * 2); ctx.fill(); break;
            case 1: ctx.fillRect(cx - s, cy - s, s * 2, s * 2, s * 0.3); break;
            case 2:
                ctx.beginPath(); ctx.moveTo(cx, cy - s * 1.1); ctx.lineTo(cx + s * 1.1, cy + s * 0.8); ctx.lineTo(cx - s * 1.1, cy + s * 0.8);
                ctx.closePath(); ctx.fill(); break;
            default: ctx.fillRect(cx - s * 1.3, cy - s * 0.55, s * 2.6, s * 1.1, s * 0.55);
        }
        ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
        ctx.fillStyle = hsl(hue, 70, 45);
        ctx.beginPath(); ctx.arc(cx, cy, s * 0.28, 0, Math.PI * 2); ctx.fill();
    };

    UI.shopStars = function(ctx, x, y, rating, size = 13) {
        for (let i = 0; i < 5; i++) {
            ctx.globalAlpha = rating >= i + 0.75 ? 1 : rating >= i + 0.25 ? 0.6 : 0.2;
            UI.drawIcon(ctx, "ion-star", x + i * (size + 2) + size / 2, y, size, UI.theme.warning);
        }
        ctx.globalAlpha = 1;
    };

    /* <ui-shop-art pid variant>: the picture alone (gallery slides, thumbnails) */
    class ShopArt extends UI.Component {
        static get props() {
            return { pid: { type: Number }, variant: { type: Number, default: 0 }, round: { type: Number, default: 12 } };
        }
        get interactive() { return false; }
        paint(ctx, w, h) {
            const p = shop.product(this.pid);
            p && UI.shopArt(ctx, 0, 0, w, h, p, this.variant, this.round);
        }
    }
    UI.define("shop-art", ShopArt);

    /* <ui-shop-card pid>: a product of the grid; a press opens it */
    class ShopCard extends UI.Component {
        static get props() { return { pid: { type: Number } }; }
        constructor(attributes) {
            super(attributes);
            this.coating = 20;
            this.style.width = 224;
            this.style.height = 312;
            this.style.flexShrink = 0;
        }
        paint(ctx, w, h) {
            const t = UI.theme, p = shop.product(this.pid);
            if (!p) return;
            const lift = this.tween("lift", this.hovered ? 1 : 0, 160);
            const dy = -3 * lift;
            ctx.shadowColor = t.name == "light" ? UI.alpha(t.shadow, 0.08 + 0.06 * lift) : t.shadow;
            ctx.shadowBlur = 8 + 14 * lift; ctx.shadowOffsetY = 2 + 6 * lift;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, dy, w, h, 14);
            ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.lineWidth = 1; ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, dy + 0.5, w - 1, h - 1, 14);
            UI.shopArt(ctx, 8, dy + 8, w - 16, 188, p, 0, 10);
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 15, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.cardForeground;
            ctx.fillText(p.name, 14, dy + 216);
            UI.setFont(ctx, { fontSize: 12 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(p.cat, 14, dy + 236);
            UI.shopStars(ctx, 14, dy + 262, p.rating, 12);
            UI.setFont(ctx, { fontSize: 12 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(`(${p.reviews})`, 14 + 5 * 14 + 4, dy + 262.5);
            const pf = { fontSize: 17, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, pf);
            ctx.fillStyle = t.cardForeground;
            const price = "$" + p.price;
            ctx.fillText(price, w - 14 - UI.measureText(price, pf), dy + 284);
        }
    }
    UI.define("shop-card", ShopCard);

    /* <ui-shop-line lid>: a line of the cart: thumbnail, name, options, quantity stepper, price, remove */
    class ShopLine extends UI.Component {
        static get props() { return { lid: { type: Number } }; }
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.height = 88;
            this._stop = watchEffect(() => { const l = this.line(); l && l.qty; this.requestPaint(); });
        }
        line() { return shop.cart.find((l) => l.id === this.lid); }
        /* Zones in the line: "-" and "+" of the stepper, and the remove cross */
        zoneAt(x, y, w) {
            if (y > 44 && y < 76) {
                if (x >= 72 && x < 100) return "minus";
                if (x >= 128 && x < 156) return "plus";
            }
            if (x > w - 30 && y < 36) return "remove";
            return null;
        }
        onPress(e) {
            const l = this.line();
            if (!l || e.layerX === undefined) return;
            const z = this.zoneAt(e.layerX, e.layerY, this.getDimensions().width);
            if (z == "plus") l.qty++;
            else if (z == "minus") { l.qty > 1 ? l.qty-- : shop.removeLine(l.id); }
            else if (z == "remove") shop.removeLine(l.id);
        }
        paint(ctx, w, h) {
            const t = UI.theme, l = this.line(), p = l && shop.product(l.pid);
            if (!p) return;
            UI.shopArt(ctx, 0, 8, 64, 64, p, SHOP_COLORS.indexOf(l.color), 10);
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText(p.name, 76, 18);
            UI.setFont(ctx, { fontSize: 12 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(`${l.color} · ${l.size}`, 76, 36);
            /* Stepper */
            const y = 60;
            ctx.strokeStyle = t.input; ctx.lineWidth = 1;
            ctx.strokeRect(72.5, y - 13.5, 83, 27, 8);
            UI.drawIcon(ctx, "ion-minus", 86, y, 12, t.foreground);
            UI.drawIcon(ctx, "ion-plus", 142, y, 12, t.foreground);
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            const q = String(l.qty);
            ctx.fillText(q, 114 - UI.measureText(q, { fontSize: 14, fontFamily: t.fontFamilyStrong }) / 2, y + 0.5);
            const price = shopMoney(p.price * l.qty);
            ctx.fillText(price, w - UI.measureText(price, { fontSize: 14, fontFamily: t.fontFamilyStrong }), y + 0.5);
            UI.drawIcon(ctx, "ion-close", w - 10, 18, 14, t.mutedForeground);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, h - 1, w, 1);
        }
    }
    UI.define("shop-line", ShopLine);

    /* <ui-shop-totals>: subtotal, shipping, tax, total of the cart */
    class ShopTotals extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.height = 118;
            this._stop = watchEffect(() => { shop.total; this.requestPaint(); });
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            const rows = [["Subtotal", shopMoney(shop.subtotal)], ["Shipping", shop.shipping ? shopMoney(shop.shipping) : "Free"],
                          ["Tax (8%)", shopMoney(shop.tax)]];
            ctx.textBaseline = "middle";
            let y = 14;
            for (const [k, v] of rows) {
                UI.setFont(ctx, { fontSize: 13 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(k, 0, y);
                ctx.fillText(v, w - UI.measureText(v, { fontSize: 13 }), y);
                y += 22;
            }
            ctx.fillStyle = t.border;
            ctx.fillRect(0, y - 4, w, 1);
            const f = { fontSize: 16, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, f);
            ctx.fillStyle = t.foreground;
            const v = shopMoney(shop.total);
            ctx.fillText("Total", 0, y + 16);
            ctx.fillText(v, w - UI.measureText(v, f), y + 16);
        }
    }
    UI.define("shop-totals", ShopTotals);
}
