/*
 * Tempo: the data, the generative covers and the components of the music starter.
 * Defined in an <assets> script: it runs before the layout is created.
 */

/* ---------------------------------------------------------------- Data */

const ARTISTS = ["Luma Reyes", "The Quiet Engines", "Nova Kessler", "Hollow Pines", "Mina Okoye", "Velvet Static",
                 "Arlo & The Tides", "Juno Park", "Paper Satellites", "Dax Moreau"];
const ALBUMS = ["Afterglow", "Slow Orbit", "Paper Lanterns", "Night Shift", "Low Tide", "Signal Fires",
                "Soft Machines", "Wildflower Hours", "Blue Hour", "Static Bloom", "Open Roads", "Half Light"];
const T1 = ["Midnight", "Golden", "Slow", "Neon", "Quiet", "Electric", "Paper", "Hollow", "Velvet", "Distant", "Silver", "Wild"];
const T2 = ["Drive", "Harbor", "Hours", "Signals", "Lights", "Rivers", "Echoes", "Garden", "Skyline", "Weather", "Letters", "Runway"];

const LYRICS = [
    "Lights on the water, slow and wide", "I keep the radio low tonight", "Every street is a quiet line",
    "We were never in a hurry", "Paper boats on a silver tide", "Hold the moment, let it stay",
    "Windows glow along the hill", "Say the words you never said", "Static in the evening air",
    "Carry me past the last streetlight", "Count the stars, lose the time", "Nothing here is far away",
    "Morning breaks the city open", "Dance until the engines sleep", "Fold the map and fade out slow",
    "Stay a little longer, stay"
];

let s_Seed = 5;
const rnd = () => (s_Seed = (s_Seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const TRACKS = [];
for (let i = 0; i < 80; i++) {
    TRACKS.push({
        id: i,
        title: T1[i % 12] + " " + T2[(i * 5 + Math.floor(i / 12)) % 12],
        artist: ARTISTS[(i * 3 + 1) % ARTISTS.length],
        album: ALBUMS[(i * 7 + 2) % ALBUMS.length],
        duration: 130 + Math.floor(rnd() * 200),
        seed: i * 104729 + 7,
        hue: Math.floor(rnd() * 360)
    });
}

const PLAYLISTS = [
    { name: "Daily Mix", desc: "Your everyday soundtrack, refreshed each morning.", hue: 265 },
    { name: "Late Night Drive", desc: "Slow synths and long roads.", hue: 215 },
    { name: "Focus Flow", desc: "Warm, steady music for deep work.", hue: 160 },
    { name: "Sunday Morning", desc: "Soft guitars and coffee.", hue: 35 },
    { name: "Workout Energy", desc: "Fast, loud and bright.", hue: 350 },
    { name: "Liked Songs", desc: "Everything you hearted.", hue: 300 }
].map((p, k) => {
    p.id = k;
    p.tracks = [];
    for (let j = 0; j < 14; j++) p.tracks.push((k * 11 + j * 5) % 80);
    return p;
});

const store = reactive({
    playlist: 0,
    queue: PLAYLISTS[0].tracks.slice(),
    current: -1,
    selected: -1,
    position: 0,
    playing: false,
    shuffle: false,
    repeat: "off",
    volume: 70,
    liked: { 3: true, 12: true, 40: true }
});

const fmtTime = (s) => { s = Math.floor(s); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); };

/* ------------------------------------------------------------ Drawing */

function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return `rgb(${f(0)}, ${f(8)}, ${f(4)})`;
}
const prng = (seed) => { let s = seed; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; };

function roundClip(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    ctx.lineTo(x + w, y + h - r); ctx.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    ctx.lineTo(x + r, y + h); ctx.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    ctx.lineTo(x, y + r); ctx.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    ctx.closePath();
}

/* A generated cover: a gradient, a sun, rings and bands. */
function drawCover(ctx, x, y, size, track, radius) {
    const r = prng(track.seed), hue = track.hue;
    ctx.save();
    roundClip(ctx, x, y, size, size, radius);
    ctx.clip();
    const g = ctx.createLinearGradient(x, y, x + size, y + size);
    g.addColorStop(0, hsl(hue, 70, 45));
    g.addColorStop(1, hsl(hue + 60, 75, 18));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, size, size);
    const kind = Math.floor(r() * 3);
    if (kind == 0) {
        /* A sun and horizon bands */
        ctx.fillStyle = hsl(hue + 30, 90, 70);
        ctx.beginPath(); ctx.arc(x + size * (0.35 + r() * 0.3), y + size * 0.42, size * 0.22, 0, Math.PI * 2); ctx.fill();
        for (let i = 0; i < 4; i++) {
            ctx.fillStyle = hsl(hue + 10 * i, 60, 12 + i * 4);
            ctx.globalAlpha = 0.85;
            ctx.fillRect(x, y + size * (0.58 + i * 0.1), size, size * 0.06);
        }
        ctx.globalAlpha = 1;
    } else if (kind == 1) {
        /* Concentric rings */
        const cx = x + size * (0.3 + r() * 0.4), cy = y + size * (0.3 + r() * 0.4);
        for (let i = 6; i >= 1; i--) {
            ctx.fillStyle = hsl(hue + i * 14, 75, 20 + i * 7);
            ctx.globalAlpha = 0.55;
            ctx.beginPath(); ctx.arc(cx, cy, size * i * 0.1, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
    } else {
        /* Tilted triangles */
        for (let i = 0; i < 4; i++) {
            ctx.fillStyle = hsl(hue + i * 30, 80, 55);
            ctx.globalAlpha = 0.35;
            const px = x + size * r(), py = y + size * r(), s = size * (0.2 + r() * 0.3);
            ctx.beginPath(); ctx.moveTo(px, py - s); ctx.lineTo(px + s, py + s); ctx.lineTo(px - s, py + s); ctx.closePath(); ctx.fill();
        }
        ctx.globalAlpha = 1;
    }
    ctx.restore();
}

function currentTrack() { return store.current >= 0 ? TRACKS[store.current] : null; }

/* ---------------------------------------------------------- Components */

{
    class Cover extends UI.Component {
        static get props() {
            return { size: { type: Number, default: 56, layout: true }, round: { type: Number, default: 8 } };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.track = TRACKS[0];
            this.coating = 6;
        }
        measure() { this.style.width = this.size; this.style.height = this.size; }
        setTrack(t) { this.track = t; this.requestPaint(); }
        paint(ctx, w, h) {
            if (!this.track) return;
            /* A soft shadow under the cover */
            ctx.fillStyle = "rgba(0,0,0,0.35)";
            roundClip(ctx, 2, 5, w - 4, h - 2, this.round); ctx.fill();
            drawCover(ctx, 0, 0, w, this.track, this.round);
        }
    }
    UI.define("cover", Cover);

    /* The columns header of the table */
    class TrackHead extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) { super(attributes); this.style.height = 36; this.style.flexShrink = 0; }
        paint(ctx, w, h) {
            const t = UI.theme;
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText("#", 28, h / 2);
            ctx.fillText("TITLE", 112, h / 2);
            if (w > 720) ctx.fillText("ALBUM", w * 0.55, h / 2);
            ctx.fillText("TIME", w - 62, h / 2);
            ctx.fillStyle = t.border;
            ctx.fillRect(16, h - 1, w - 32, 1);
        }
    }
    UI.define("track-head", TrackHead);

    /* A row of the track table */
    const rows = [];
    class TrackRow extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.height = 56;
            this.style.flexShrink = 0;
            this.index = 0;
            this.track = null;
            this.last = 0;
            rows.push(this);
        }
        setTrack(track, index) { this.track = track; this.index = index; this.requestPaint(); }
        onPress(e) {
            const now = Date.now();
            const id = this.track.id;
            const double = this._lastId === id && now - this.last < 450;
            const onIcon = e && e.layerX < 60;
            this.last = now; this._lastId = id;
            store.selected = id;
            if (double || onIcon) playTrack(id, true);
            UI.refreshRows();
        }
        paint(ctx, w, h) {
            const t = UI.theme, tr = this.track;
            if (!tr) return;
            const playing = store.current === tr.id;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            const sel = this.tween("sel", playing || store.selected === tr.id ? 1 : 0, 160);
            ctx.fillStyle = t.accent;
            ctx.globalAlpha = Math.max(hover * 0.5, sel * (playing ? 0.9 : 0.6));
            ctx.fillRect(8, 2, w - 16, h - 4, 8);
            ctx.globalAlpha = 1;
            ctx.textBaseline = "middle";

            /* # column: the number, the play icon on hover, the equalizer on the playing row */
            const cx = 30, cy = h / 2;
            if (playing) {
                const act = this.tween("act", store.playing ? 1 : 0.15, 250);
                const time = Date.now() / 1000;
                ctx.fillStyle = t.primary;
                for (let i = 0; i < 3; i++) {
                    const k = 0.5 + 0.5 * Math.sin(time * (5 + i * 2.3) + i * 1.7);
                    const bh = 3 + (4 + k * 9) * act;
                    ctx.fillRect(cx - 7 + i * 5, cy + 7 - bh, 3, bh, 1);
                }
                if (store.playing) this._uiRepaintSoon();
            } else if (hover > 0.2) {
                ctx.fillStyle = t.foreground;
                ctx.beginPath(); ctx.moveTo(cx - 5, cy - 7); ctx.lineTo(cx + 7, cy); ctx.lineTo(cx - 5, cy + 7); ctx.closePath(); ctx.fill();
            } else {
                const n = String(this.index + 1);
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(n, cx - UI.measureText(n, { fontSize: 14 }) / 2, cy + 0.5);
            }

            drawCover(ctx, 64, 8, 40, tr, 6);
            const tf = { fontSize: 15, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, tf);
            ctx.fillStyle = playing ? t.primary : t.foreground;
            ctx.fillText(tr.title, 112, h / 2 - 9);
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(tr.artist, 112, h / 2 + 10);
            if (w > 720) ctx.fillText(tr.album, w * 0.55, h / 2);
            const d = fmtTime(tr.duration);
            ctx.fillText(d, w - 24 - UI.measureText(d, { fontSize: 13 }), h / 2);
            if (store.liked[tr.id]) {
                ctx.fillStyle = t.primary;
                UI.drawIcon(ctx, "ion-heart", w - 84, h / 2, 14, t.primary);
            }
        }
    }
    UI.define("track-row", TrackRow);
    UI.refreshRows = () => rows.forEach((r) => r.requestPaint());

    /* The lyrics: the line of the position is big and white, the others fade; the list scrolls smoothly */
    class Lyrics extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexGrow = 1; this.style.flexShrink = 1; this.style.flexBasis = 0;
        }
        lines(tr) {
            const out = [];
            for (let i = 0; i < 16; i++) out.push(LYRICS[(i + (tr.seed % 7)) % LYRICS.length]);
            return out;
        }
        index() {
            const tr = currentTrack();
            return tr ? Math.min(15, Math.floor(store.position / tr.duration * 16)) : -1;
        }
        paint(ctx, w, h) {
            const t = UI.theme, tr = currentTrack();
            if (!tr) {
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.textBaseline = "middle";
                ctx.fillText("Pick a track to play", 8, 20);
                return;
            }
            const ci = this.index();
            const scroll = this.tween("scroll", ci * 46, 450, UI.ease.inOut);
            ctx.save();
            ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
            ctx.textBaseline = "middle";
            this.lines(tr).forEach((l, i) => {
                const y = h * 0.32 + i * 46 - scroll;
                const near = Math.max(0, 1 - Math.abs(i - ci) * 0.45);
                const f = { fontSize: i == ci ? 20 : 17, fontFamily: t.fontFamilyStrong };
                UI.setFont(ctx, f);
                ctx.globalAlpha = 0.18 + near * 0.82;
                ctx.fillStyle = i == ci ? t.foreground : t.mutedForeground;
                const lines = UI.wrapText(l, w - 8, f);
                lines.forEach((s, k) => ctx.fillText(s, 4, y + k * 22 - (lines.length - 1) * 11));
            });
            ctx.restore();
            ctx.globalAlpha = 1;
        }
    }
    UI.define("lyrics", Lyrics);

    /* The spectrum: bars generated from the time, only animated while playing */
    class Spectrum extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.height = 70; this.style.flexShrink = 0;
        }
        paint(ctx, w, h) {
            const t = UI.theme, n = 36, gap = 3, bw = (w - gap * (n - 1)) / n;
            const act = this.tween("act", store.playing ? 1 : 0, 400);
            const time = Date.now() / 1000;
            const tr = currentTrack(), phase = tr ? tr.seed % 13 : 0;
            for (let i = 0; i < n; i++) {
                const v = (Math.sin(time * 2.1 + i * 0.7 + phase) + Math.sin(time * 3.7 + i * 1.3) * 0.6 +
                           Math.sin(time * 1.3 + i * 0.25) * 0.4 + 2) / 4;
                const env = 0.35 + 0.65 * Math.sin(Math.PI * (i + 0.5) / n);
                const bh = Math.max(3, h * (0.08 + 0.92 * v * env * act));
                ctx.fillStyle = UI.mix(t.primary, "#f472b6", i / n);
                ctx.fillRect(i * (bw + gap), h - bh, bw, bh, Math.min(bw / 2, 3));
            }
            if (store.playing || act > 0.02) this._uiRepaintSoon();
        }
    }
    UI.define("spectrum", Spectrum);
}
