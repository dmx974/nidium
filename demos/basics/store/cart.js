/* The store of the cart, shared by the components that import it, and saved between two runs */
const { defineStore } = require("Store");

const useCart = defineStore("cart", {
    state: () => ({ items: [] }),
    getters: {
        count: (state) => state.items.reduce((n, item) => n + item.qty, 0),
        total: (state) => state.items.reduce((t, item) => t + item.qty * item.price, 0)
    },
    actions: {
        add(product) {
            const item = this.items.find((i) => i.name == product.name);
            if (item) item.qty++;
            else this.items.push({ name: product.name, price: product.price, qty: 1 });
        },
        clear() {
            this.items = [];
        }
    },
    persist: "demo-cart"
});

module.exports = { useCart };
