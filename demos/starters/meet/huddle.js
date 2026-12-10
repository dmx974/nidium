/*
 * Huddle: the components of the video call starter.
 * Defined in an <assets> script: it runs before the layout is created.
 * There is no camera nor microphone: the pictures are generated, the audio levels are made up.
 */

const box = () => new (require("Elements").element)({});
const NAMES = ["You", "Maya", "Leo", "Ana", "Kofi", "Iris", "Noah", "Zoe", "Sam", "Lena", "Omar", "Ivy"];
const TILE_BG = "#09090b";
const RADIUS = 14;

/* A color from a hue : "hsl(h, s, l)" with plain numbers */
const hsl = (h, s, l, a) => (a === undefined ? `hsl(${Math.round(h)}, ${s}, ${l})` : `hsla(${Math.round(h)}, ${s}, ${l}, ${a})`);

/* ---------------------------------------------------------------- Tile */

/*
    One participant : a generated "camera" (moving light, a silhouette), the
    name, the state of the microphone, and a ring that glows while the person
    speaks. The person is { name, hue, cam, muted, level, speaking, you }.
*/
class HuddleTile extends UI.Component {
    get interactive() { return true; }
    cursorStyle() { return "pointer"; }

    constructor(attributes) {
        super(attributes);
        this.style.position = "relative";
        this.style.flexShrink = 0;
        this.p = null;
        this.compact = false;
        this.frame = 0;
    }

    onPress() {
        this.emit("pick", { p: this.p });
    }

    camera(ctx, w, h, now, p) {
        const hue = p.hue;
        ctx.fillStyle = hsl(hue, 35, 14);
        ctx.fillRect(0, 0, w, h);
        /* two slow lights */
        for (let i = 0; i < 2; i++) {
            const a = now * (0.35 + i * 0.22) + p.seed * 7 + i * 2.1;
            const x = w * (0.5 + 0.38 * Math.sin(a)), y = h * (0.45 + 0.3 * Math.cos(a * 1.3));
            const r = Math.max(w, h) * (0.55 - i * 0.1);
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, hsl(hue + i * 40, 70, 42, 0.55));
            g.addColorStop(1, hsl(hue + i * 40, 70, 42, 0));
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
        }
        /* a silhouette that sways, and nods while it speaks */
        const sway = Math.sin(now * 0.8 + p.seed * 5) * w * 0.02;
        const nod = p.speaking ? Math.sin(now * 9) * h * 0.012 : 0;
        const cx = w / 2 + sway, head = Math.min(w, h) * 0.17;
        ctx.fillStyle = hsl(hue, 30, 9, 0.85);
        ctx.fillRect(cx - head * 2.1, h * 0.7 + nod, head * 4.2, h, head * 1.6);
        ctx.beginPath();
        ctx.arc(cx, h * 0.46 + nod, head, 0, Math.PI * 2);
        ctx.fill();
    }

    /* A shared screen : a window with a title bar, lines of text and a chart */
    screenshot(ctx, w, h, now) {
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#1e293b";
        ctx.fillRect(0, 0, w, h * 0.09);
        const u = w / 100;
        for (let i = 0; i < 3; i++) {
            ctx.fillStyle = ["#f87171", "#fbbf24", "#4ade80"][i];
            ctx.beginPath();
            ctx.arc(u * (3 + i * 3), h * 0.045, u * 0.9, 0, Math.PI * 2);
            ctx.fill();
        }
        for (let i = 0; i < 9; i++) {
            ctx.fillStyle = i % 3 == 0 ? "#38bdf8" : "#475569";
            ctx.fillRect(u * 5, h * (0.16 + i * 0.075), u * (14 + ((i * 37) % 30)), h * 0.03, 3);
        }
        for (let i = 0; i < 7; i++) {
            const k = 0.35 + 0.55 * Math.abs(Math.sin(i * 1.7 + now * 0.6));
            ctx.fillStyle = "#6366f1";
            ctx.fillRect(u * (58 + i * 5.5), h * (0.9 - 0.5 * k), u * 3.6, h * 0.5 * k, 3);
        }
    }

    avatar(ctx, w, h, p) {
        ctx.fillStyle = "#18181b";
        ctx.fillRect(0, 0, w, h);
        const r = Math.min(w, h) * 0.2;
        ctx.fillStyle = hsl(p.hue, 45, 38);
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
        ctx.fill();
        UI.setFont(ctx, { fontSize: Math.round(r * 0.9), fontFamily: UI.theme.fontFamily, fontStyle: "bold" });
        ctx.fillStyle = "#ffffff";
        const s = p.name[0];
        ctx.fillText(s, w / 2 - ctx.measureText(s).width / 2, h / 2 + r * 0.12);
    }

    paint(ctx, w, h) {
        const p = this.p;
        if (!p) return;
        const t = UI.theme, now = Date.now() / 1000;
        const glow = this.tween("glow", p.speaking ? 1 : 0, 180);

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        p.screen ? this.screenshot(ctx, w, h, now) : p.cam ? this.camera(ctx, w, h, now, p) : this.avatar(ctx, w, h, p);

        /* rounded corners : a thick stroke of the background color around */
        ctx.strokeStyle = TILE_BG;
        ctx.lineWidth = RADIUS * 2;
        ctx.strokeRect(-RADIUS, -RADIUS, w + RADIUS * 2, h + RADIUS * 2, RADIUS * 2);

        const small = this.compact || w < 220;
        const fs = small ? 11 : 13;
        UI.setFont(ctx, { fontSize: fs, fontFamily: t.fontFamily });
        const label = p.you ? p.name + " (you)" : p.name;
        const iconW = p.muted ? 0 : 0;
        const lw = ctx.measureText(label).width + 34;
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.fillRect(10, h - 10 - (small ? 22 : 28), lw, small ? 22 : 28, small ? 6 : 8);
        /* the microphone */
        const my = h - 10 - (small ? 11 : 14);
        UI.drawIcon(ctx, p.muted ? "ion-android-microphone-off" : "ion-android-microphone", 23, my, small ? 12 : 14, p.muted ? "#f87171" : "#e4e4e7");
        UI.setFont(ctx, { fontSize: fs, fontFamily: t.fontFamily });
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, 36, my + 1);
        /* the level of the voice */
        if (!p.muted && p.level > 0.05) {
            ctx.fillStyle = "#4ade80";
            for (let i = 0; i < 3; i++) {
                const k = Math.min(1, p.level * (1 + i * 0.35));
                ctx.fillRect(w - 20 + i * 5, h - 14 - 12 * k, 3, 12 * k, 1.5);
            }
        }
        ctx.restore();

        if (glow > 0.01) {
            ctx.strokeStyle = `rgba(74, 222, 128, ${glow})`;
            ctx.lineWidth = 3;
            ctx.strokeRect(1.5, 1.5, w - 3, h - 3, RADIUS);
        }
    }
}

/* ---------------------------------------------------------------- Floating reaction */

/* An icon that floats up from a tile and fades (the app animates its transform) */
class HuddleReact extends UI.Component {
    get interactive() { return false; }
    constructor(attributes) {
        super(attributes);
        this.style.position = "relative";
        this.style.width = 44;
        this.style.height = 44;
        this.style.flexShrink = 0;
        this.shape = "ion-heart";
        this.tint = "#f43f5e";
        this.pointerEvents = false;
    }
    paint(ctx, w, h) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 20, 0, Math.PI * 2);
        ctx.fill();
        UI.drawIcon(ctx, this.shape, w / 2, h / 2, 22, this.tint);
    }
}

UI.define("huddle-tile", HuddleTile);
UI.define("huddle-react", HuddleReact);
