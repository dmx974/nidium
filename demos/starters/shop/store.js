/*
 * Shopfront: the state of the shop as a store: the catalog, the filters, the cart and what derives from them.
 * The template and the components read it, and call its actions.
 */
const { defineStore } = require("Store");
const { shopMakeProducts } = require("./data.js");

let s_LineId = 1;

const useShop = defineStore("shopfront", {
    state: () => ({
        products: shopMakeProducts(),
        query: "",
        filters: { min: 0, max: 300, rating: 0, cats: { Shoes: true, Bags: true, Watches: true, Home: true, Audio: true } },
        sort: "featured",
        selected: 0,
        cart: [],
        orders: 0
    }),

    getters: {
        filtered() {
            const f = this.filters, q = this.query.trim().toLowerCase();
            const list = this.products.filter((p) =>
                f.cats[p.cat] && p.price >= f.min && p.price <= f.max && p.rating >= f.rating && (!q || p.name.toLowerCase().includes(q)));
            switch (this.sort) {
                case "price-asc":  list.sort((a, b) => a.price - b.price); break;
                case "price-desc": list.sort((a, b) => b.price - a.price); break;
                case "rating":     list.sort((a, b) => b.rating - a.rating); break;
            }
            return list;
        },
        count() { return this.cart.reduce((n, l) => n + l.qty, 0); },
        subtotal() { return this.cart.reduce((n, l) => n + this.product(l.pid).price * l.qty, 0); },
        shipping() { return this.cart.length == 0 || this.subtotal >= 150 ? 0 : 9; },
        tax() { return Math.round(this.subtotal * 0.08 * 100) / 100; },
        total() { return this.subtotal + this.shipping + this.tax; }
    },

    actions: {
        product(id) { return this.products.find((p) => p.id === id); },
        /* Cart lines: { id, pid, size, color, qty }; the same product, size and color make one line */
        addToCart(pid, size, color, qty) {
            const line = this.cart.find((l) => l.pid === pid && l.size === size && l.color === color);
            if (line) line.qty += qty;
            else this.cart.push({ id: s_LineId++, pid, size, color, qty });
        },
        removeLine(id) {
            const i = this.cart.findIndex((l) => l.id === id);
            if (i >= 0) this.cart.splice(i, 1);
        },
        checkout() {
            this.cart.splice(0);
            this.orders++;
            return 1000 + this.orders;
        }
    }
});

module.exports = { useShop };
