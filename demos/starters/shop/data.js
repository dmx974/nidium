/* The data of Shopfront: products, filters, cart, all in one reactive store. */
function shopRandom(seed) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

const SHOP_CATS = {
    Shoes:     { nouns: ["Runner", "Sneaker", "Trainer", "Loafer"], sizes: ["38", "39", "40", "41", "42", "43"] },
    Bags:      { nouns: ["Backpack", "Tote", "Satchel", "Duffel"], sizes: ["S", "M", "L"] },
    Watches:   { nouns: ["Chronograph", "Field Watch", "Diver", "Classic"], sizes: ["38 mm", "42 mm"] },
    Home:      { nouns: ["Lamp", "Vase", "Throw", "Mug Set"], sizes: ["Small", "Large"] },
    Audio:     { nouns: ["Headphones", "Speaker", "Earbuds", "Turntable"], sizes: ["Standard"] }
};
const SHOP_COLORS = ["Midnight", "Coral", "Sage", "Sand"];
const SHOP_ADJ = ["Aero", "Nova", "Terra", "Lumen", "Atlas", "Pine", "Echo", "Drift", "Mono", "Solis"];

function shopMakeProducts() {
    const rand = shopRandom(42);
    const products = [];
    let id = 1;
    for (const cat of Object.keys(SHOP_CATS)) {
        for (let i = 0; i < 6; i++) {
            const nouns = SHOP_CATS[cat].nouns;
            products.push({
                id: id++,
                cat,
                name: SHOP_ADJ[Math.floor(rand() * SHOP_ADJ.length)] + " " + nouns[i % nouns.length],
                price: Math.round(18 + rand() * rand() * 280),
                rating: Math.round((3 + rand() * 2) * 10) / 10,
                reviews: Math.floor(10 + rand() * 900),
                hue: Math.floor(rand() * 360),
                shape: Math.floor(rand() * 4),
                blurb: "A carefully made " + nouns[i % nouns.length].toLowerCase() + " in four colors. Free returns within 30 days."
            });
        }
    }
    return products;
}

const store = reactive({
    products: shopMakeProducts(),
    query: "",
    filters: { min: 0, max: 300, rating: 0, cats: { Shoes: true, Bags: true, Watches: true, Home: true, Audio: true } },
    sort: "featured",
    selected: 0,
    cart: [],
    orders: 0
});

const shopProduct = (id) => store.products.find((p) => p.id === id);

const shopFiltered = computed(() => {
    const f = store.filters, q = store.query.trim().toLowerCase();
    const list = store.products.filter((p) =>
        f.cats[p.cat] && p.price >= f.min && p.price <= f.max && p.rating >= f.rating && (!q || p.name.toLowerCase().includes(q)));
    switch (store.sort) {
        case "price-asc":  list.sort((a, b) => a.price - b.price); break;
        case "price-desc": list.sort((a, b) => b.price - a.price); break;
        case "rating":     list.sort((a, b) => b.rating - a.rating); break;
    }
    return list;
});

/* Cart: lines { id, pid, size, color, qty } */
const cartCount = computed(() => store.cart.reduce((n, l) => n + l.qty, 0));
const cartSubtotal = computed(() => store.cart.reduce((n, l) => n + shopProduct(l.pid).price * l.qty, 0));
const cartShipping = computed(() => store.cart.length == 0 || cartSubtotal.value >= 150 ? 0 : 9);
const cartTax = computed(() => Math.round(cartSubtotal.value * 0.08 * 100) / 100);
const cartTotal = computed(() => cartSubtotal.value + cartShipping.value + cartTax.value);
const shopMoney = (v) => "$" + (Math.round(v * 100) / 100).toFixed(2);

let shopLineId = 1;
function cartAdd(pid, size, color, qty) {
    const line = store.cart.find((l) => l.pid === pid && l.size === size && l.color === color);
    if (line) line.qty += qty;
    else store.cart.push({ id: shopLineId++, pid, size, color, qty });
}
function cartRemove(id) {
    const i = store.cart.findIndex((l) => l.id === id);
    if (i >= 0) store.cart.splice(i, 1);
}
