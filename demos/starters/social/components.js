/* The components of Chirp: a nav item and a post, both painted by hand. */
{
    const ACCENT = "#1d9bf0", LIKE = "#f43f5e", REPOST = "#22c55e";

    const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
    const initials = (name) => {
        const p = name.trim().split(/\s+/);
        return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
    };

    class ChirpNavItem extends UI.Component {
        static get props() {
            return {
                icon:   { type: String },
                label:  { type: String, layout: true },
                badge:  { type: Number, default: 0 },
                active: { type: Boolean, default: false }
            };
        }
        constructor(attributes) {
            super(attributes);
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.height = 52;
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
            const pw = Math.min(w, 220);
            if (hover > 0) {
                ctx.fillStyle = UI.alpha(t.foreground, 0.08 * hover);
                ctx.fillRect(0, 4, pw, h - 8, (h - 8) / 2);
            }
            const font = { fontSize: 19, fontFamily: this.active ? t.fontFamilyStrong : t.fontFamily };
            ctx.textBaseline = "middle";
            UI.drawIcon(ctx, this.icon, 32, h / 2, 24, t.foreground);
            UI.setFont(ctx, font);
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.label, 62, h / 2 + 1);
            if (this.badge > 0) {
                const text = String(this.badge);
                const bw = Math.max(20, UI.measureText(text, { fontSize: 12, fontFamily: t.fontFamilyStrong }) + 12);
                ctx.fillStyle = ACCENT;
                ctx.fillRect(pw - bw - 16, h / 2 - 10, bw, 20, 10);
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = "#ffffff";
                ctx.fillText(text, pw - bw - 16 + (bw - UI.measureText(text, { fontSize: 12, fontFamily: t.fontFamilyStrong })) / 2, h / 2 + 1);
            }
        }
    }
    UI.define("chirp-nav-item", ChirpNavItem);

    const PAD = 16, BODY_X = 72, LINE = 22, IMG_H = 190, ACTIONS_H = 44;
    const ZONES = [["reply", 0], ["repost", 88], ["like", 176]];

    class ChirpPost extends UI.Component {
        static get props() {
            return { pid: { type: Number, default: 0, layout: true } };
        }
        constructor(attributes) {
            super(attributes);
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this._w = 560;
            this._lines = null;
            this._zone = -1;
            this._pop = {};
            this.style.height = 160;
            /* Painted again when its post changes in the store */
            this._stop = watchEffect(() => {
                const p = this.data();
                if (p) { p.likes; p.liked; p.reposts; p.reposted; p.replies; p.text; }
                this.requestPaint();
            });
            this.on("mousemove", (e) => {
                const z = this.zoneAt(e.layerX, e.layerY);
                if (z !== this._zone) { this._zone = z; this.requestPaint(); }
            });
        }
        data() {
            return store.posts.find((p) => p.id === this.pid);
        }
        stateChanged(name, value) {
            if (name == "hovered" && !value) this._zone = -1;
        }
        textWidth(w) { return Math.max(100, w - BODY_X - PAD); }
        lines(w) {
            const p = this.data();
            if (!p) return [];
            if (!this._lines || this._lineW !== w || this._lineText !== p.text) {
                this._lines = UI.wrapText(p.text, this.textWidth(w), { fontSize: 15 });
                this._lineW = w;
                this._lineText = p.text;
            }
            return this._lines;
        }
        heightFor(w) {
            const p = this.data();
            if (!p) return 100;
            return PAD + 22 + this.lines(w).length * LINE + (p.image >= 0 ? 12 + IMG_H : 0) + ACTIONS_H;
        }
        measure() {
            this.style.height = this.heightFor(this._w);
        }
        actionsTop(h) { return h - ACTIONS_H; }
        zoneAt(x, y) {
            const h = this.getDimensions().height;
            if (!(y >= this.actionsTop(h) && y < h)) return -1;
            for (let i = ZONES.length - 1; i >= 0; i--) {
                if (x >= BODY_X - 8 + ZONES[i][1]) return x < BODY_X - 8 + ZONES[i][1] + 88 ? i : -1;
            }
            return -1;
        }
        onPress(e) {
            if (e.layerX === undefined) return;
            const z = this.zoneAt(e.layerX, e.layerY), p = this.data();
            if (z < 0 || !p) return;
            const kind = ZONES[z][0];
            this._pop[kind] = Date.now();
            if (kind == "like") {
                p.liked = !p.liked;
                p.likes += p.liked ? 1 : -1;
            } else if (kind == "repost") {
                p.reposted = !p.reposted;
                p.reposts += p.reposted ? 1 : -1;
            } else {
                p.replies++;
            }
            this.requestPaint();
        }
        paint(ctx, w, h) {
            const t = UI.theme, p = this.data();
            if (!p) return;
            if (w !== this._w) {
                this._w = w;
                setTimeout(() => this.measure(), 0);
            }
            const hover = this.tween("hover", this.hovered ? 1 : 0, 140);
            if (hover > 0) {
                ctx.fillStyle = UI.alpha(t.foreground, 0.03 * hover);
                ctx.fillRect(0, 0, w, h);
            }
            ctx.fillStyle = t.border;
            ctx.fillRect(0, h - 1, w, 1);
            /* Avatar */
            const hue = hash(p.name) % 360;
            ctx.fillStyle = `hsl(${hue}, 55, ${t.name == "light" ? 52 : 38})`;
            ctx.beginPath();
            ctx.arc(PAD + 22, PAD + 22, 22, 0, Math.PI * 2);
            ctx.fill();
            const inf = { fontSize: 16, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, inf);
            ctx.fillStyle = "#ffffff";
            ctx.textBaseline = "middle";
            ctx.fillText(initials(p.name), PAD + 22 - UI.measureText(initials(p.name), inf) / 2, PAD + 23);
            /* Name, handle, time */
            const nf = { fontSize: 15, fontFamily: t.fontFamilyStrong };
            UI.setFont(ctx, nf);
            ctx.fillStyle = t.foreground;
            ctx.fillText(p.name, BODY_X, PAD + 10);
            const nw = UI.measureText(p.name, nf);
            UI.setFont(ctx, { fontSize: 14 });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(`@${p.handle} · ${p.time}`, BODY_X + nw + 6, PAD + 10);
            /* Text */
            UI.setFont(ctx, { fontSize: 15 });
            ctx.fillStyle = t.foreground;
            let y = PAD + 22;
            for (const line of this.lines(w)) {
                ctx.fillText(line, BODY_X, y + LINE / 2);
                y += LINE;
            }
            /* Image placeholder */
            if (p.image >= 0) {
                y += 12;
                const iw = this.textWidth(w);
                ctx.fillStyle = `hsl(${p.image}, 45, ${t.name == "light" ? 80 : 22})`;
                ctx.fillRect(BODY_X, y, iw, IMG_H, 16);
                ctx.fillStyle = `hsl(${(p.image + 40) % 360}, 55, ${t.name == "light" ? 70 : 32})`;
                ctx.beginPath();
                ctx.arc(BODY_X + iw * 0.72, y + IMG_H * 0.4, 56, 0, Math.PI * 2);
                ctx.fill();
                UI.drawIcon(ctx, "ion-image", BODY_X + iw / 2, y + IMG_H / 2, 40, UI.alpha(t.foreground, 0.35));
                ctx.lineWidth = 1;
                ctx.strokeStyle = t.border;
                ctx.strokeRect(BODY_X + 0.5, y + 0.5, iw - 1, IMG_H - 1, 16);
            }
            /* Actions */
            const ay = this.actionsTop(h) + ACTIONS_H / 2;
            const actions = [
                ["reply", "ion-ios-chatbubble-outline", p.replies, false, ACCENT],
                ["repost", "ion-ios-loop", p.reposts, p.reposted, REPOST],
                ["like", p.liked ? "ion-ios-heart" : "ion-ios-heart-outline", p.likes, p.liked, LIKE]
            ];
            for (let i = 0; i < actions.length; i++) {
                const [kind, icon, count, on, color] = actions[i];
                const x = BODY_X + ZONES[i][1];
                const hot = this._zone === i;
                const c = on || hot ? color : t.mutedForeground;
                if (hot) {
                    ctx.fillStyle = UI.alpha(color, 0.12);
                    ctx.fillRect(x - 8, ay - 16, 80, 32, 16);
                }
                /* A little pop when pressed */
                let s = 1;
                const started = this._pop[kind];
                if (started) {
                    const k = (Date.now() - started) / 320;
                    if (k < 1) {
                        s = 1 + 0.55 * Math.sin(k * Math.PI);
                        this._uiRepaintSoon();
                    }
                }
                UI.drawIcon(ctx, icon, x + 10, ay, 18 * s, c);
                UI.setFont(ctx, { fontSize: 13 });
                ctx.fillStyle = c;
                ctx.fillText(String(count), x + 26, ay + 1);
            }
        }
    }
    UI.define("chirp-post", ChirpPost);
}
