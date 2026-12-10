/*
    Relay, a three pane mail client: data, store and the custom components.
    Everything is fake (generic names, generated text, 5 000 messages).
*/
{
    const Elements = require("Elements");

    /* ---------------------------------------------------------------- data */

    let seed = 20261210;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];

    const FIRST = ["Ava", "Noah", "Mia", "Liam", "Zoe", "Ethan", "Ivy", "Lucas", "Nora", "Owen", "Ella", "Leo", "Maya", "Finn", "Ruby", "Jack", "Cleo", "Hugo", "Lena", "Theo", "Iris", "Max", "Sara", "Eli"];
    const LAST = ["Harper", "Quinn", "Rivera", "Okafor", "Lindqvist", "Moreau", "Tanaka", "Brandt", "Novak", "Silva", "Hart", "Dubois", "Kaur", "Larsen", "Mendez", "Park"];
    const ORGS = ["Northwind", "Brightside", "Parcel Co", "Lumen Bank", "Skyline Air", "Cedar Cloud", "Orbit Works", "Fable Studio"];
    const SUBJECTS = [
        "Quarterly planning notes", "Lunch on Thursday?", "Your invoice is ready", "Design review feedback", "Trip itinerary and tickets",
        "Re: budget proposal", "Weekend hike, who is in", "New sign-in from a device", "Welcome to the team", "Photos from last week",
        "Contract draft v3", "Reminder: dentist appointment", "Shipping update for your order", "Standup moved to 10:30", "Book club pick for March",
        "Can you review my pull request", "Statement available", "Moving boxes and a van", "Roadmap sync agenda", "Happy birthday",
        "Flight check-in opens soon", "Notes from the customer call", "Recipe you asked about", "Updated meeting notes", "Parking permit renewal"
    ];
    const SENTENCES = [
        "Thanks for getting back to me so quickly.", "I attached the latest version, let me know what you think.",
        "We can move the meeting to the afternoon if that works better for everyone.", "I went through the numbers again and they look right to me.",
        "Could you take a look before Friday? There is no rush on the small items.", "The team liked the direction, with a couple of small remarks.",
        "I will send the final files tomorrow morning.", "Let me know if anything is unclear and I will walk you through it.",
        "Sorry for the late reply, the week got away from me.", "Everything is booked, the confirmation is below.",
        "It would be great to catch up properly when you have a moment.", "I think we should keep the first option and drop the second.",
        "No changes on my side, it is ready when you are.", "Here is a short summary of where we landed.", "Talk soon, and have a good weekend."
    ];
    const LABELS = [
        { key: "work", name: "Work", color: "#3b82f6" },
        { key: "personal", name: "Personal", color: "#22c55e" },
        { key: "travel", name: "Travel", color: "#f59e0b" },
        { key: "finance", name: "Finance", color: "#a855f7" }
    ];
    const FOLDERS = [
        { key: "inbox", name: "Inbox", icon: "ion-email" },
        { key: "starred", name: "Starred", icon: "ion-star" },
        { key: "sent", name: "Sent", icon: "ion-ios-paperplane" },
        { key: "drafts", name: "Drafts", icon: "ion-edit" },
        { key: "archive", name: "Archive", icon: "ion-archive" },
        { key: "trash", name: "Trash", icon: "ion-trash-a" }
    ];
    const ME = "You";
    const NOW = Date.UTC(2026, 11, 10, 11, 20);

    const para = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(pick(SENTENCES)); return a.join(" "); };

    function makeMessages(count) {
        const out = [];
        let t = NOW - 600000;
        for (let i = 0; i < count; i++) {
            t -= Math.floor(rnd() * rnd() * 3600000 * 1.6) + 120000;
            const r = rnd();
            const folder = r < 0.78 ? "inbox" : r < 0.86 ? "sent" : r < 0.87 ? "drafts" : r < 0.98 ? "archive" : "trash";
            const org = rnd() < 0.35;
            const name = org ? pick(ORGS) : pick(FIRST) + " " + pick(LAST);
            const email = name.toLowerCase().replace(/[^a-z]+/g, ".") + "@" + (org ? name.toLowerCase().replace(/[^a-z]+/g, "") + ".example" : "mail.example");
            const subject = pick(SUBJECTS);
            const thread = [];
            const n = rnd() < 0.55 ? 1 : 2 + Math.floor(rnd() * 3);
            for (let k = 0; k < n; k++) {
                const mine = n > 1 && k % 2 == 1;
                thread.push({
                    from: mine ? ME : name, email: mine ? "me@relay.example" : email,
                    time: t - (n - 1 - k) * 5400000 * (1 + rnd()),
                    body: para(2 + Math.floor(rnd() * 4)) + "\n\n" + para(1 + Math.floor(rnd() * 2)) + "\n\n" + (mine ? "Best," : "Regards,") + "\n" + (mine ? "Me" : name.split(" ")[0])
                });
            }
            const labels = [];
            if (rnd() < 0.4) labels.push(pick(LABELS).key);
            out.push({
                id: i, from: name, email, subject: (n > 1 && rnd() < 0.5 ? "Re: " : "") + subject, thread,
                time: thread[n - 1].time, snippet: thread[n - 1].body.replace(/\n+/g, " "),
                unread: folder == "inbox" && rnd() < (i < 40 ? 0.5 : 0.12), starred: rnd() < 0.06, folder, labels
            });
        }
        return out;
    }

    /* --------------------------------------------------------------- store */

    const fmtTime = (ts) => {
        const d = new Date(ts), n = new Date(NOW);
        const p = (v) => (v < 10 ? "0" : "") + v;
        if (d.getUTCFullYear() == n.getUTCFullYear() && d.getUTCMonth() == n.getUTCMonth() && d.getUTCDate() == n.getUTCDate()) {
            return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
        }
        const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
        return m + " " + d.getUTCDate() + (d.getUTCFullYear() != n.getUTCFullYear() ? ", " + d.getUTCFullYear() : "");
    };

    const msgs = makeMessages(5000);

    /* The messages are plain objects (5 000 proxies would cost); the store holds what the UI watches */
    const store = reactive({ folder: "inbox", label: "", query: "", rev: 0, current: -1, checkedCount: 0 });
    const checked = new Set();
    let viewCache = null, viewRev = -1, countsCache = null, countsRev = -1;

    const R = {
        msgs, store, checked, LABELS, FOLDERS, fmtTime, ME,
        bump() { store.rev++; },
        view() {
            const key = store.rev + "|" + store.folder + "|" + store.label + "|" + store.query;
            if (viewCache && viewRev === key) return viewCache;
            const q = store.query.trim().toLowerCase();
            viewCache = msgs.filter((m) => {
                if (store.label) { if (!m.labels.includes(store.label) || m.folder == "trash") return false; }
                else if (store.folder == "starred") { if (!m.starred || m.folder == "trash") return false; }
                else if (m.folder != store.folder) return false;
                return !q || m.subject.toLowerCase().includes(q) || m.from.toLowerCase().includes(q) || m.snippet.toLowerCase().includes(q);
            });
            viewRev = key;
            return viewCache;
        },
        counts() {
            if (countsCache && countsRev === store.rev) return countsCache;
            const c = { inbox: 0, starred: 0, sent: 0, drafts: 0, archive: 0, trash: 0, labels: {} };
            for (const m of msgs) {
                if (m.folder == "inbox" && m.unread) c.inbox++;
                else if (m.folder == "drafts") c.drafts++;
                if (m.starred && m.folder != "trash") c.starred++;
                if (m.unread) for (const l of m.labels) c.labels[l] = (c.labels[l] || 0) + 1;
            }
            countsCache = c; countsRev = store.rev;
            return c;
        },
        setView(folder, label) {
            store.folder = folder; store.label = label || ""; store.query = ""; store.current = -1; store.current = -1;
            checked.clear(); store.checkedCount = 0;
            R.bump();
        },
        toggleStar(m) { m.starred = !m.starred; R.bump(); },
        toggleCheck(m) {
            if (checked.has(m.id)) checked.delete(m.id); else checked.add(m.id);
            store.checkedCount = checked.size;
            R.bump();
        },
        clearChecked() { checked.clear(); store.checkedCount = 0; },
        /* Moves messages to a folder, with an Undo toast */
        move(list, to, verb) {
            if (!list.length) return;
            const before = list.map((m) => [m, m.folder]);
            for (const m of list) m.folder = to;
            R.clearChecked();
            R.bump();
            const n = list.length;
            UI.toast(n == 1 ? "Conversation " + verb : n + " conversations " + verb, {
                duration: 6000,
                action: { label: "Undo", onPress: () => { for (const [m, f] of before) m.folder = f; R.bump(); } }
            });
        },
        archive(list) { R.move(list, "archive", "archived"); },
        remove(list) { R.move(list, "trash", "moved to Trash"); },
        markRead(list, read) { for (const m of list) m.unread = !read; R.bump(); }
    };
    window.Relay = R;

    /* ------------------------------------------------------------ helpers */

    const AV = ["#6366f1", "#0ea5e9", "#14b8a6", "#f97316", "#ec4899", "#8b5cf6", "#84cc16", "#ef4444"];
    const avatarColor = (name) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };
    const initials = (name) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
    R.avatarColor = avatarColor;

    function drawAvatar(ctx, name, cx, cy, size) {
        ctx.fillStyle = avatarColor(name);
        ctx.beginPath();
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
        ctx.fill();
        UI.setFont(ctx, { fontSize: Math.round(size * 0.38), fontFamily: UI.theme.fontFamilyStrong });
        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "middle";
        ctx.fillText(initials(name), cx - ctx.measureText(initials(name)).width / 2, cy + 0.5);
    }

    function fit(ctx, text, maxW) {
        if (ctx.measureText(text).width <= maxW) return text;
        let lo = 0, hi = text.length;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (ctx.measureText(text.slice(0, mid) + "...").width <= maxW) lo = mid; else hi = mid - 1;
        }
        return text.slice(0, lo).trimEnd() + "...";
    }

    /* Row of the thread list (ui-virtual-row painted by hand) */
    function paintRow(ctx, w, h, m, row) {
        if (!m) return;
        const t = UI.theme;
        const isChecked = checked.has(m.id);
        /* Check box */
        const bx = 16, by = h / 2 - 8;
        ctx.strokeStyle = isChecked ? t.primary : UI.alpha(t.mutedForeground, 0.55);
        ctx.lineWidth = 1.5;
        if (isChecked) { ctx.fillStyle = t.primary; ctx.fillRect(bx, by, 16, 16, 4); }
        else ctx.strokeRect(bx, by, 16, 16, 4);
        if (isChecked) UI.drawIcon(ctx, "ion-ios-checkmark", bx + 8, by + 8, 20, t.primaryForeground || "#000000");
        drawAvatar(ctx, m.from, 62, h / 2, 34);
        const tx = 90, tw = w - tx - 78;
        const font = (bold, size) => UI.setFont(ctx, { fontSize: size, fontFamily: bold ? t.fontFamilyStrong : t.fontFamily });
        ctx.textBaseline = "middle";
        font(m.unread, 14);
        ctx.fillStyle = m.unread ? t.foreground : UI.alpha(t.foreground, 0.8);
        const count = m.thread.length > 1 ? " (" + m.thread.length + ")" : "";
        const who = fit(ctx, (m.folder == "sent" ? "To: " : "") + m.from, tw - 40 - (count ? 28 : 0)) + count;
        ctx.fillText(who, tx, h / 2 - 17);
        font(m.unread, 13);
        ctx.fillStyle = m.unread ? t.foreground : t.mutedForeground;
        ctx.fillText(fit(ctx, m.subject, tw + 40), tx, h / 2 + 0.5);
        font(false, 12);
        ctx.fillStyle = t.mutedForeground;
        ctx.fillText(fit(ctx, m.snippet, tw + 40), tx, h / 2 + 17);
        /* Time, label dots, star */
        font(m.unread, 12);
        ctx.fillStyle = m.unread ? t.foreground : t.mutedForeground;
        const ts = fmtTime(m.time);
        ctx.fillText(ts, w - 16 - ctx.measureText(ts).width, h / 2 - 17);
        let dx = w - 22;
        for (const k of m.labels) {
            const l = LABELS.find((x) => x.key == k);
            ctx.fillStyle = l.color;
            ctx.beginPath(); ctx.arc(dx - 36, h / 2 + 8, 4, 0, Math.PI * 2); ctx.fill();
            dx -= 12;
        }
        UI.drawIcon(ctx, m.starred ? "ion-star" : "ion-ios-star-outline", w - 26, h / 2 + 9, 17, m.starred ? "#f59e0b" : UI.alpha(t.mutedForeground, 0.6));
        if (m.unread) {
            ctx.fillStyle = t.primary;
            ctx.beginPath(); ctx.arc(6, h / 2, 3, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = UI.alpha(t.border, 0.7);
        ctx.fillRect(12, h - 1, w - 24, 1);
    }

    /* --------------------------------------------------------- components */

    /* The folders and labels */
    class Nav extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.rowH = 36;
            this.style.width = "100%";
            this.style.flexShrink = 0;
            this.style.height = FOLDERS.length * this.rowH + 44 + LABELS.length * this.rowH;
            watchEffect(() => { store.rev; store.folder; store.label; this.requestPaint && this.requestPaint(); });
        }
        hit(y) {
            if (y < FOLDERS.length * this.rowH) return { folder: FOLDERS[Math.floor(y / this.rowH)].key };
            const ly = y - FOLDERS.length * this.rowH - 44;
            if (ly >= 0 && ly < LABELS.length * this.rowH) return { label: LABELS[Math.floor(ly / this.rowH)].key };
            return null;
        }
        onPointerDown(e) {
            const h = this.hit(e.layerY);
            if (!h) return;
            if (h.label) R.setView("inbox", h.label); else R.setView(h.folder, "");
            this.emit("navigate", {});
        }
        paint(ctx, w, h) {
            const t = UI.theme, c = R.counts();
            const row = (y, active, label, count, icon, color, lead) => {
                if (active) { ctx.fillStyle = t.accent; ctx.fillRect(8, y + 2, w - 16, this.rowH - 4, 8); }
                if (icon) UI.drawIcon(ctx, icon, 30, y + this.rowH / 2, 18, active ? t.foreground : t.mutedForeground);
                else { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(30, y + this.rowH / 2, 5, 0, Math.PI * 2); ctx.fill(); }
                UI.setFont(ctx, { fontSize: 14, fontFamily: active || count ? t.fontFamilyStrong : t.fontFamily });
                ctx.textBaseline = "middle";
                ctx.fillStyle = active ? t.foreground : UI.alpha(t.foreground, 0.85);
                ctx.fillText(label, 52, y + this.rowH / 2 + 0.5);
                if (count) {
                    UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
                    ctx.fillStyle = lead ? t.primary : t.mutedForeground;
                    const s = String(count);
                    ctx.fillText(s, w - 20 - ctx.measureText(s).width, y + this.rowH / 2 + 0.5);
                }
            };
            FOLDERS.forEach((f, i) => row(i * this.rowH, !store.label && store.folder == f.key, f.name, c[f.key], f.icon, null, f.key == "inbox"));
            const ly = FOLDERS.length * this.rowH;
            UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText("LABELS", 20, ly + 26);
            LABELS.forEach((l, i) => row(ly + 44 + i * this.rowH, store.label == l.key, l.name, c.labels[l.key], null, l.color, false));
        }
    }

    /* The messages of a thread: the last one open, the others collapsed (click to open) */
    class Thread extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.msg = null;
            this.open = new Set();
            this.items = [];
            this.style.width = "100%";
            this.style.flexShrink = 0;
            this.style.height = 100;
            this.font = { fontSize: 14, fontFamily: UI.theme.fontFamily };
        }
        setMessage(m) {
            this.msg = m;
            this.open = new Set(m ? [m.thread.length - 1] : []);
            this.relayout();
        }
        width_() {
            const w = this.getDimensions().width;
            return w && !isNaN(w) ? w : 560;
        }
        relayout() {
            const m = this.msg;
            this.items = [];
            if (!m) { this.style.height = 100; return; }
            const w = this.width_();
            let y = 8;
            m.thread.forEach((tm, i) => {
                const open = this.open.has(i);
                const lines = open ? UI.wrapText(tm.body, w - 40 - 52, this.font) : null;
                const h = open ? 64 + lines.length * 22 + 20 : 62;
                this.items.push({ tm, i, y, h, open, lines });
                y += h + 8;
            });
            this.style.height = y + 20;
            this.requestPaint();
            this.emit("sized", {});
        }
        onPointerDown(e) {
            const it = this.items.find((x) => e.layerY >= x.y && e.layerY < x.y + x.h);
            if (!it) return;
            if (this.open.has(it.i) && e.layerY > it.y + 62) return;
            if (this.open.has(it.i)) this.open.delete(it.i); else this.open.add(it.i);
            this.relayout();
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            if (!this.msg) return;
            for (const it of this.items) {
                const { tm, y, open } = it;
                ctx.fillStyle = open ? UI.alpha(t.card || t.accent, 0.9) : UI.alpha(t.accent, 0.45);
                ctx.fillRect(20, y, w - 40, it.h, 12);
                ctx.strokeStyle = UI.alpha(t.border, 0.9);
                ctx.lineWidth = 1;
                ctx.strokeRect(20.5, y + 0.5, w - 41, it.h - 1, 12);
                drawAvatar(ctx, tm.from, 52, y + 31, 34);
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.textBaseline = "middle";
                ctx.fillStyle = t.foreground;
                ctx.fillText(tm.from, 78, y + (open ? 23 : 22));
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                const ts = fmtTime(tm.time);
                ctx.fillText(ts, w - 36 - ctx.measureText(ts).width, y + 22);
                if (open) {
                    ctx.fillText("<" + tm.email + ">  to " + (tm.from == ME ? this.msg.from : "me"), 78, y + 42);
                    UI.setFont(ctx, this.font);
                    ctx.fillStyle = UI.alpha(t.foreground, 0.92);
                    it.lines.forEach((ln, k) => ctx.fillText(ln, 40 + 12, y + 78 + k * 22));
                } else {
                    ctx.fillText(fit(ctx, tm.body.replace(/\n+/g, " "), w - 78 - 90), 78, y + 42);
                }
            }
        }
    }

    UI.define("relay-nav", Nav);
    UI.define("relay-thread", Thread);

    /* ------------------------------------------------------ list wiring */

    /* Gives the rows of a ui-virtual-list the look and the clicks of a mail list */
    R.bindList = function(list) {
        list.renderRow = (i, row) => {
            if (!row._relay) {
                row._relay = true;
                row.paintContent = (ctx, w, h, index) => paintRow(ctx, w, h, R.view()[index], row);
                row.onPointerDown = function(e) {
                    const m = R.view()[this.index];
                    this._hit = !m ? "" : e.layerX < 44 ? "check" : (e.layerX > this.getDimensions().width - 44 && e.layerY > 36) ? "star" : "";
                };
                row.onPress = function() {
                    const m = R.view()[this.index];
                    if (!m) return;
                    if (this._hit == "check") { R.toggleCheck(m); list.rebind(); }
                    else if (this._hit == "star") { R.toggleStar(m); list.rebind(); }
                    else { this.owner.selected = -1; this.owner.select(this.index); }
                };
            }
        };
    };
}
