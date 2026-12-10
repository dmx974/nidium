/*
 * The components of the launcher, defined in an <assets> script.
 */

const box = () => new (require("Elements").element)({});
const CARD_W = 220, CARD_H = 138;

function clipRect(ctx, x, y, w, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
}

/* The line without its last word, nor the punctuation before it */
function withoutLastWord(line) {
    const space = line.lastIndexOf(" ");
    let kept = space > 0 ? line.slice(0, space) : line;
    while (kept.length && ",.;: ".includes(kept[kept.length - 1])) kept = kept.slice(0, -1);
    return kept;
}

const isLetterOrDigit = (c) => (c.toLowerCase() !== c.toUpperCase() && c < "\u0080") || "0123456789".includes(c);

/* "Ripple tank" gives "RT", "Notes" gives "NO" */
function initials(title) {
    const words = title.split(" ").map((w) => [...w].filter(isLetterOrDigit).join("")).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "N").slice(0, 2)).toUpperCase();
}

/* A demo of the grid */
class LaunchCard extends UI.Component {
    /* A prop that changes repaints the card by itself */
    static get props() {
        return { item: { type: Object, default: null }, selected: { type: Boolean, default: false } };
    }
    get interactive() { return true; }
    constructor(attributes) {
        super(attributes);
        this.style.width = CARD_W;
        this.style.height = CARD_H;
        this.style.flexShrink = 0;
    }
    onPress() {
        this.emit("pick", {});
    }
    paint(ctx, w, h) {
        const t = UI.theme, it = this.item;
        if (!it) return;
        const hover = this.tween("hover", this.hovered ? 1 : 0, 140);
        const sel = this.tween("sel", this.selected ? 1 : 0, 140);

        ctx.fillStyle = UI.mix(t.card, t.accent, hover * 0.8);
        ctx.fillRect(0, 0, w, h, 12);
        ctx.lineWidth = 1;
        ctx.strokeStyle = this.selected ? t.primary : t.border;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
        if (sel > 0.01) {
            ctx.lineWidth = 2;
            ctx.strokeStyle = UI.alpha(t.primary, sel);
            ctx.strokeRect(1, 1, w - 2, h - 2, 12);
        }

        /* a colored band on the left, the category, the title, the description */
        clipRect(ctx, 0, 0, w, h);
        ctx.fillStyle = UI.alpha(it.color, 0.9);
        ctx.fillRect(16, 16, 8, 8, 4);
        UI.setFont(ctx, { fontSize: 10, fontFamily: t.fontFamilyStrong });
        ctx.fillStyle = t.mutedForeground;
        ctx.fillText(it.cat.toUpperCase(), 30, 24);

        UI.setFont(ctx, { fontSize: 16, fontFamily: t.fontFamily, fontStyle: "bold" });
        ctx.fillStyle = t.foreground;
        let title = it.title;
        if (ctx.measureText(title).width > w - 32) { while (title.length > 1 && ctx.measureText(title + "...").width > w - 32) title = title.slice(0, -1); title += "..."; }
        ctx.fillText(title, 16, 48);

        UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
        ctx.fillStyle = t.mutedForeground;
        const all = UI.wrapText(it.short, w - 32, { fontSize: 12, fontFamily: t.fontFamily });
        const lines = all.slice(0, 2);
        if (all.length > 2) lines[1] = withoutLastWord(lines[1]) + "...";
        lines.forEach((l, i) => ctx.fillText(l, 16, 72 + i * 17));

        UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
        ctx.fillStyle = UI.alpha("#a1a1aa", 0.8);
        ctx.fillText(it.lines + " lines", 16, h - 16);
        if (it.server) {
            ctx.fillStyle = UI.alpha(t.warning, 0.9);
            const s = "server";
            ctx.fillText(s, w - 16 - ctx.measureText(s).width, h - 16);
        } else if (it.isDir) {
            ctx.fillStyle = UI.alpha("#a1a1aa", 0.8);
            const s = it.files.length + " files";
            ctx.fillText(s, w - 16 - ctx.measureText(s).width, h - 16);
        }
        ctx.restore();
    }
}

/* A category of the sidebar */
class LaunchCat extends UI.Component {
    static get props() {
        return { cat: { type: Object, default: null }, count: { type: Number, default: 0 }, selected: { type: Boolean, default: false } };
    }
    get interactive() { return true; }
    constructor(attributes) {
        super(attributes);
        this.style.height = 36;
        this.style.flexShrink = 0;
    }
    onPress() {
        this.emit("pick", {});
    }
    paint(ctx, w, h) {
        const t = UI.theme, c = this.cat;
        if (!c) return;
        const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
        const sel = this.tween("sel", this.selected ? 1 : 0, 140);
        ctx.fillStyle = UI.alpha(t.accent, Math.max(hover * 0.6, sel));
        ctx.fillRect(0, 0, w, h, 8);
        ctx.fillStyle = c.color;
        ctx.beginPath();
        ctx.arc(20, h / 2, 4.5, 0, Math.PI * 2);
        ctx.fill();
        UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily, fontStyle: this.selected ? "bold" : "normal" });
        ctx.fillStyle = this.selected ? t.foreground : t.mutedForeground;
        ctx.fillText(c.label, 36, h / 2 + 3);
        UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
        ctx.fillStyle = t.mutedForeground;
        const n = String(this.count);
        ctx.fillText(n, w - 14 - ctx.measureText(n).width, h / 2 + 3);
    }
}

/* The picture of the preview pane: a gradient of the category and the initials of the demo */
class LaunchHero extends UI.Component {
    static get props() {
        return { item: { type: Object, default: null } };
    }
    get interactive() { return false; }
    constructor(attributes) {
        super(attributes);
        this.style.height = 120;
        this.style.flexShrink = 0;
    }
    paint(ctx, w, h) {
        const it = this.item, t = UI.theme;
        if (!it) return;
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, UI.alpha(it.color, 0.55));
        g.addColorStop(1, UI.alpha(it.color, 0.08));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h, 12);
        ctx.lineWidth = 1;
        ctx.strokeStyle = t.border;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 12);
        UI.setFont(ctx, { fontSize: 54, fontFamily: t.fontFamily, fontStyle: "bold" });
        ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
        const ini = initials(it.title);
        ctx.fillText(ini, w / 2 - ctx.measureText(ini).width / 2, h / 2 + 18);
    }
}

UI.define("launch-card", LaunchCard);
UI.define("launch-cat", LaunchCat);
UI.define("launch-hero", LaunchHero);
