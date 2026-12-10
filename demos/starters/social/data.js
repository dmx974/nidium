/* The data of Chirp: one reactive store. The components read it, the actions change it. */
const CHIRP_PEOPLE = [
    ["Ada Quill", "adaquill"], ["Marco Lindt", "marcolindt"], ["Sana Okafor", "sana_o"], ["Theo Marsh", "theomarsh"],
    ["Iris Vega", "irisvega"], ["Noor Haddad", "noorh"], ["Jonas Berg", "jberg"], ["Mei Tanaka", "meitanaka"],
    ["Luca Ferro", "lucaferro"], ["Zoe Park", "zoepark"], ["Omar Reyes", "omarreyes"], ["Lena Voss", "lenavoss"]
];
const CHIRP_TEXTS = [
    "Shipped the new renderer today. Every element paints itself, and nothing leaves the GPU.",
    "Hot take: a good empty state is worth more than a fancy dashboard.",
    "Coffee, a quiet office and a failing test that finally turned green. Perfect morning.",
    "Reading about how layout engines resolve percentages against padding boxes. Fascinating and slightly cursed.",
    "Does anyone else keep a notebook next to the keyboard for ideas that arrive at the worst time?",
    "Frame budget at 120 Hz is 8.3 ms. Every allocation counts, every texture upload is a negotiation.",
    "Small things that make an app feel fast: instant feedback, no layout jumps, smooth scrolling that never stutters.",
    "New desk, new keyboard, same bugs.",
    "Wrote 200 lines of code today and deleted 400. Best day of the week.",
    "If your loading spinner is the first thing users remember about your app, something went wrong upstream.",
    "Walking meetings are underrated. Ideas show up when the legs move.",
    "Typography tip: line height 1.5 for body text, 1.2 for headings, and never trust the default.",
    "Reminder to everyone shipping on Friday afternoon: you are braver than I am.",
    "The best code review comment I got this year: \"what happens when this list has ten thousand items?\"",
    "Sunset from the roof tonight. No filter needed.",
    "Spent an hour on a one pixel misalignment. Worth it.",
    "Our design tokens now live in a single reactive object. Changing the theme repaints everything in one frame.",
    "Learning to cook risotto. So far it is mostly stirring and doubting myself."
];
const CHIRP_TIMES = ["now", "2m", "9m", "24m", "1h", "2h", "3h", "5h", "8h", "11h", "14h", "1d", "2d"];

/* A small deterministic generator: the feed is the same at each start */
function chirpRandom(seed) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function chirpMakePosts(count) {
    const rand = chirpRandom(7);
    const posts = [];
    for (let i = 0; i < count; i++) {
        const [name, handle] = CHIRP_PEOPLE[Math.floor(rand() * CHIRP_PEOPLE.length)];
        posts.push({
            id: i + 1,
            name,
            handle,
            time: i === 0 ? "now" : CHIRP_TIMES[Math.min(CHIRP_TIMES.length - 1, 1 + Math.floor(i / 4))],
            text: CHIRP_TEXTS[Math.floor(rand() * CHIRP_TEXTS.length)],
            image: rand() < 0.3 ? Math.floor(rand() * 360) : -1,
            replies: Math.floor(rand() * 40),
            reposts: Math.floor(rand() * 120),
            likes: Math.floor(rand() * 900),
            liked: false,
            reposted: false
        });
    }
    return posts;
}

const store = reactive({
    posts: chirpMakePosts(50),
    nextId: 51,
    notifications: 3,
    me: { name: "You", handle: "you" },
    trends: [
        ["Technology", "#NativeUI", "12.4K chirps"],
        ["Design", "#TypographyTuesday", "8,210 chirps"],
        ["Trending", "120 Hz", "5,932 chirps"],
        ["Science", "#OpenSource", "3,418 chirps"]
    ],
    follow: [
        { name: "Nina Aldous", handle: "ninaaldous", following: false },
        { name: "Kai Moreau", handle: "kaimoreau", following: false },
        { name: "Priya Shah", handle: "priyashah", following: true }
    ]
});

function chirpAdd(text) {
    store.posts.unshift({
        id: store.nextId++, name: store.me.name, handle: store.me.handle, time: "now", text,
        image: -1, replies: 0, reposts: 0, likes: 0, liked: false, reposted: false
    });
}
