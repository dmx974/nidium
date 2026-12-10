/*
 * Parley: the data and the components of the messenger starter.
 * Defined in an <assets> script: it runs before the layout is created.
 */

/* ---------------------------------------------------------------- Data */

const NAMES = [
    "Ada Moreau", "Ben Okafor", "Chloe Tanaka", "Dmitri Volkov", "Elena Rossi", "Farid Haddad",
    "Grace Lindqvist", "Hugo Martins", "Ines Duarte", "Jonas Weber", "Kira Novak", "Leo Fontaine",
    "Mira Patel", "Noah Bergman", "Olga Petrova", "Pablo Reyes", "Quinn Murphy", "Rania Saleh",
    "Sven Larsen", "Tess Alvarez", "Uma Chaudhry", "Victor Lang", "Wen Zhao", "Xavi Ortega",
    "Yara Costa", "Zane Holloway", "Design team", "Weekend hikers", "Book club", "Family"
];

const LAST = [
    "See you tomorrow!", "Can you send me the file?", "Haha, that was great", "On my way",
    "Thanks a lot", "Let's talk later", "Did you see the news?", "Sounds good to me",
    "I'll call you in ten minutes", "Perfect, see you there", "Happy birthday!", "Not yet, still working on it"
];

const REPLIES = [
    "Sounds good!", "Haha, really?", "Let me think about it.", "Yes, I can do that.",
    "Give me five minutes.", "Great, thanks!", "I was about to write the same thing.",
    "Can we talk about it tomorrow?", "Nice. Send me a picture!", "Ok, noted."
];

let s_Seed = 7;
function rnd() {
    s_Seed = (s_Seed * 1103515245 + 12345) & 0x7fffffff;
    return s_Seed / 0x7fffffff;
}

const DAY = 86400000;
const NOW = Date.now();

function makeMessages(i) {
    const list = [];
    let t = NOW - (i % 4) * DAY - 3600000 * (1 + (i % 5)) - 3 * DAY * (i % 3 == 0 ? 1 : 0);
    const count = 6 + Math.floor(rnd() * 10);
    for (let k = 0; k < count; k++) {
        const mine = rnd() < 0.45;
        list.push({
            id: i * 100 + k,
            from: mine ? "me" : "them",
            text: LAST[Math.floor(rnd() * LAST.length)] + (rnd() < 0.3 ? ". " + LAST[Math.floor(rnd() * LAST.length)] : ""),
            time: t,
            status: "read"
        });
        t += (rnd() < 0.2 ? DAY : 60000 * (2 + Math.floor(rnd() * 90)));
        if (t > NOW) t = NOW - 60000 * (count - k);
    }
    list.sort((a, b) => a.time - b.time);
    return list;
}

const store = reactive({
    conversations: NAMES.map((name, i) => ({
        id: i,
        name,
        group: i >= 26,
        online: i % 3 == 0,
        unread: i % 5 == 1 ? 1 + (i % 4) : 0,
        last: "",
        time: 0
    })),
    selectedId: 0,
    typing: false,
    search: ""
});

const messages = {};
store.conversations.forEach((c) => {
    messages[c.id] = makeMessages(c.id);
    const m = messages[c.id][messages[c.id].length - 1];
    c.last = m.text;
    c.time = m.time;
});

const pad = (n) => (n < 10 ? "0" : "") + n;
const clock = (t) => { const d = new Date(t); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const sameDay = (a, b) => new Date(a).toDateString() == new Date(b).toDateString();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function dayLabel(t) {
    if (sameDay(t, NOW)) return "Today";
    if (sameDay(t, NOW - DAY)) return "Yesterday";
    const d = new Date(t);
    return DAYS[d.getDay()] + " " + d.getDate() + "/" + (d.getMonth() + 1);
}
function listTime(t) {
    if (sameDay(t, NOW)) return clock(t);
    if (sameDay(t, NOW - DAY)) return "Yesterday";
    return DAYS[new Date(t).getDay()];
}

/* ---------------------------------------------------------- Components */

function ellipsize(text, width, font) {
    if (UI.measureText(text, font) <= width) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        UI.measureText(text.slice(0, mid) + "...", font) <= width ? (lo = mid) : (hi = mid - 1);
    }
    return text.slice(0, lo).trimEnd() + "...";
}

const hueOf = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % 360; };
const initialsOf = (name) => {
    const p = name.trim().split(/\s+/);
    return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
};

{
    const ROW_H = 68;
    const rows = [];

    /* One conversation of the left column */
    class ParleyRow extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.height = ROW_H;
            this.style.flexShrink = 0;
            this.conv = null;
            this.shown = true;
            rows.push(this);
        }

        setConversation(conv) { this.conv = conv; }

        setShown(shown) {
            this.shown = shown;
            this.style.height = shown ? ROW_H : 0;
            this.requestPaint();
        }

        onPress() { selectConversation(this.conv.id); }

        paint(ctx, w, h) {
            const c = this.conv, t = UI.theme;
            if (!this.shown || !c) return;
            const selected = store.selectedId == c.id;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            const sel = this.tween("sel", selected ? 1 : 0, 160);

            ctx.fillStyle = t.accent;
            ctx.globalAlpha = Math.max(sel, hover * 0.45);
            ctx.fillRect(8, 4, w - 16, h - 8, 10);
            ctx.globalAlpha = 1;
            if (sel > 0.01) {
                ctx.fillStyle = t.primary;
                ctx.globalAlpha = sel;
                ctx.fillRect(8, 20, 3, h - 40, 1.5);
                ctx.globalAlpha = 1;
            }

            /* Avatar with its initials and the online dot */
            const cx = 38, cy = h / 2, r = 22;
            ctx.fillStyle = `hsl(${hueOf(c.name)}, 55, 38)`;
            ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
            const f = { fontSize: 15, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, f);
            ctx.fillStyle = "#ffffff";
            ctx.textBaseline = "middle";
            const ini = initialsOf(c.name);
            ctx.fillText(ini, cx - UI.measureText(ini, f) / 2, cy + 1);
            if (c.online) {
                ctx.fillStyle = selected ? t.accent : t.card;
                ctx.beginPath(); ctx.arc(cx + 16, cy + 16, 7, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = t.success;
                ctx.beginPath(); ctx.arc(cx + 16, cy + 16, 5, 0, Math.PI * 2); ctx.fill();
            }

            const x = 72, right = w - 18;
            const time = listTime(c.time);
            const tf = { fontSize: 12, fontFamily: t.fontFamily };
            const tw = UI.measureText(time, tf);
            UI.setFont(ctx, tf);
            ctx.fillStyle = c.unread ? t.primary : t.mutedForeground;
            ctx.fillText(time, right - tw, cy - 11);

            const nf = { fontSize: 14, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, nf);
            ctx.fillStyle = t.foreground;
            ctx.fillText(ellipsize(c.name, right - x - tw - 10, nf), x, cy - 11);

            const lf = { fontSize: 13, fontFamily: t.fontFamily };
            UI.setFont(ctx, lf);
            ctx.fillStyle = c.unread ? t.foreground : t.mutedForeground;
            const badgeW = c.unread ? 26 : 0;
            ctx.fillText(ellipsize(c.last, right - x - badgeW, lf), x, cy + 11);

            if (c.unread) {
                ctx.fillStyle = t.primary;
                ctx.fillRect(right - 20, cy + 1, 20, 20, 10);
                const bf = { fontSize: 11, fontFamily: t.fontFamilyStrong };
                const s = String(c.unread);
                UI.setFont(ctx, bf);
                ctx.fillStyle = t.primaryForeground;
                ctx.fillText(s, right - 10 - UI.measureText(s, bf) / 2, cy + 11.5);
            }
        }
    }
    UI.define("parley-row", ParleyRow);
    UI.refreshRows = () => rows.forEach((r) => r.requestPaint());

    /* A message bubble, or a day separator */
    const MAX_W = 460;
    const BODY = { fontSize: 14 };

    class ParleyMsg extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.msg = null;
            this.day = null;
            this.slide = false;
        }

        setMessage(msg, animate) {
            this.msg = msg;
            this.slide = animate;
            const f = { fontSize: 14, fontFamily: UI.theme.fontFamily };
            this.lines = UI.wrapText(msg.text, MAX_W - 28, f);
            const textW = Math.max.apply(null, this.lines.map((l) => UI.measureText(l, f)));
            const meta = UI.measureText(clock(msg.time), { fontSize: 11 }) + (msg.from == "me" ? 22 : 4);
            const lastW = UI.measureText(this.lines[this.lines.length - 1], f);
            /* The time shares the last line when it fits, else it takes one of its own */
            this.metaOnLine = lastW + 10 + meta <= MAX_W - 28;
            this.bw = Math.ceil(Math.max(textW, this.metaOnLine ? lastW + 10 + meta : meta) + 28);
            this.bh = this.lines.length * 20 + 16 + (this.metaOnLine ? 0 : 14);
            this.style.height = this.bh + 6;
            if (animate) this.tween("in", 0, 0);
        }

        setDay(label) {
            this.day = label;
            this.style.height = 40;
        }

        get height() { return this.style.height; }

        paint(ctx, w, h) {
            const t = UI.theme;
            if (this.day) {
                const f = { fontSize: 12, fontFamily: t.fontFamilyStrong };
                const tw = UI.measureText(this.day, f);
                ctx.fillStyle = t.secondary;
                ctx.fillRect(w / 2 - tw / 2 - 12, 10, tw + 24, 22, 11);
                UI.setFont(ctx, f);
                ctx.fillStyle = t.mutedForeground;
                ctx.textBaseline = "middle";
                ctx.fillText(this.day, w / 2 - tw / 2, 21.5);
                return;
            }
            const m = this.msg;
            if (!m) return;
            const mine = m.from == "me";
            const k = this.slide ? this.tween("in", 1, 260, UI.ease.out) : 1;
            const x = mine ? w - this.bw - 24 : 24;
            const dy = (1 - k) * 18, dx = (1 - k) * (mine ? 30 : -30);
            ctx.globalAlpha = k;
            ctx.save();
            ctx.translate(dx, dy);
            ctx.fillStyle = mine ? t.primary : t.secondary;
            ctx.fillRect(x, 2, this.bw, this.bh, 14);
            /* The corner next to the sender is less round */
            ctx.fillRect(mine ? x + this.bw - 14 : x, this.bh - 12, 14, 14, 3);

            const f = { fontSize: 14, fontFamily: t.fontFamily };
            UI.setFont(ctx, f);
            ctx.fillStyle = mine ? t.primaryForeground : t.foreground;
            ctx.textBaseline = "middle";
            this.lines.forEach((l, i) => ctx.fillText(l, x + 14, 2 + 8 + i * 20 + 10.5));

            /* Time and read ticks, bottom right of the bubble */
            const tf = { fontSize: 11, fontFamily: t.fontFamily };
            UI.setFont(ctx, tf);
            ctx.fillStyle = mine ? "rgba(255,255,255,0.7)" : t.mutedForeground;
            const ts = clock(m.time);
            const tw = UI.measureText(ts, tf);
            const ty = 2 + this.bh - 11;
            const tx = x + this.bw - 12 - (mine ? 18 : 0) - tw;
            ctx.fillText(ts, tx, ty);
            if (mine) {
                const read = m.status == "read";
                ctx.strokeStyle = read ? "#7dd3fc" : "rgba(255,255,255,0.7)";
                ctx.lineWidth = 1.5;
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                const bx = x + this.bw - 28, by = ty;
                ctx.beginPath();
                ctx.moveTo(bx, by); ctx.lineTo(bx + 3, by + 3); ctx.lineTo(bx + 9, by - 4);
                ctx.stroke();
                if (read) {
                    ctx.beginPath();
                    ctx.moveTo(bx + 5, by + 2); ctx.lineTo(bx + 6, by + 3); ctx.lineTo(bx + 12, by - 4);
                    ctx.stroke();
                }
            }
            ctx.restore();
            ctx.globalAlpha = 1;
        }
    }
    UI.define("parley-msg", ParleyMsg);

    /* "typing..." : three dots in a bubble, hidden (no height) when nobody types */
    class ParleyTyping extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 0;
        }
        paint(ctx, w, h) {
            if (!store.typing) return;
            const t = UI.theme;
            const k = this.tween("in", 1, 200);
            ctx.globalAlpha = k;
            ctx.fillStyle = t.secondary;
            ctx.fillRect(24, 2, 64, 30, 15);
            ctx.fillStyle = t.mutedForeground;
            const time = Date.now();
            for (let i = 0; i < 3; i++) {
                const p = Math.sin(time / 180 - i * 0.9);
                ctx.beginPath();
                ctx.arc(44 + i * 12, 17 - Math.max(0, p) * 3.5, 3, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalAlpha = 1;
            this._uiRepaintSoon();
        }
    }
    UI.define("parley-typing", ParleyTyping);
}
