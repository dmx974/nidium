/* The data of Shopfront: the catalog (a module, see store.js for the state). */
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

const shopMoney = (v) => "$" + (Math.round(v * 100) / 100).toFixed(2);

module.exports = { SHOP_CATS, SHOP_COLORS, shopMakeProducts, shopMoney };
