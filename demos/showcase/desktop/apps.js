/*
 * The apps of the shell. Each one fills the body of its window (a column) with components of the UI kit,
 * or with its own component when it draws itself (the terminal, the photos).
 */
"use strict";

function app(def) { Shell.apps[def.id] = def; }
function row(gap) {
    const r = Elements.Create("section", {});
    Object.assign(r.style, { flexDirection: "row", gap: gap || 8, alignItems: "center" });
    return r;
}
function column(gap, pad) {
    const c = Elements.Create("section", {});
    Object.assign(c.style, { flexDirection: "column", gap: gap || 8, flexGrow: 1 });
    if (pad) Object.assign(c.style, { paddingLeft: pad, paddingRight: pad, paddingTop: pad, paddingBottom: pad });
    return c;
}

app({ id: "launcher", name: "Launcher", icon: "ion-grid", colors: ["#5b5bf7", "#2b1d8c"], create() {} });

/* ------------------------------------------------------------------------------------------- Notes */
app({
    id: "notes", name: "Notes", icon: "ion-document-text", colors: ["#ffd25a", "#f39a1e"], width: 460, height: 380, x: 90, y: 70,
    keywords: "text write",
    create(body) {
        const c = column(10, 16);
        c.add(UI.create("text", { variant: "h4" }, "Ideas for nidium OS"));
        const area = UI.create("textarea", { rows: 9 });
        area.value = "- Windows are canvases: shaders on any of them\n- A dock that bends like liquid\n- Apps in JS, rendering by Skia, no browser\n- Wobbly windows, genie minimize\n- 120 Hz everywhere, idle at rest";
        area.style.flexGrow = 1;
        c.add(area);
        const r = row(8);
        const save = UI.create("button", {}, "Save");
        save.on("press", () => notify("Note saved", "Ideas for nidium OS", "success"));
        r.add(save);
        r.add(UI.create("button", { variant: "outline" }, "Share"));
        c.add(r);
        body.add(c);
    }
});

/* ------------------------------------------------------------------------------------------- Terminal */
class TerminalView extends UI.Component {
    get focusable() { return true; }
    get acceptsText() { return true; }
    get interactive() { return true; }
    cursorStyle() { return "text"; }
    constructor(a) {
        super(a);
        this.style.flexGrow = 1;
        this.lines = ["nidium os 0.1 (" + new Date().toDateString() + ")", "type 'help'", ""];
        this.input = "";
        this.started = Date.now();
    }
    paint(ctx, w, h) {
        ctx.fillStyle = "#0b0d12";
        ctx.fillRect(0, 0, w, h, 0);
        UI.setFont(ctx, { fontSize: 13, fontFamily: UI.theme.fontFamilyMono });
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        const lh = 18, rows = Math.floor((h - 16) / lh) - 1;
        const shown = this.wrap(w - 28).slice(-rows);
        shown.forEach((l, i) => {
            ctx.fillStyle = l.startsWith("$") ? "#8be9fd" : l.startsWith("!") ? "#ff6e6e" : "#c9d1d9";
            ctx.fillText(l, 14, 22 + i * lh);
        });
        const y = 22 + shown.length * lh;
        ctx.fillStyle = "#50fa7b";
        ctx.fillText("$ ", 14, y);
        ctx.fillStyle = "#f8f8f2";
        ctx.fillText(this.input, 30, y);
        if (this.focused) {
            const x = 30 + UI.measureText(this.input, { fontSize: 13, fontFamily: UI.theme.fontFamilyMono });
            ctx.fillStyle = "rgba(248, 248, 242, 0.8)";
            ctx.fillRect(x + 1, y - 12, 8, 15);
        }
    }
    /* The lines as they are drawn: a line wider than maxW is cut in pieces that fit it */
    wrap(maxW) {
        const font = { fontSize: 13, fontFamily: UI.theme.fontFamilyMono };
        const out = [];
        for (const line of this.lines) {
            if (UI.measureText(line, font) <= maxW) { out.push(line); continue; }
            let rest = line;
            while (rest.length) {
                let n = rest.length;
                while (n > 1 && UI.measureText(rest.slice(0, n), font) > maxW) n--;
                // Break after the last space that fits, a word is only cut when it's longer than the line
                const space = rest.lastIndexOf(" ", n - 1);
                if (n < rest.length && space > 0) n = space + 1;
                out.push(rest.slice(0, n));
                rest = rest.slice(n);
            }
        }
        return out;
    }
    onText(text) { this.input += text; this.requestPaint(); }
    onKeyDown(e) {
        if (e.keyCode == 8) { this.input = this.input.slice(0, -1); this.requestPaint(); }
        if (e.keyCode == 13) { this.run(this.input.trim()); this.input = ""; this.requestPaint(); }
    }
    run(cmd) {
        this.lines.push("$ " + cmd);
        const [name, ...args] = cmd.split(/\s+/);
        const out = (s) => this.lines.push(s);
        switch (name) {
            case "": break;
            case "help": out("apps, open <app>, theme dark|light, notify <text>, date, uptime, clear"); break;
            case "apps": out(Object.keys(Shell.apps).filter((a) => a != "launcher").join("  ")); break;
            case "open": Shell.apps[args[0]] ? openApp(args[0]) : out("! no app " + args[0]); break;
            case "theme": setTheme(args[0] == "light" ? "light" : "dark"); break;
            case "notify": notify(args.join(" ") || "Ping", "from the terminal"); break;
            case "date": out(new Date().toString()); break;
            case "uptime": out(((Date.now() - this.started) / 1000).toFixed(1) + " s"); break;
            case "clear": this.lines = []; break;
            default: out("! command not found: " + name);
        }
    }
}
UI.define("shell-terminal", TerminalView);

app({
    id: "terminal", name: "Terminal", icon: "ion-code", colors: ["#3a3f4b", "#12151c"], width: 560, height: 330, x: 960, y: 90,
    keywords: "shell console",
    create(body) {
        const t = UI.create("shell-terminal");
        body.add(t);
        ["apps", "date"].forEach((c) => t.run(c));
    }
});

/* ------------------------------------------------------------------------------------------- Calculator */
app({
    id: "calculator", name: "Calculator", icon: "ion-calculator", colors: ["#ff8a3d", "#d9480f"], width: 300, height: 420, x: 640, y: 160,
    keywords: "math",
    create(body) {
        const c = column(8, 14);
        let expr = "";
        const display = UI.create("text", { variant: "h2", align: "right" }, "0");
        display.style.height = 56;
        c.add(display);
        const keys = [["C", "(", ")", "/"], ["7", "8", "9", "*"], ["4", "5", "6", "-"], ["1", "2", "3", "+"], ["0", ".", "<", "="]];
        for (const line of keys) {
            const r = row(8);
            r.style.flexGrow = 1;
            r.style.alignItems = "stretch";
            for (const k of line) {
                const op = "/*-+=".includes(k);
                const b = UI.create("button", { variant: op ? "default" : "secondary", size: "lg" }, k);
                b.style.flexGrow = 1;
                b.style.flexBasis = 0;
                b.on("press", () => {
                    if (k == "C") expr = "";
                    else if (k == "<") expr = expr.slice(0, -1);
                    else if (k == "=") {
                        try { expr = /^[0-9+\-*/().\s]+$/.test(expr) ? String(Math.round(Function("return (" + expr + ")")() * 1e10) / 1e10) : ""; }
                        catch (e) { expr = ""; display.content = "Error"; return; }
                    } else expr += k;
                    display.content = expr || "0";
                });
                r.add(b);
            }
            c.add(r);
        }
        body.add(c);
    }
});

/* ------------------------------------------------------------------------------------------- Photos */
class ArtView extends UI.Component {
    get interactive() { return false; }
    constructor(a) { super(a); this.style.flexGrow = 1; this.seed = 3; }
    paint(ctx, w, h) {
        // Generative "photos": layered hills under a sky, from a seed
        let s = this.seed * 9301 + 49297;
        const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
        const hue = Math.floor(rnd() * 360);
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, `hsl(${hue}, 60, 18)`);
        g.addColorStop(0.6, `hsl(${(hue + 40) % 360}, 75, 62)`);
        g.addColorStop(1, `hsl(${(hue + 60) % 360}, 85, 80)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = `hsla(${(hue + 50) % 360}, 100, 92, 0.9)`;
        ctx.beginPath(); ctx.arc(w * (0.2 + rnd() * 0.6), h * (0.25 + rnd() * 0.2), 26 + rnd() * 30, 0, Math.PI * 2); ctx.fill();
        for (let l = 0; l < 4; l++) {
            const base = h * (0.5 + l * 0.13), amp = 30 + rnd() * 40, f1 = 1 + rnd() * 3, f2 = 4 + rnd() * 6, ph = rnd() * 6;
            ctx.fillStyle = `hsl(${(hue + 200 + l * 12) % 360}, ${40 + l * 5}, ${34 - l * 7})`;
            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let x = 0; x <= w; x += 8) ctx.lineTo(x, base - Math.sin(x / w * f1 * Math.PI + ph) * amp - Math.sin(x / w * f2 * Math.PI) * amp * 0.25);
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fill();
        }
    }
}
UI.define("shell-art", ArtView);

app({
    id: "photos", name: "Photos", icon: "ion-images", colors: ["#ff5fa2", "#7b2ff7"], width: 520, height: 400, x: 520, y: 380,
    keywords: "images gallery",
    create(body) {
        const art = UI.create("shell-art");
        body.add(art);
        const r = row(8);
        Object.assign(r.style, { paddingLeft: 12, paddingRight: 12, paddingTop: 10, paddingBottom: 10, justifyContent: "space-between" });
        const caption = UI.create("text", { variant: "muted" }, "Landscape #3");
        const prev = UI.create("button", { variant: "outline", size: "sm", icon: "ion-chevron-left" }, "Previous");
        const next = UI.create("button", { variant: "outline", size: "sm", icon: "ion-chevron-right" }, "Next");
        const go = (d) => { art.seed = Math.max(1, art.seed + d); caption.content = "Landscape #" + art.seed; art.requestPaint(); };
        prev.on("press", () => go(-1));
        next.on("press", () => go(1));
        r.add(prev); r.add(caption); r.add(next);
        body.add(r);
    }
});

/* ------------------------------------------------------------------------------------------- Settings */
app({
    id: "settings", name: "Settings", icon: "ion-ios-gear", colors: ["#9aa4b2", "#4b5563"], width: 420, height: 360, x: 600, y: 120,
    keywords: "preferences theme wallpaper",
    create(body) {
        const c = column(14, 20);
        c.add(UI.create("text", { variant: "h4" }, "Appearance"));
        const dark = UI.create("switch", { checked: UI.theme.name != "light" }, "Dark mode");
        dark.on("input", (e) => setTheme(e.checked ? "dark" : "light"));
        c.add(dark);
        const live = UI.create("switch", { checked: Shell.wallpaper.live }, "Live wallpaper");
        live.on("input", (e) => { Shell.wallpaper.live = e.checked; Shell.wallpaper.wake(); });
        c.add(live);
        c.add(UI.create("text", { variant: "muted" }, "Wallpaper color"));
        const hue = UI.create("slider", { value: Shell.wallpaper.hue * 100, trackWidth: 360 });
        hue.on("input", (e) => { Shell.wallpaper.set("hue", e.value / 100); Shell.wallpaper.wake(); });
        c.add(hue);
        c.add(UI.create("text", { variant: "muted" }, "Notifications"));
        const dnd = UI.create("switch", { checked: !!Shell.dnd }, "Do not disturb");
        dnd.on("input", (e) => { Shell.dnd = e.checked; });
        c.add(dnd);
        body.add(c);
    }
});
