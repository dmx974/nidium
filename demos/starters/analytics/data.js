/* Meridian: the generated data. Everything derives from a seed, so a range always gives the same numbers. */
const COUNTRIES = [
    ["United States", "Americas"], ["Canada", "Americas"], ["Brazil", "Americas"], ["Mexico", "Americas"],
    ["Argentina", "Americas"], ["Colombia", "Americas"],
    ["United Kingdom", "Europe"], ["Germany", "Europe"], ["France", "Europe"], ["Spain", "Europe"],
    ["Italy", "Europe"], ["Sweden", "Europe"],
    ["Japan", "Asia"], ["India", "Asia"], ["South Korea", "Asia"], ["Singapore", "Asia"],
    ["Indonesia", "Asia"], ["Vietnam", "Asia"],
    ["Australia", "Pacific"], ["New Zealand", "Pacific"], ["South Africa", "Africa"], ["Nigeria", "Africa"],
    ["Kenya", "Africa"], ["Egypt", "Africa"]
];

/* Where each one is, for the globe (the capital, or a big city) */
const PLACES = [
    [38.9, -77.0], [45.4, -75.7], [-15.8, -47.9], [19.4, -99.1], [-34.6, -58.4], [4.7, -74.1],
    [51.5, -0.1], [52.5, 13.4], [48.9, 2.35], [40.4, -3.7], [41.9, 12.5], [59.3, 18.1],
    [35.7, 139.7], [28.6, 77.2], [37.6, 127.0], [1.35, 103.8], [-6.2, 106.8], [21.0, 105.8],
    [-35.3, 149.1], [-41.3, 174.8], [-25.7, 28.2], [9.1, 7.5], [-1.3, 36.8], [30.0, 31.2]
];

/* The ranges: label, number of points of the charts, and how much a country sells in it */
const RANGES = {
    "24h": { points: 24, scale: 1, unit: "hour" },
    "7d":  { points: 7,  scale: 7.4, unit: "day" },
    "30d": { points: 30, scale: 31, unit: "day" },
    "90d": { points: 12, scale: 92, unit: "week" }
};

function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/* A smooth-ish series: a base, a wave and noise */
function series(rand, n, base, amp) {
    const phase = rand() * 6, out = [];
    for (let i = 0; i < n; i++) {
        out.push(Math.max(1, Math.round(base * (1 + 0.25 * Math.sin(phase + i * 0.7) + (rand() - 0.5) * amp + i / n * 0.15))));
    }
    return out;
}

function makeRows(range) {
    const r = RANGES[range], rows = [];
    COUNTRIES.forEach(([country, region], i) => {
        const rand = seeded(1000 + i * 77 + r.points);
        const size = 0.25 + Math.pow(rand(), 2.2) * 1.9;
        const revenue = Math.round(size * 1900 * r.scale);
        const orders = Math.round(revenue / (38 + rand() * 40));
        rows.push({
            id: i, country, region, lat: PLACES[i][0], lon: PLACES[i][1], revenue, orders,
            conversion: +(1.2 + rand() * 4.6).toFixed(1),
            growth: +((rand() - 0.32) * 36).toFixed(1),
            trend: series(rand, 12, size * 100, 0.5)
        });
    });
    return rows;
}

/* The totals chart: revenue over the range */
function makeCurve(range) {
    const r = RANGES[range], rand = seeded(7 + r.points);
    return series(rand, r.points, 5200 * r.scale / r.points * 3.2, 0.55);
}

function labelsFor(range) {
    const r = RANGES[range], out = [], DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const now = new Date();
    for (let i = 0; i < r.points; i++) {
        if (r.unit == "hour") out.push(((now.getHours() - (r.points - 1 - i) + 48) % 24) + ":00");
        else if (r.unit == "day") {
            const d = new Date(now.getTime() - (r.points - 1 - i) * 86400000);
            out.push(r.points <= 7 ? DAYS[d.getDay()] : d.getDate() + "/" + (d.getMonth() + 1));
        } else out.push("W" + (i + 1));
    }
    return out;
}

const PRODUCTS = ["Aurora Pro", "Nimbus Seat", "Orbit Plan", "Delta Add-on", "Atlas Suite", "Pixel Pack"];
const money = (v) => "$" + Math.round(v).toLocaleString("en-US");
const compact = (v) => v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(1) + "k" : String(Math.round(v));

/* One event of the live feed */
let s_Feed = 1;
function makeEvent(rand = Math.random) {
    const c = COUNTRIES[Math.floor(rand() * COUNTRIES.length)][0];
    const kind = rand();
    const product = PRODUCTS[Math.floor(rand() * PRODUCTS.length)];
    const amount = Math.round(20 + Math.pow(rand(), 2) * 900);
    const e = { id: s_Feed++, country: c, time: Date.now() };
    if (kind < 0.62) Object.assign(e, { type: "order", text: product, amount });
    else if (kind < 0.8) Object.assign(e, { type: "signup", text: "New account", amount: 0 });
    else if (kind < 0.93) Object.assign(e, { type: "upgrade", text: "Upgraded to " + product, amount });
    else Object.assign(e, { type: "refund", text: "Refund: " + product, amount: -Math.round(amount / 2) });
    return e;
}

module.exports = { COUNTRIES, RANGES, makeRows, makeCurve, labelsFor, makeEvent, money, compact };
