/*
 * Parley: the data and the state of the messenger starter, as a store.
 * The template and the components read it; the actions are what the user does (select, send).
 */
const { defineStore } = require("Store");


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
            text: LAST[Math.floor(rnd() * LAST.length)],
            time: t,
            status: "read"
        });
        t += (rnd() < 0.2 ? DAY : 60000 * (2 + Math.floor(rnd() * 90)));
        if (t > NOW) t = NOW - 60000 * 4 * (count - k);
    }
    list.sort((a, b) => a.time - b.time);
    return list;
}

const twoDigits = (n) => (n < 10 ? "0" : "") + n;
const clock = (t) => { const d = new Date(t); return twoDigits(d.getHours()) + ":" + twoDigits(d.getMinutes()); };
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


const useParley = defineStore("parley", {
    state: () => {
        const conversations = NAMES.map((name, i) => ({
            id: i, name, group: i >= 26, online: i % 3 == 0, unread: i % 5 == 1 ? 1 + (i % 4) : 0, last: "", time: 0
        }));
        const messages = {};
        conversations.forEach((c) => {
            messages[c.id] = makeMessages(c.id);
            const m = messages[c.id][messages[c.id].length - 1];
            c.last = m.text;
            c.time = m.time;
        });
        return { conversations, messages, selectedId: 0, typing: false, search: "" };
    },

    getters: {
        current() { return this.conversations[this.selectedId]; },
        /* The conversations the search keeps */
        filtered() {
            const q = this.search.trim().toLowerCase();
            return q ? this.conversations.filter((c) => c.name.toLowerCase().indexOf(q) >= 0) : this.conversations;
        },
        /* The rows of the conversation: a day separator before the first message of each day */
        items() {
            const list = this.messages[this.selectedId], out = [];
            list.forEach((m, i) => {
                if (i == 0 || !sameDay(list[i - 1].time, m.time)) out.push({ key: "d" + m.id, day: dayLabel(m.time) });
                out.push({ key: "m" + m.id, msg: m });
            });
            return out;
        },
        statusText() {
            const c = this.current;
            return this.typing ? "typing..." : (c.group ? "group" : (c.online ? "online" : "last seen recently"));
        },
        statusColor() { return this.typing || this.current.online ? "#22c55e" : "#a1a1aa"; }
    },

    actions: {
        select(id) {
            this.selectedId = id;
            this.conversations[id].unread = 0;
            this.typing = false;
        },
        /* The message is added at once; a fake reply comes after "typing..." */
        send(text) {
            text = text.trim();
            if (!text) return;
            const id = this.selectedId, conv = this.conversations[id];
            const m = { id: Date.now(), from: "me", text, time: Date.now(), status: "sent", fresh: true };
            this.messages[id].push(m);
            conv.last = text; conv.time = m.time;

            setTimeout(() => { if (this.selectedId === id) this.typing = true; }, 200);
            setTimeout(() => {
                m.status = "read";
                this.typing = false;
                const r = { id: Date.now() + 1, from: "them", text: REPLIES[Math.floor(Math.random() * REPLIES.length)], time: Date.now(), status: "read", fresh: true };
                this.messages[id].push(r);
                conv.last = r.text; conv.time = r.time;
                if (this.selectedId !== id) conv.unread++;
            }, 1200);
        }
    }
});

module.exports = { useParley, clock, listTime, ellipsize, hueOf, initialsOf };
