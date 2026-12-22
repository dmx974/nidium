/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Two million products. None is kept: product(index) works one out from its number, the same one each
    time, as a shop asks a page of its database.
*/

export const COUNT = 2000000;

/* What a color is called, and what it is on a picture (make.js) and in a swatch */
export const COLORS = [
    { name: "Chalk", rgb: [232, 228, 218] }, { name: "Graphite", rgb: [58, 61, 66] }, { name: "Coral", rgb: [226, 98, 78] },
    { name: "Sage", rgb: [134, 156, 128] }, { name: "Ink blue", rgb: [38, 66, 122] }, { name: "Saffron", rgb: [226, 164, 42] },
    { name: "Blush", rgb: [222, 168, 164] }, { name: "Forest", rgb: [36, 86, 66] }, { name: "Clay", rgb: [176, 104, 74] },
    { name: "Sky", rgb: [122, 172, 208] }, { name: "Plum", rgb: [104, 52, 88] }, { name: "Sand", rgb: [206, 182, 144] }
];

/* One picture per kind, color and view */
export const VIEWS = 8;

export const KINDS = [
    { id: "mug", nouns: ["Mug", "Coffee Cup", "Tea Cup"], materials: ["stoneware", "porcelain", "enamel"], from: 12, to: 48 },
    { id: "bottle", nouns: ["Bottle", "Flask", "Carafe"], materials: ["steel", "glass", "aluminium"], from: 18, to: 65 },
    { id: "vase", nouns: ["Vase", "Bud Vase", "Urn"], materials: ["ceramic", "terracotta", "blown glass"], from: 24, to: 190 },
    { id: "lamp", nouns: ["Table Lamp", "Desk Lamp", "Night Light"], materials: ["brass", "steel", "opal glass"], from: 49, to: 320 },
    { id: "speaker", nouns: ["Speaker", "Room Speaker", "Radio"], materials: ["aluminium", "felt", "walnut"], from: 79, to: 540 },
    { id: "headphones", nouns: ["Headphones", "Studio Headphones", "Headset"], materials: ["aluminium", "leather", "steel"], from: 59, to: 490 },
    { id: "watch", nouns: ["Watch", "Field Watch", "Chronograph"], materials: ["steel", "titanium", "ceramic"], from: 90, to: 890 },
    { id: "stool", nouns: ["Stool", "Side Table", "Plant Stand"], materials: ["oak", "ash", "lacquered steel"], from: 69, to: 380 },
    { id: "camera", nouns: ["Camera", "Compact Camera", "Film Camera"], materials: ["magnesium", "aluminium", "leather"], from: 149, to: 1290 },
    { id: "candle", nouns: ["Candle", "Scented Candle", "Tea Light"], materials: ["soy wax", "beeswax", "glass"], from: 9, to: 58 }
];

export const PICTURES = KINDS.length * COLORS.length * VIEWS;

const RANGES = ["Aero", "Nova", "Terra", "Lumen", "Atlas", "Pine", "Echo", "Drift", "Mono", "Solis", "Harbor", "Quarry", "Fable", "Orbit", "Tundra", "Willow"];
const MAKERS = ["Oakline", "Studio Vern", "Halden", "Morrow & Fig", "Kite", "North Yard", "Pallas", "Ondo", "Twelve Hands", "Marlow"];
const OPENINGS = ["Made to be used every day", "Drawn once and never changed", "Finished by hand in small runs", "The one that stays on the table", "Built to be repaired", "Lighter than it looks"];
const DETAILS = [
    "a soft matte finish that hides fingerprints", "a weighted base that never tips", "rounded edges that sit well in the hand",
    "seams you have to look for", "a color that goes all the way through", "parts that come apart without a tool",
    "a lid that closes with a quiet click", "a surface that gets better with the years"
];
const DELIVERIES = ["Tomorrow", "In 2 days", "In 3 days", "Today before 9 pm"];

/* A number from 0 to 2^32 for this product and this question */
function draw(index, question) {
    let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(question + 1, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
}

const one = (list, index, question) => list[draw(index, question) % list.length];
const part = (index, question) => draw(index, question) / 4294967296;

export function money(cents) {
    const whole = Math.floor(cents / 100);
    return `$${whole >= 1000 ? `${Math.floor(whole / 1000)},${String(whole % 1000).padStart(3, "0")}` : whole}.${String(cents % 100).padStart(2, "0")}`;
}

export const grouped = (number) => String(number).replace(/\B(?=(\d{3})+$)/g, ",");

export function product(index) {
    const kindIndex = draw(index, 0) % KINDS.length;
    const colorIndex = draw(index, 1) % COLORS.length;
    const kind = KINDS[kindIndex], color = COLORS[colorIndex];
    const material = one(kind.materials, index, 2);
    const cents = Math.round((kind.from + (kind.to - kind.from) * part(index, 3) ** 2) * 100 / 50) * 50 - 1;
    const off = draw(index, 4) % 4 === 0 ? 10 + 5 * (draw(index, 5) % 7) : 0;
    const stock = draw(index, 6) % 60;

    return {
        index,
        title: `${one(RANGES, index, 7)} ${one(kind.nouns, index, 8)}`,
        maker: one(MAKERS, index, 9),
        description: `${one(OPENINGS, index, 10)}: ${material} in ${color.name.toLowerCase()}, with ${one(DETAILS, index, 11)} and ${one(DETAILS, index, 12)}.`,
        price: money(cents),
        before: off ? money(Math.round(cents / (1 - off / 100) / 100) * 100 - 1) : "",
        off: off ? `-${off}%` : "",
        /* Out of 5, by halves */
        stars: 6 + draw(index, 13) % 5,
        reviews: `${grouped(3 + Math.floor(part(index, 14) ** 3 * 18000))} reviews`,
        likes: Math.floor(part(index, 15) ** 4 * 9000),
        delivery: one(DELIVERIES, index, 16),
        stock: stock < 6 ? `Only ${stock + 1} left` : "In stock",
        low: stock < 6,
        reference: `No. ${grouped(index + 1)}`,
        swatches: [colorIndex, (colorIndex + 1 + draw(index, 17) % 5) % COLORS.length, (colorIndex + 6 + draw(index, 18) % 5) % COLORS.length],
        color: colorIndex,
        picture: (kindIndex * COLORS.length + colorIndex) * VIEWS + draw(index, 19) % VIEWS
    };
}

/* The product of a row of a list that starts at the product |from| */
export const productFrom = (from, row) => product((from + row) % COUNT);
