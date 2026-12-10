/*
 * Streamline: the data, the generative thumbnails and the components of the video starter.
 * Defined in an <assets> script: it runs before the layout is created.
 */

/* ---------------------------------------------------------------- Data */

const CATEGORIES = ["All", "Music", "Gaming", "Science", "Travel", "Cooking", "Tech", "Sports"];

const CHANNELS = [
    "Northlight", "Pixel Orchard", "Quiet Harbor", "Atlas & Co", "Neon Kitchen", "The Long Walk",
    "Static Bloom", "Open Circuit", "Paper Moon", "Daily Orbit", "Brass Lab", "Fieldnotes"
];

const WORDS = {
    Music: ["Midnight Loops", "Lo-fi Beats to Code To", "Live in the Studio", "Acoustic Sessions", "Synth Waves Mix", "Piano for Rainy Days"],
    Gaming: ["Speedrun in 12 Minutes", "Hidden Levels Explained", "Building a Tiny Village", "Boss Fight, No Damage", "Retro Console Tour", "Co-op Night Highlights"],
    Science: ["How Tides Really Work", "A Tour of the Deep Ocean", "Why the Sky Changes Color", "Inside a Neutron Star", "The Math of Honeycombs", "Growing Crystals at Home"],
    Travel: ["48 Hours in the Mountains", "Slow Train Across the Coast", "Street Markets After Dark", "A Week on a Tiny Island", "Walking the Old Roads", "Sunrise Over the Desert"],
    Cooking: ["Perfect Bread Without Kneading", "Five Sauces in Ten Minutes", "Night Market Noodles", "A Calm Sunday Soup", "Fermenting Everything", "The Crispiest Potatoes"],
    Tech: ["Building a Keyboard from Scratch", "Why Small Rust Programs Fly", "A GPU Explained Slowly", "Rendering Without a Browser", "Writing a Tiny Compiler", "Open Hardware Teardown"],
    Sports: ["The Perfect Free Kick", "Marathon Training Week by Week", "Climbing Without Fear", "Slow Motion Highlights", "Skate Park Sessions", "Cycling the Alps"]
};

const COMMENTS = [
    ["Mara", "This is exactly what I needed today, thank you for sharing."],
    ["Theo", "The part around the middle is beautifully done. Watched it three times already."],
    ["Lina", "Anyone else here after the recommendation? Great find."],
    ["Oscar", "Can you make a longer version of this? I would happily watch an hour of it, honestly."],
    ["Priya", "Subscribed. The editing keeps getting better with every upload."],
    ["Jules", "Nice! Greetings from the other side of the world."]
];

let s_Seed = 11;
const rnd = () => (s_Seed = (s_Seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (a) => a[Math.floor(rnd() * a.length)];

const VIDEOS = [];
for (let i = 0; i < 40; i++) {
    const category = CATEGORIES[1 + (i % 7)];
    const title = WORDS[category][Math.floor(i / 7) % 6] + (i >= 42 ? "" : (i > 17 && i % 3 == 0 ? ": Part " + (2 + (i % 4)) : ""));
    const views = Math.floor(2000 + rnd() * rnd() * 4000000);
    VIDEOS.push({
        id: i,
        title,
        category,
        channel: CHANNELS[(i * 5 + 3) % CHANNELS.length],
        views,
        age: pick(["3 hours ago", "1 day ago", "2 days ago", "5 days ago", "2 weeks ago", "1 month ago", "6 months ago"]),
        duration: 95 + Math.floor(rnd() * 1500),
        hue: Math.floor(rnd() * 360),
        seed: i * 7919 + 13,
        likes: Math.floor(views * (0.02 + rnd() * 0.05)),
        description: "A calm, generated description for \"" + title + "\". " +
            "Chapters, credits and links would go here. Thanks for watching, and see you in the next one."
    });
}

const store = reactive({
    page: "home",
    category: "All",
    query: "",
    current: 0,
    playing: false,
    time: 0,
    volume: 70,
    subscribed: {},
    liked: {},
    disliked: {}
});

const fmtViews = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M views" : n >= 1e3 ? Math.round(n / 1e3) + "K views" : n + " views";
const fmtCount = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n);
const fmtTime = (s) => { s = Math.floor(s); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); };

function visibleVideos() {
    const q = store.query.trim().toLowerCase();
    return VIDEOS.filter((v) => (store.category == "All" || v.category == store.category) &&
        (!q || v.title.toLowerCase().indexOf(q) >= 0 || v.channel.toLowerCase().indexOf(q) >= 0));
}

/* ------------------------------------------------------------ Drawing */

function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return `rgb(${f(0)}, ${f(8)}, ${f(4)})`;
}

function prng(seed) {
    let s = seed;
    return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

/* A generated picture for a video: gradient, drifting shapes, a short headline. t is the animation phase (seconds). */
function drawThumb(ctx, x, y, w, h, v, t, radius) {
    const r = prng(v.seed);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    /* A rounded clip */
    const rr = radius || 0;
    if (rr) {
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y); ctx.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
        ctx.lineTo(x + w, y + h - rr); ctx.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
        ctx.lineTo(x + rr, y + h); ctx.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
        ctx.lineTo(x, y + rr); ctx.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
        ctx.closePath();
    }
    ctx.clip();

    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, hsl(v.hue, 70, 34));
    g.addColorStop(1, hsl(v.hue + 50 + r() * 40, 75, 16));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    const shapes = 5 + Math.floor(r() * 4);
    for (let i = 0; i < shapes; i++) {
        const sx = r(), sy = r(), size = 0.12 + r() * 0.3, kind = Math.floor(r() * 3), speed = 0.2 + r() * 0.6;
        const px = x + ((sx + Math.sin(t * speed + i) * 0.04) % 1) * w;
        const py = y + (sy + Math.cos(t * speed * 0.8 + i) * 0.05) * h;
        const s = size * h;
        ctx.fillStyle = hsl(v.hue + 20 + i * 25, 80, 55);
        ctx.globalAlpha = 0.16 + r() * 0.22;
        ctx.beginPath();
        if (kind == 0) {
            ctx.arc(px, py, s, 0, Math.PI * 2);
        } else if (kind == 1) {
            ctx.moveTo(px, py - s); ctx.lineTo(px + s, py + s); ctx.lineTo(px - s, py + s); ctx.closePath();
        } else {
            ctx.rect(px - s, py - s * 0.6, s * 2, s * 1.2);
        }
        ctx.fill();
    }
    ctx.globalAlpha = 1;

    /* The headline: the whole title, in at most 2 lines (the font shrinks until it fits) */
    const text = v.title.toUpperCase(), maxW = w * 0.86;
    let size = Math.max(11, Math.round(h * 0.17)), f, lines;
    for (;;) {
        f = { fontSize: size, fontFamily: UI.theme.fontFamilyStrong };
        lines = UI.wrapText(text, maxW, f);
        if (lines.length <= 2 || size <= 9) break;
        size--;
    }
    lines = ellipsizeLines(text, maxW, f, 2);
    const lh = size * 1.15;
    UI.setFont(ctx, f);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.textBaseline = "middle";
    lines.forEach((l, i) => ctx.fillText(l, x + w * 0.07, y + h * 0.5 + (i - (lines.length - 1) / 2) * lh));
    ctx.restore();
}

function ellipsizeLines(text, width, font, maxLines) {
    const lines = UI.wrapText(text, width, font);
    if (lines.length <= maxLines) return lines;
    const out = lines.slice(0, maxLines);
    let last = out[maxLines - 1] + "...";
    while (last.length > 4 && UI.measureText(last, font) > width) last = last.slice(0, -4) + "...";
    out[maxLines - 1] = last;
    return out;
}

function drawAvatar(ctx, cx, cy, r, name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    ctx.fillStyle = hsl(h % 360, 55, 38);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    const f = { fontSize: Math.round(r * 0.9), fontFamily: UI.theme.fontFamilyStrong };
    UI.setFont(ctx, f);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    const ini = name[0].toUpperCase();
    ctx.fillText(ini, cx - UI.measureText(ini, f) / 2, cy + 1);
}

function durationBadge(ctx, x, y, text) {
    const f = { fontSize: 12, fontFamily: UI.theme.fontFamilyStrong };
    UI.setFont(ctx, f);
    const w = UI.measureText(text, f) + 12;
    ctx.fillStyle = "rgba(0,0,0,0.78)";
    ctx.fillRect(x - w, y - 22, w, 18, 5);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x - w + 6, y - 12.5);
}

/* ---------------------------------------------------------- Components */

{
    /* A card of the grid */
    class VideoCard extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.v = null;
            this.cw = 280;
        }
        setVideo(v) { this.v = v; }
        setWidth(w) {
            this.cw = w;
            this.style.width = w;
            this.style.height = Math.round(w * 9 / 16) + 102;
            this.requestPaint();
        }
        onPress() { openVideo(this.v.id); }

        paint(ctx, w, h) {
            const v = this.v, t = UI.theme;
            if (!v) return;
            const th = Math.round(w * 9 / 16);
            const hover = this.tween("hover", this.hovered ? 1 : 0, 160);
            const phase = this.hovered ? (Date.now() - (this._enter || (this._enter = Date.now()))) / 1000 : 0;
            if (!this.hovered) this._enter = 0;

            /* The thumbnail grows a little on hover and animates */
            const grow = hover * 4;
            drawThumb(ctx, -grow, -grow * 0.5, w + grow * 2, th + grow, v, phase * 3, 12);
            durationBadge(ctx, w - 8, th - 4, fmtTime(v.duration));

            if (hover > 0.01) {
                /* The preview progress: a bar filling while the pointer stays */
                const p = (phase % 6) / 6;
                ctx.globalAlpha = hover;
                ctx.fillStyle = "rgba(255,255,255,0.25)";
                ctx.fillRect(10, th - 8, w - 20, 3, 1.5);
                ctx.fillStyle = t.primary;
                ctx.fillRect(10, th - 8, (w - 20) * p, 3, 1.5);
                ctx.globalAlpha = 1;
                this._uiRepaintSoon();
            }

            drawAvatar(ctx, 18, th + 30, 18, v.channel);
            const tf = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            const lines = ellipsizeLines(v.title, w - 48, tf, 2);
            UI.setFont(ctx, tf);
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            lines.forEach((l, i) => ctx.fillText(l, 46, th + 22 + i * 19));
            const sf = { fontSize: 12.5, fontFamily: t.fontFamily };
            UI.setFont(ctx, sf);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(v.channel, 46, th + 22 + lines.length * 19 + 1);
            ctx.fillText(fmtViews(v.views) + "  ·  " + v.age, 46, th + 22 + lines.length * 19 + 19);
        }
    }
    UI.define("video-card", VideoCard);

    /* A recommendation: a small thumbnail and the text on its right */
    class RecCard extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 100;
            this.style.width = 380;
            this.v = null;
        }
        setVideo(v) { this.v = v; }
        onPress() { openVideo(this.v.id); }
        paint(ctx, w, h) {
            const v = this.v, t = UI.theme;
            if (!v) return;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 140);
            if (hover > 0.01) {
                ctx.globalAlpha = hover;
                ctx.fillStyle = t.accent;
                ctx.fillRect(-6, -4, w + 12, h + 4, 12);
                ctx.globalAlpha = 1;
            }
            drawThumb(ctx, 0, 0, 160, 90, v, 0, 10);
            durationBadge(ctx, 156, 88, fmtTime(v.duration));
            const tf = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, tf);
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ellipsizeLines(v.title, w - 176, tf, 2).forEach((l, i) => ctx.fillText(l, 172, 16 + i * 19));
            const sf = { fontSize: 12.5, fontFamily: t.fontFamily };
            UI.setFont(ctx, sf);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(v.channel, 172, 58);
            ctx.fillText(fmtViews(v.views) + "  ·  " + v.age, 172, 76);
        }
    }
    UI.define("rec-card", RecCard);

    /* A comment, its text wrapped to the width it is given */
    class CommentRow extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.c = null;
        }
        setComment(c, w) {
            this.c = c;
            this.setWidth(w);
        }
        setWidth(w) {
            const f = { fontSize: 14, fontFamily: UI.theme.fontFamily };
            this.lines = UI.wrapText(this.c[1], w - 52, f);
            this.style.height = 34 + this.lines.length * 20 + 14;
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const t = UI.theme, c = this.c;
            if (!c) return;
            drawAvatar(ctx, 18, 20, 18, c[0]);
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.textBaseline = "middle";
            ctx.fillText("@" + c[0].toLowerCase(), 48, 12);
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
            ctx.fillStyle = t.foreground;
            this.lines.forEach((l, i) => ctx.fillText(l, 48, 36 + i * 20));
        }
    }
    UI.define("comment-row", CommentRow);

    /* The player: a generative picture that animates while playing */
    class Player extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.width = 800;
            this.style.height = 450;
        }
        onPress() { togglePlay(); }
        paint(ctx, w, h) {
            const v = VIDEOS[store.current], t = UI.theme;
            drawThumb(ctx, 0, 0, w, h, v, store.time, 14);
            /* A vignette and the big play symbol when paused */
            ctx.fillStyle = "rgba(0,0,0,0.18)";
            ctx.fillRect(0, h - 60, w, 60);
            const k = this.tween("pause", store.playing ? 0 : 1, 200);
            if (k > 0.01) {
                ctx.globalAlpha = k;
                ctx.fillStyle = "rgba(0,0,0,0.55)";
                ctx.beginPath(); ctx.arc(w / 2, h / 2, 38, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = "#ffffff";
                ctx.beginPath();
                ctx.moveTo(w / 2 - 12, h / 2 - 18); ctx.lineTo(w / 2 + 20, h / 2); ctx.lineTo(w / 2 - 12, h / 2 + 18);
                ctx.closePath(); ctx.fill();
                ctx.globalAlpha = 1;
            }
            if (store.playing) this._uiRepaintSoon();
        }
    }
    UI.define("player", Player);
}
