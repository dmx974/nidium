/*
 * Agenda: the data and the components of the calendar starter.
 * Defined in an <assets> script: it runs before the layout is created.
 */

/* ---------------------------------------------------------------- Time */

const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const SNAP = 15;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
                     "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => a.getFullYear() == b.getFullYear() && a.getMonth() == b.getMonth() && a.getDate() == b.getDate();
/* Monday is the first day of the week */
const weekStart = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const pad2 = (n) => (n < 10 ? "0" : "") + n;
const hhmm = (ms) => { const d = new Date(ms); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); };
const snapMs = (ms) => Math.round(ms / (SNAP * MIN)) * SNAP * MIN;
/* "9", "9:30", "0930", "21:05" -> minutes since midnight, or -1 */
function parseClock(text) {
    const m = /^\s*(\d{1,2})(?::?(\d{2}))?\s*$/.exec(text || "");
    if (!m) return -1;
    const h = +m[1], mi = +(m[2] || 0);
    return h > 24 || mi > 59 || (h == 24 && mi) ? -1 : h * 60 + mi;
}

/* ---------------------------------------------------------------- Store */

const AGENDA = {
    view: "week",
    cursor: startOfDay(new Date()),
    calendars: [
        { id: "work", name: "Work", color: "#3b82f6", on: true },
        { id: "home", name: "Home", color: "#22c55e", on: true },
        { id: "team", name: "Team", color: "#a855f7", on: true },
        { id: "fit", name: "Fitness", color: "#f97316", on: true }
    ],
    events: [],
    listeners: [],
    nextId: 1,

    calendar(id) { return this.calendars.find((c) => c.id == id) || this.calendars[0]; },
    visible() { return this.events.filter((e) => this.calendar(e.cal).on); },
    subscribe(fn) { this.listeners.push(fn); },
    changed() { for (const fn of this.listeners) fn(); },

    add(ev) {
        ev.id = this.nextId++;
        this.events.push(ev);
        this.changed();
        return ev;
    },
    remove(ev) {
        const i = this.events.indexOf(ev);
        if (i >= 0) this.events.splice(i, 1);
        this.changed();
    },
    onDay(day) {
        const a = startOfDay(day).getTime(), b = a + DAY;
        return this.visible().filter((e) => e.start < b && e.end > a).sort((x, y) => x.start - y.start || y.end - x.end);
    },
    title() {
        const c = this.cursor;
        if (this.view == "month") return MONTH_NAMES[c.getMonth()] + " " + c.getFullYear();
        if (this.view == "day") return DAY_NAMES[c.getDay()] + ", " + MONTH_NAMES[c.getMonth()] + " " + c.getDate() + ", " + c.getFullYear();
        const a = weekStart(c), b = addDays(a, 6);
        return a.getMonth() == b.getMonth()
            ? MONTH_NAMES[a.getMonth()] + " " + a.getDate() + " - " + b.getDate() + ", " + b.getFullYear()
            : MONTH_NAMES[a.getMonth()].slice(0, 3) + " " + a.getDate() + " - " + MONTH_NAMES[b.getMonth()].slice(0, 3) + " " + b.getDate() + ", " + b.getFullYear();
    },
    step(n) {
        const c = this.cursor;
        if (this.view == "month") this.cursor = new Date(c.getFullYear(), c.getMonth() + n, 1);
        else this.cursor = addDays(c, n * (this.view == "week" ? 7 : 1));
        this.changed();
    },
    goto(d) {
        this.cursor = startOfDay(d);
        this.changed();
    }
};

(function seed() {
    const base = weekStart(new Date()).getTime();
    /* [calendar, title, day of the week (0 = Monday), start "h:mm", minutes] */
    const rows = [
        ["team", "Stand-up", 0, "9:30", 30], ["work", "Design review", 0, "11:00", 90], ["home", "Dentist", 0, "17:15", 45],
        ["team", "Stand-up", 1, "9:30", 30], ["work", "Roadmap workshop", 1, "10:00", 120], ["work", "1:1 with Sam", 1, "11:00", 60],
        ["fit", "Climbing", 1, "18:30", 90], ["team", "Stand-up", 2, "9:30", 30], ["work", "Customer call", 2, "14:00", 60],
        ["work", "Write the report", 2, "14:30", 120], ["home", "Groceries", 2, "18:00", 45],
        ["team", "Stand-up", 3, "9:30", 30], ["work", "Sprint planning", 3, "10:30", 90], ["fit", "Lunch run", 3, "12:30", 60],
        ["work", "Interview", 3, "15:00", 60], ["team", "Retro", 3, "15:30", 60], ["home", "Piano lesson", 3, "19:00", 60],
        ["team", "Stand-up", 4, "9:30", 30], ["work", "Demo day", 4, "13:00", 120], ["team", "Team lunch", 4, "12:00", 60],
        ["home", "Movie night", 4, "20:00", 150], ["fit", "Swimming", 5, "9:00", 60], ["home", "Brunch with friends", 5, "11:30", 120],
        ["home", "Hiking", 6, "10:00", 240], ["fit", "Stretching", 6, "18:00", 30],
        ["work", "Quarterly planning", 8, "10:00", 180], ["team", "Offsite", 9, "9:00", 480], ["home", "Dinner", 11, "19:30", 120],
        ["fit", "Climbing", -6, "18:30", 90], ["work", "Budget review", -5, "14:00", 60], ["home", "Birthday party", -3, "19:00", 180]
    ];
    for (const [cal, title, day, at, mins] of rows) {
        const d = addDays(new Date(base), day);
        const m = parseClock(at);
        const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m).getTime();
        AGENDA.add({ cal, title, start, end: start + mins * MIN });
    }
})();

/* ---------------------------------------------------------------- Helpers */

function fit(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + "...").width > width) s = s.slice(0, -1);
    return s + "...";
}

function clipTo(ctx, x, y, w, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
}

/* Places the events of a day side by side: { ev, col, cols } */
function layoutDay(events) {
    const out = [];
    let cluster = [], clusterEnd = 0;
    const flush = () => {
        const cols = [];
        for (const item of cluster) {
            let c = 0;
            while (cols[c] > item.ev.start) c++;
            cols[c] = item.ev.end;
            item.col = c;
        }
        for (const item of cluster) item.cols = cols.length;
        out.push(...cluster);
        cluster = [];
    };
    for (const ev of events) {
        if (cluster.length && ev.start >= clusterEnd) flush();
        cluster.push({ ev, col: 0, cols: 1 });
        clusterEnd = Math.max(clusterEnd, ev.end);
    }
    flush();
    return out;
}

const box = () => new (require("Elements").element)({});

/* ---------------------------------------------------------------- Event form */

/* The popover to create or edit an event. |ev| is in the store already when |isNew| is false. */
function editEvent(ev, isNew, anchor, done) {
    const cal = AGENDA.calendar(ev.cal);
    const form = box();
    form.style.flexDirection = "column";
    form.style.gap = 10;

    const title = UI.create("input", { placeholder: "Add a title", value: ev.title });
    title.style.width = 292;
    const when = UI.create("text", { variant: "small" }, "");
    const day = startOfDay(new Date(ev.start));
    when.content = DAY_NAMES[day.getDay()] + ", " + MONTH_NAMES[day.getMonth()] + " " + day.getDate();

    const times = box();
    times.style.flexDirection = "row";
    times.style.gap = 8;
    times.style.alignItems = "center";
    const from = UI.create("input", { value: hhmm(ev.start) });
    const to = UI.create("input", { value: hhmm(ev.end) });
    from.style.width = 100;
    to.style.width = 100;
    const dash = UI.create("text", { variant: "small" }, "to");
    dash.style.width = 20;
    times.add(from);
    times.add(dash);
    times.add(to);

    const select = UI.create("select", {
        value: ev.cal,
        options: AGENDA.calendars.map((c) => ({ value: c.id, label: c.name }))
    });
    select.style.width = 292;

    const buttons = box();
    buttons.style.flexDirection = "row";
    buttons.style.gap = 8;
    buttons.style.justifyContent = "flex-end";
    const cancel = UI.create("button", { variant: "ghost", size: "sm" }, isNew ? "Cancel" : "Delete");
    const save = UI.create("button", { size: "sm" }, isNew ? "Create" : "Save");
    buttons.add(cancel);
    buttons.add(save);

    for (const el of [title, when, times, select, buttons]) form.add(el);

    let handle = null, finished = false;
    const finish = (result) => {
        if (finished) return;
        finished = true;
        done && done(result);
    };
    const commit = () => {
        const a = parseClock(from.value), b = parseClock(to.value);
        const d0 = startOfDay(new Date(ev.start)).getTime();
        ev.title = (title.value || "").trim() || "Untitled";
        ev.cal = select.value || ev.cal;
        if (a >= 0) ev.start = d0 + a * MIN;
        ev.end = b > a && a >= 0 ? d0 + b * MIN : Math.max(ev.end, ev.start + SNAP * MIN);
        if (isNew) AGENDA.add(ev);
        else AGENDA.changed();
        finish("save");
        handle.close("done");
    };
    save.on("press", commit);
    title.on("submit", commit);
    cancel.on("press", () => {
        if (!isNew) AGENDA.remove(ev);
        finish(isNew ? "cancel" : "delete");
        handle.close("done");
    });

    handle = UI.popover(anchor, form, {
        side: "right", align: "start", width: 320, padding: 14,
        onClose: () => finish("dismiss")
    });
    setTimeout(() => UI.focus(title), 80);
    return handle;
}

/* ---------------------------------------------------------------- Week and day grid */

const GUTTER = 56, HOUR_H = 52, HEAD_H = 64;

class AgendaHead extends UI.Component {
    get interactive() { return false; }
    constructor(attributes) {
        super(attributes);
        this.style.height = HEAD_H;
        this.style.flexShrink = 0;
        AGENDA.subscribe(() => this.requestPaint());
    }
    days() {
        return AGENDA.view == "day" ? [AGENDA.cursor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart(AGENDA.cursor), i));
    }
    paint(ctx, w, h) {
        const t = UI.theme, days = this.days(), colW = (w - GUTTER - 12) / days.length, today = new Date();
        ctx.fillStyle = t.border;
        ctx.fillRect(0, h - 1, w, 1);
        days.forEach((d, i) => {
            const x = GUTTER + i * colW, isToday = sameDay(d, today);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
            ctx.fillStyle = isToday ? t.primary : t.mutedForeground;
            const name = DAY_NAMES[d.getDay()].slice(0, 3).toUpperCase();
            ctx.fillText(name, x + colW / 2 - ctx.measureText(name).width / 2, 16);
            if (isToday) {
                ctx.fillStyle = t.primary;
                ctx.beginPath();
                ctx.arc(x + colW / 2, 40, 14, 0, Math.PI * 2);
                ctx.fill();
            }
            UI.setFont(ctx, { fontSize: 17, fontFamily: t.fontFamily, fontStyle: "bold" });
            ctx.fillStyle = isToday ? t.primaryForeground : t.foreground;
            const num = String(d.getDate());
            ctx.fillText(num, x + colW / 2 - ctx.measureText(num).width / 2, 40.5);
        });
    }
}

class AgendaGrid extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "default"; }

    constructor(attributes) {
        super(attributes);
        this.style.height = HOUR_H * 24;
        this.style.flexShrink = 0;
        this.drag = null;
        this.ghost = null;
        this.lastNow = 0;
        AGENDA.subscribe(() => this.requestPaint());
    }

    days() {
        return AGENDA.view == "day" ? [AGENDA.cursor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart(AGENDA.cursor), i));
    }

    /* Where an event is drawn : { x, y, w, h } in the canvas */
    rectOf(ev, dayIndex, col, cols, colW) {
        const dayStart = startOfDay(this.days()[dayIndex]).getTime();
        const y0 = (Math.max(ev.start, dayStart) - dayStart) / HOUR * HOUR_H;
        const y1 = (Math.min(ev.end, dayStart + DAY) - dayStart) / HOUR * HOUR_H;
        const x = GUTTER + dayIndex * colW + 2 + col * (colW - 6) / cols;
        return { x, y: y0 + 1, w: (colW - 6) / cols - 2, h: Math.max(14, y1 - y0 - 2) };
    }

    placed(w) {
        const days = this.days(), colW = (w - GUTTER - 12) / days.length, out = [];
        days.forEach((d, i) => {
            for (const item of layoutDay(AGENDA.onDay(d))) {
                out.push({ ev: item.ev, i, r: this.rectOf(item.ev, i, item.col, item.cols, colW) });
            }
        });
        return out;
    }

    hit(x, y) {
        const w = this.getDimensions().width, days = this.days(), colW = (w - GUTTER - 12) / days.length;
        const placed = this.placed(w);
        for (let k = placed.length - 1; k >= 0; k--) {
            const p = placed[k], r = p.r;
            if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
                return { ev: p.ev, edge: y >= r.y + r.h - 7 && r.h > 20, colW };
            }
        }
        const i = Math.floor((x - GUTTER) / colW);
        return i >= 0 && i < days.length ? { ev: null, day: days[i], colW } : null;
    }

    onPointerDown(e) {
        const h = this.hit(e.layerX, e.layerY);
        this.drag = null;
        if (!h) return;
        this.press = { x: e.x, y: e.y, hit: h, ly: e.layerY };
        if (h.ev) {
            this.drag = { ev: h.ev, mode: h.edge ? "resize" : "move", start: h.ev.start, end: h.ev.end, moved: false, colW: h.colW };
        }
    }

    onPointerMove(dx, dy) {
        const d = this.drag;
        if (!d) return;
        if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        d.moved = true;
        const dt = snapMs(dy / HOUR_H * HOUR);
        if (d.mode == "resize") {
            d.ev.end = Math.max(d.start + SNAP * MIN, snapMs(d.end + dy / HOUR_H * HOUR));
        } else {
            const days = AGENDA.view == "day" ? 0 : Math.round(dx / d.colW);
            d.ev.start = d.start + dt + days * DAY;
            d.ev.end = d.end + dt + days * DAY;
        }
        this.requestPaint();
    }

    onPointerUp(dx, dy, e) {
        const d = this.drag, p = this.press;
        this.drag = null;
        if (d && d.moved) {
            AGENDA.changed();
            return;
        }
        if (!p || !p.hit) return;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) return;
        const anchor = { x: e.x, y: e.y };
        if (p.hit.ev) {
            editEvent(p.hit.ev, false, anchor);
            return;
        }
        /* An empty slot : a new event of one hour, shown while its form is open */
        const day = startOfDay(p.hit.day).getTime();
        const start = day + Math.min(23 * HOUR, Math.floor(p.ly / HOUR_H * 4) * 15 * MIN);
        const ev = { cal: "work", title: "", start, end: start + HOUR };
        this.ghost = ev;
        this.requestPaint();
        editEvent(ev, true, anchor, () => { this.ghost = null; this.requestPaint(); });
    }

    paint(ctx, w, h) {
        const t = UI.theme, days = this.days(), colW = (w - GUTTER - 12) / days.length, now = new Date();

        UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
        for (let hour = 0; hour < 24; hour++) {
            const y = hour * HOUR_H;
            ctx.fillStyle = t.border;
            ctx.fillRect(GUTTER - 6, y, w - GUTTER + 6, 1);
            if (hour) {
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(pad2(hour) + ":00", 8, y + 0.5);
            }
        }
        for (let i = 0; i <= days.length; i++) {
            ctx.fillStyle = t.border;
            ctx.fillRect(GUTTER + i * colW, 0, 1, h);
        }
        days.forEach((d, i) => {
            if (sameDay(d, now)) {
                ctx.fillStyle = UI.alpha(t.primary, 0.05);
                ctx.fillRect(GUTTER + i * colW + 1, 0, colW - 1, h);
            }
        });

        const draw = (ev, i, r, ghost) => {
            const c = AGENDA.calendar(ev.cal).color;
            ctx.fillStyle = UI.alpha(c, ghost ? 0.18 : 0.28);
            ctx.fillRect(r.x, r.y, r.w, r.h, 5);
            ctx.fillStyle = c;
            ctx.fillRect(r.x, r.y + 2, 3, r.h - 4, 1.5);
            clipTo(ctx, r.x, r.y, r.w, r.h);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily, fontStyle: "bold" });
            ctx.fillStyle = t.foreground;
            ctx.fillText(fit(ctx, ev.title || "(New event)", r.w - 14), r.x + 9, r.y + 11);
            if (r.h >= 34) {
                UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(fit(ctx, hhmm(ev.start) + " - " + hhmm(ev.end), r.w - 14), r.x + 9, r.y + 27);
            }
            ctx.restore();
        };
        for (const p of this.placed(w)) draw(p.ev, p.i, p.r, false);
        if (this.ghost) {
            const i = days.findIndex((d) => sameDay(d, new Date(this.ghost.start)));
            if (i >= 0) draw(this.ghost, i, this.rectOf(this.ghost, i, 0, 1, colW), true);
        }

        /* The "now" line */
        const i = days.findIndex((d) => sameDay(d, now));
        if (i >= 0) {
            const y = (now.getHours() * 60 + now.getMinutes()) / 60 * HOUR_H;
            ctx.fillStyle = "#ef4444";
            ctx.fillRect(GUTTER + i * colW, y - 1, colW, 2);
            ctx.beginPath();
            ctx.arc(GUTTER + i * colW, y, 5, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

/* ---------------------------------------------------------------- Month */

const MONTH_HEAD = 30;

class AgendaMonth extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "default"; }

    constructor(attributes) {
        super(attributes);
        this.style.flexGrow = 1;
        this.style.flexShrink = 1;
        this.style.flexBasis = 0;
        AGENDA.subscribe(() => this.requestPaint());
    }

    weeks() {
        const c = AGENDA.cursor, first = weekStart(new Date(c.getFullYear(), c.getMonth(), 1));
        const last = new Date(c.getFullYear(), c.getMonth() + 1, 0);
        const n = Math.ceil(((weekStart(last).getTime() - first.getTime()) / DAY + 7) / 7);
        return { first, n };
    }

    cell(x, y, w, h) {
        const { first, n } = this.weeks();
        const col = Math.floor(x / (w / 7)), row = Math.floor((y - MONTH_HEAD) / ((h - MONTH_HEAD) / n));
        return col >= 0 && col < 7 && row >= 0 && row < n ? addDays(first, row * 7 + col) : null;
    }

    onPress(e) {
        if (e.layerX === undefined) return;
        const d = this.getDimensions(), day = this.cell(e.layerX, e.layerY, d.width, d.height);
        if (!day) return;
        AGENDA.view = "day";
        AGENDA.goto(day);
    }

    paint(ctx, w, h) {
        const t = UI.theme, { first, n } = this.weeks(), cw = w / 7, ch = (h - MONTH_HEAD) / n, now = new Date();
        const month = AGENDA.cursor.getMonth();
        UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
        for (let c = 0; c < 7; c++) {
            ctx.fillStyle = t.mutedForeground;
            const name = DAY_NAMES[(c + 1) % 7].slice(0, 3).toUpperCase();
            ctx.fillText(name, c * cw + 10, MONTH_HEAD / 2 + 1);
        }
        for (let r = 0; r < n; r++) {
            for (let c = 0; c < 7; c++) {
                const d = addDays(first, r * 7 + c), x = c * cw, y = MONTH_HEAD + r * ch;
                const inMonth = d.getMonth() == month, today = sameDay(d, now);
                ctx.fillStyle = t.border;
                ctx.fillRect(x, y, cw, 1);
                ctx.fillRect(x, y, 1, ch);
                if (!inMonth) {
                    ctx.fillStyle = UI.alpha(t.muted, 0.35);
                    ctx.fillRect(x + 1, y + 1, cw - 1, ch - 1);
                }
                if (today) {
                    ctx.fillStyle = t.primary;
                    ctx.beginPath();
                    ctx.arc(x + 20, y + 16, 11, 0, Math.PI * 2);
                    ctx.fill();
                }
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily, fontStyle: today ? "bold" : "normal" });
                ctx.fillStyle = today ? t.primaryForeground : inMonth ? t.foreground : t.mutedForeground;
                const num = String(d.getDate());
                ctx.fillText(num, x + 20 - ctx.measureText(num).width / 2, y + 16.5);

                const events = AGENDA.onDay(d), room = Math.max(0, Math.floor((ch - 34) / 20));
                events.slice(0, room < events.length ? Math.max(0, room - 1) : room).forEach((ev, k) => {
                    const cy = y + 32 + k * 20, col = AGENDA.calendar(ev.cal).color;
                    ctx.fillStyle = UI.alpha(col, 0.25);
                    ctx.fillRect(x + 5, cy, cw - 10, 17, 4);
                    ctx.fillStyle = col;
                    ctx.fillRect(x + 5, cy + 2, 3, 13, 1.5);
                    clipTo(ctx, x + 5, cy, cw - 10, 17);
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                    ctx.fillStyle = t.foreground;
                    ctx.fillText(fit(ctx, hhmm(ev.start) + " " + ev.title, cw - 24), x + 13, cy + 11);
                    ctx.restore();
                });
                if (room < events.length) {
                    const shown = Math.max(0, room - 1);
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText("+" + (events.length - shown) + " more", x + 10, y + 32 + shown * 20 + 9);
                }
            }
        }
    }
}

/* ---------------------------------------------------------------- Sidebar and toolbar pieces */

/* The Month / Week / Day switch */
class AgendaSwitch extends UI.Component {
    get interactive() { return true; }
    constructor(attributes) {
        super(attributes);
        this.style.width = 210;
        this.style.height = 34;
        this.style.flexShrink = 0;
        this.items = ["month", "week", "day"];
        AGENDA.subscribe(() => this.requestPaint());
    }
    onPress(e) {
        if (e.layerX === undefined) return;
        const i = Math.min(2, Math.max(0, Math.floor(e.layerX / (this.getDimensions().width / 3))));
        this.pick(this.items[i]);
    }
    pick(view) {
        if (AGENDA.view == view) return;
        AGENDA.view = view;
        AGENDA.changed();
    }
    paint(ctx, w, h) {
        const t = UI.theme, sw = (w - 8) / 3;
        ctx.fillStyle = t.muted;
        ctx.fillRect(0, 0, w, h, 8);
        const x = this.tween("x", this.items.indexOf(AGENDA.view) * sw, 180);
        ctx.fillStyle = t.background;
        ctx.fillRect(4 + x, 4, sw, h - 8, 6);
        this.items.forEach((name, i) => {
            const active = name == AGENDA.view;
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily, fontStyle: active ? "bold" : "normal" });
            ctx.fillStyle = active ? t.foreground : t.mutedForeground;
            const label = name[0].toUpperCase() + name.slice(1);
            ctx.fillText(label, 4 + i * sw + sw / 2 - ctx.measureText(label).width / 2, h / 2 + 3);
        });
    }
}

/* A calendar of the list : a colored check box and its name */
class AgendaCalRow extends UI.Component {
    get interactive() { return true; }
    constructor(attributes) {
        super(attributes);
        this.style.height = 32;
        this.style.flexShrink = 0;
        this.calendar = null;
        AGENDA.subscribe(() => this.requestPaint());
    }
    onPress() {
        if (!this.calendar) return;
        this.calendar.on = !this.calendar.on;
        AGENDA.changed();
    }
    paint(ctx, w, h) {
        const t = UI.theme, c = this.calendar;
        if (!c) return;
        const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
        ctx.fillStyle = UI.alpha(t.accent, hover);
        ctx.fillRect(0, 0, w, h, 6);
        const on = this.tween("on", c.on ? 1 : 0, 150);
        ctx.fillStyle = UI.alpha(c.color, 0.25 + 0.75 * on);
        ctx.fillRect(10, h / 2 - 8, 16, 16, 4);
        if (on < 1) {
            ctx.fillStyle = t.background;
            ctx.fillRect(12, h / 2 - 6, 12, 12, 3);
        }
        if (on > 0.5) {
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(14, h / 2 + 0.5);
            ctx.lineTo(17.5, h / 2 + 4);
            ctx.lineTo(23, h / 2 - 3);
            ctx.stroke();
        }
        UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
        ctx.fillStyle = c.on ? t.foreground : t.mutedForeground;
        ctx.fillText(c.name, 38, h / 2 + 3);
    }
}

UI.define("agenda-head", AgendaHead);
UI.define("agenda-grid", AgendaGrid);
UI.define("agenda-month", AgendaMonth);
UI.define("agenda-switch", AgendaSwitch);
UI.define("agenda-cal-row", AgendaCalRow);
