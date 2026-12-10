/* The data of Pulse: one reactive store. Everything on screen is bound to it. */
function pulseRandom(seed) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/* A daily series: a base, a weekly rhythm, a trend and noise */
function pulseSeries(days, seed, base, trend) {
    const rand = pulseRandom(seed);
    const out = [];
    for (let i = 0; i < days; i++) {
        const weekly = 1 + 0.18 * Math.sin(i / 7 * Math.PI * 2);
        out.push(Math.round(base * weekly * (1 + trend * i / days) * (0.9 + rand() * 0.2)));
    }
    return out;
}

const PULSE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PULSE_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pulseRange(days) {
    const labels = [];
    const end = new Date(2026, 11, 10);
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(end.getTime() - i * 86400000);
        labels.push(days == 7 ? PULSE_DAYS[(d.getDay() + 6) % 7] : PULSE_MONTHS[d.getMonth()] + " " + d.getDate());
    }
    return {
        labels,
        series: [
            { name: "Visitors", values: pulseSeries(days, 11 + days, 1800, 0.35) },
            { name: "Returning", values: pulseSeries(days, 31 + days, 900, 0.15), color: "info" }
        ]
    };
}

const store = reactive({
    range: "30d",
    traffic: pulseRange(30),
    revenue: [
        { name: "2025", values: pulseSeries(12, 5, 32000, 0.2), color: "info" },
        { name: "2026", values: pulseSeries(12, 9, 38000, 0.35), color: "primary" }
    ],
    sources: [
        { name: "Direct", value: 4120 },
        { name: "Organic", value: 2870 },
        { name: "Referral", value: 1810 },
        { name: "Social", value: 1290 }
    ],
    stats: [
        { label: "Revenue", value: "$48,290", delta: 12.4, spark: pulseSeries(14, 21, 300, 0.4) },
        { label: "Orders", value: "1,284", delta: 8.1, spark: pulseSeries(14, 22, 60, 0.2) },
        { label: "Customers", value: "842", delta: -2.3, spark: pulseSeries(14, 23, 40, -0.2), color: "destructive" }
    ],
    live: 214,
    liveSpark: pulseSeries(20, 24, 200, 0.1),
    orders: [
        { id: "#10482", customer: "Ada Quill", status: "Paid", amount: 249 },
        { id: "#10481", customer: "Marco Lindt", status: "Pending", amount: 89 },
        { id: "#10480", customer: "Sana Okafor", status: "Paid", amount: 1240 },
        { id: "#10479", customer: "Theo Marsh", status: "Refunded", amount: 59 },
        { id: "#10478", customer: "Iris Vega", status: "Paid", amount: 410 },
        { id: "#10477", customer: "Noor Haddad", status: "Pending", amount: 129 }
    ]
});

function pulseSetRange(range) {
    store.range = range;
    store.traffic = pulseRange(range == "7d" ? 7 : range == "30d" ? 30 : 90);
}

/* The live counter: a random walk, every 2 seconds */
const pulseLiveRand = pulseRandom(99);
function pulseTick() {
    const next = Math.max(120, Math.min(420, store.live + Math.round((pulseLiveRand() - 0.48) * 30)));
    store.live = next;
    store.liveSpark = store.liveSpark.slice(1).concat(next);
}
