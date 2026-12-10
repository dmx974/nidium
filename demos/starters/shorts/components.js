/*
    Loop : the components of the overlay, painted by hand (UI.Component).

    <loop-tabs>      "Following | For you", the underline glides
    <loop-author>    avatar, name, Follow pill            event : follow
    <loop-caption>   wrapped text, 2 lines and "more"     (expands on a click)
    <loop-ticker>    the music, scrolling, and a spinning disc
    <loop-rail>      an icon with its count (like, comments, share), pops when active
    <loop-progress>  the time of the clip; drag to seek  events : seek { value }
    <loop-fx>        the hearts of the double click and the pause sign (no mouse)
    <loop-comments>  the list of the comments sheet (wheel to scroll, click a heart)
*/
{
    const T = (a) => `rgba(255, 255, 255, ${a})`;
    const FONT = "Segoe UI", STRONG = "Segoe UI Semibold";

    const shadow = (ctx, on) => {
        ctx.shadowColor = on ? "rgba(0, 0, 0, 0.55)" : "rgba(0, 0, 0, 0)";
        ctx.shadowBlur = on ? 6 : 0;
        ctx.shadowOffsetY = on ? 1 : 0;
    };

    /* A heart of |size| pixels centered on x, y */
    function heartPath(ctx, x, y, size) {
        const s = size / 2;
        ctx.beginPath();
        ctx.moveTo(x, y + s * 0.85);
        ctx.bezierCurveTo(x - s * 1.25, y + s * 0.05, x - s * 0.95, y - s * 0.95, x, y - s * 0.4);
        ctx.bezierCurveTo(x + s * 0.95, y - s * 0.95, x + s * 1.25, y + s * 0.05, x, y + s * 0.85);
        ctx.closePath();
    }
    globalThis.loopHeartPath = heartPath;

    function avatarColor(name) {
        let h = 0;
        for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
        return `hsl(${h % 360}, 65, 55)`;
    }

    function drawAvatar(ctx, name, cx, cy, r) {
        ctx.fillStyle = avatarColor(name);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        const initials = name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
        UI.setFont(ctx, { fontSize: Math.round(r * 0.8), fontFamily: STRONG });
        ctx.fillStyle = "#fff";
        ctx.textBaseline = "middle";
        ctx.fillText(initials, cx - ctx.measureText(initials).width / 2, cy + 0.5);
    }
    globalThis.loopDrawAvatar = drawAvatar;

    /* {{{ Tabs */

    class LoopTabs extends UI.Component {
        static get props() { return { tab: { type: String, default: "foryou" } }; }

        measure() { this.style.height = 48; }

        tabs(ctx) {
            UI.setFont(ctx, { fontSize: 16, fontFamily: STRONG });
            const a = ctx.measureText("Following").width, b = ctx.measureText("For you").width;
            const w = this.getDimensions().width, gap = 28;
            const x0 = (w - (a + gap + b)) / 2;
            return [{ id: "following", label: "Following", x: x0, w: a },
                    { id: "foryou", label: "For you", x: x0 + a + gap, w: b }];
        }

        onPress(e) {
            const x = e.x - UI.bounds(this).left;
            const tabs = this.tabs(UI._measureCtx || (UI._measureCtx = new Canvas(1, 1).getContext("2d")));
            for (const t of tabs) {
                if (x >= t.x - 12 && x <= t.x + t.w + 12) {
                    this.tab = t.id;
                    this.emit("tab", { value: t.id });
                }
            }
        }

        paint(ctx, w, h) {
            const tabs = this.tabs(ctx);
            const cur = tabs.find(t => t.id == this.tab) || tabs[1];
            shadow(ctx, true);
            for (const t of tabs) {
                const on = this.tween("on-" + t.id, t === cur ? 1 : 0, 180);
                ctx.fillStyle = T(0.6 + 0.4 * on);
                ctx.fillText(t.label, t.x, 24);
            }
            const ux = this.tween("ux", cur.x + cur.w / 2, 260, UI.ease.spring);
            ctx.fillStyle = "#fff";
            ctx.fillRect(ux - 14, 36, 28, 3, 1.5);
            UI.drawIcon(ctx, "ion-ios-search", w - 28, 24, 22, "#fff");
        }
    }
    UI.define("loop-tabs", LoopTabs);

    /* }}} */
    /* {{{ Author */

    class LoopAuthor extends UI.Component {
        static get props() {
            return { name: { type: String }, handle: { type: String }, following: { type: Boolean } };
        }

        measure() { this.style.height = 44; }

        pill(ctx) {
            UI.setFont(ctx, { fontSize: 15, fontFamily: STRONG });
            const x = 54 + ctx.measureText("@" + this.handle).width + 12;
            return { x, w: this.following ? 92 : 72 };
        }

        onPress(e) {
            const x = e.x - UI.bounds(this).left;
            const p = this.pill(UI._measureCtx || (UI._measureCtx = new Canvas(1, 1).getContext("2d")));
            if (x >= p.x && x <= p.x + p.w) {
                this.emit("follow", {});
            }
        }

        paint(ctx, w, h) {
            shadow(ctx, true);
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 2;
            drawAvatar(ctx, this.name || "?", 22, 22, 19);
            ctx.beginPath();
            ctx.arc(22, 22, 20, 0, Math.PI * 2);
            ctx.stroke();
            UI.setFont(ctx, { fontSize: 15, fontFamily: STRONG });
            ctx.fillStyle = "#fff";
            ctx.textBaseline = "middle";
            ctx.fillText("@" + this.handle, 54, 22);
            shadow(ctx, false);

            /* Follow / Following : the pill changes color and width smoothly */
            const p = this.pill(ctx);
            const f = this.tween("following", this.following ? 1 : 0, 220);
            const pw = 72 + 20 * f;
            ctx.fillStyle = f < 0.5 ? `rgba(254, 44, 85, ${1 - f})` : T(0.18 * f);
            ctx.fillRect(p.x, 8, pw, 28, 8);
            if (f > 0) {
                ctx.strokeStyle = T(0.5 * f);
                ctx.lineWidth = 1;
                ctx.strokeRect(p.x + 0.5, 8.5, pw - 1, 27, 8);
            }
            UI.setFont(ctx, { fontSize: 13, fontFamily: STRONG });
            const label = this.following ? "Following" : "Follow";
            ctx.fillStyle = "#fff";
            ctx.fillText(label, p.x + (pw - ctx.measureText(label).width) / 2, 22);
        }
    }
    UI.define("loop-author", LoopAuthor);

    /* }}} */
    /* {{{ Caption */

    const CAPTION_FONT = { fontSize: 14, fontFamily: FONT };
    const LINE = 20;

    class LoopCaption extends UI.Component {
        static get props() {
            return { caption: { type: String, layout: true }, expanded: { type: Boolean, layout: true } };
        }

        lines() {
            const w = this.getDimensions().width;
            return UI.wrapText(this.caption, (isNaN(w) ? 300 : w) - 4, CAPTION_FONT);
        }

        measure() {
            const n = this.lines().length;
            this.style.height = (this.expanded ? n : Math.min(2, n)) * LINE + 2;
        }

        onPress() {
            if (this.lines().length > 2 || this.expanded) {
                this.expanded = !this.expanded;
            }
        }

        paint(ctx, w, h) {
            /* Its height follows its width (known after the first layout) */
            if (w !== this._measuredWidth) {
                this._measuredWidth = w;
                setTimeout(() => this.measure(), 0);
            }
            let lines = this.lines();
            const more = !this.expanded && lines.length > 2;
            UI.setFont(ctx, CAPTION_FONT);
            ctx.textBaseline = "middle";
            shadow(ctx, true);
            if (more) {
                /* The second line ends with "... more" */
                const tail = "... more";
                const tw = UI.measureText(tail, { fontSize: 14, fontFamily: STRONG });
                let second = lines[1];
                while (second && UI.measureText(second, CAPTION_FONT) > w - tw - 10) {
                    second = second.slice(0, -1);
                }
                lines = [lines[0], second.trimEnd()];
                ctx.fillStyle = "#fff";
                ctx.fillText(lines[0], 0, LINE / 2);
                ctx.fillText(lines[1], 0, LINE * 1.5);
                const x = UI.measureText(lines[1], CAPTION_FONT) + 4;
                UI.setFont(ctx, { fontSize: 14, fontFamily: STRONG });
                ctx.fillText(tail, x, LINE * 1.5);
                return;
            }
            ctx.fillStyle = "#fff";
            lines.forEach((l, i) => {
                /* Hashtags in bold */
                let x = 0;
                for (const word of l.split(/(\s+)/)) {
                    const tag = word.startsWith("#");
                    const font = tag ? { fontSize: 14, fontFamily: STRONG } : CAPTION_FONT;
                    UI.setFont(ctx, font);
                    ctx.fillText(word, x, LINE * (i + 0.5));
                    x += ctx.measureText(word).width;
                }
            });
            if (this.expanded) {
                UI.setFont(ctx, { fontSize: 14, fontFamily: STRONG });
                ctx.fillStyle = T(0.7);
                const lw = UI.measureText(lines[lines.length - 1], CAPTION_FONT);
                ctx.fillText(" less", lw, LINE * (lines.length - 0.5));
            }
        }
    }
    UI.define("loop-caption", LoopCaption);

    /* }}} */
    /* {{{ Ticker */

    class LoopTicker extends UI.Component {
        static get props() { return { music: { type: String }, playing: { type: Boolean, default: true } }; }
        get interactive() { return false; }

        measure() { this.style.height = 22; }

        paint(ctx, w, h) {
            const now = Date.now();
            if (this.playing) {
                this._offset = (this._offset || 0) + (this._last ? now - this._last : 0) * 0.035;
            }
            this._last = now;
            shadow(ctx, true);
            UI.drawIcon(ctx, "ion-music-note", 8, h / 2, 15, "#fff");
            const text = this.music + "      ";
            UI.setFont(ctx, { fontSize: 13, fontFamily: FONT });
            const tw = ctx.measureText(text).width;
            const x0 = 24, box = Math.min(w - x0, 220);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0, 0, box, h);
            ctx.clip();
            ctx.fillStyle = "#fff";
            ctx.textBaseline = "middle";
            const off = this._offset % tw;
            ctx.fillText(text, x0 - off, h / 2);
            ctx.fillText(text, x0 - off + tw, h / 2);
            ctx.restore();
            if (this.playing) {
                this._uiRepaintSoon();
            }
        }
    }
    UI.define("loop-ticker", LoopTicker);

    /* The disc at the bottom of the rail, spinning while it plays */
    class LoopDisc extends UI.Component {
        static get props() { return { name: { type: String }, playing: { type: Boolean, default: true } }; }
        get interactive() { return false; }

        measure() { this.style.width = 48; this.style.height = 48; }

        paint(ctx, w, h) {
            const now = Date.now();
            if (this.playing) this._angle = (this._angle || 0) + (this._last ? now - this._last : 0) * 0.0015;
            this._last = now;
            ctx.translate(w / 2, h / 2);
            ctx.rotate(this._angle || 0);
            ctx.fillStyle = "#1a1a1d";
            ctx.beginPath();
            ctx.arc(0, 0, 22, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255,0.08)";
            for (const r of [17, 20]) {
                ctx.beginPath();
                ctx.arc(0, 0, r, 0, Math.PI * 2);
                ctx.stroke();
            }
            drawAvatar(ctx, this.name || "?", 0, 0, 12);
            if (this.playing) this._uiRepaintSoon();
        }
    }
    UI.define("loop-disc", LoopDisc);

    /* }}} */
    /* {{{ Rail button */

    class LoopRail extends UI.Component {
        static get props() {
            return { icon: { type: String }, count: { type: String }, active: { type: Boolean },
                     color: { type: String, default: "#ffffff" } };
        }

        measure() { this.style.width = 56; this.style.height = 64; }

        propChanged(name, value, old, initial) {
            if (name == "active" && value && !initial) {
                /* Pops : from small to a bit too big, then settles */
                this._uiTweens.pop = { value: 0.6, from: 0.6, target: 0.6, start: Date.now() };
            }
        }

        paint(ctx, w, h) {
            const pop = this.tween("pop", 1, 420, UI.ease.spring);
            const press = this.tween("press", this.pressed ? 0.9 : 1, 90);
            const s = pop * press;
            const color = this.active ? this.color : "#ffffff";
            ctx.save();
            ctx.translate(w / 2, 22);
            ctx.scale(s, s);
            shadow(ctx, true);
            if (this.icon == "heart") {
                heartPath(ctx, 0, 0, 32);
                ctx.fillStyle = color;
                ctx.fill();
            } else {
                UI.drawIcon(ctx, this.icon, 0, 0, 32, color);
            }
            ctx.restore();
            shadow(ctx, true);
            UI.setFont(ctx, { fontSize: 12, fontFamily: STRONG });
            ctx.fillStyle = "#fff";
            ctx.textBaseline = "middle";
            const c = this.count || "";
            ctx.fillText(c, (w - ctx.measureText(c).width) / 2, 52);
        }
    }
    UI.define("loop-rail", LoopRail);

    /* }}} */
    /* {{{ Progress */

    class LoopProgress extends UI.Component {
        static get props() { return { value: { type: Number } }; }

        measure() { this.style.height = 16; }

        onPointerDown(e) {
            this._seek(e.x);
        }

        onPointerMove(dx, dy, e) {
            this._seek(e.x);
        }

        _seek(x) {
            const b = UI.bounds(this);
            const v = Math.max(0, Math.min(1, (x - b.left) / b.width));
            this.value = v;
            this.emit("seek", { value: v });
        }

        paint(ctx, w, h) {
            const grow = this.tween("grow", this.hovered || this.pressed ? 1 : 0, 150);
            const bh = 2 + grow * 2;
            const y = h - bh - 1;
            ctx.fillStyle = T(0.25);
            ctx.fillRect(0, y, w, bh);
            ctx.fillStyle = T(0.9);
            ctx.fillRect(0, y, w * this.value, bh);
            if (grow > 0) {
                ctx.globalAlpha = grow;
                ctx.beginPath();
                ctx.arc(w * this.value, y + bh / 2, 6, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = 1;
            }
        }
    }
    UI.define("loop-progress", LoopProgress);

    /* }}} */
    /* {{{ Effects : hearts of the double click, the pause sign */

    class LoopFx extends UI.Component {
        static get props() { return { paused: { type: Boolean } }; }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.hearts = [];
        }

        burst(x, y) {
            const tilt = (Math.random() - 0.5) * 0.6;
            const parts = [];
            for (let i = 0; i < 10; i++) {
                const a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
                parts.push({ a, v: 70 + Math.random() * 60, size: 8 + Math.random() * 8 });
            }
            this.hearts.push({ x, y, tilt, start: Date.now(), parts });
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const now = Date.now();
            this.hearts = this.hearts.filter(h => now - h.start < 900);
            for (const hrt of this.hearts) {
                const t = (now - hrt.start) / 900;
                /* The heart : springs in, floats up and fades */
                const s = t < 0.25 ? UI.ease.spring(t / 0.25) : 1 + (t - 0.25) * 0.4;
                const alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.translate(hrt.x, hrt.y - t * 60);
                ctx.rotate(hrt.tilt);
                ctx.scale(s, s);
                ctx.shadowColor = "rgba(254, 44, 85, 0.6)";
                ctx.shadowBlur = 20;
                const grad = ctx.createLinearGradient(0, -50, 0, 50);
                grad.addColorStop(0, "#ff5e7e");
                grad.addColorStop(1, "#e8164a");
                heartPath(ctx, 0, 0, 100);
                ctx.fillStyle = grad;
                ctx.fill();
                ctx.restore();
                /* Small hearts flying out */
                ctx.save();
                ctx.globalAlpha = Math.max(0, 1 - t * 1.3);
                for (const p of hrt.parts) {
                    const d = p.v * UI.ease.out(Math.min(1, t * 1.6));
                    heartPath(ctx, hrt.x + Math.cos(p.a) * d, hrt.y + Math.sin(p.a) * d - t * 30, p.size * (1 - t * 0.5));
                    ctx.fillStyle = "#ff4f73";
                    ctx.fill();
                }
                ctx.restore();
            }
            if (this.hearts.length) {
                this._uiRepaintSoon();
            }

            /* Paused : a play sign in the middle */
            const p = this.tween("paused", this.paused ? 1 : 0, 200);
            if (p > 0) {
                ctx.save();
                ctx.globalAlpha = p * 0.85;
                ctx.translate(w / 2, h / 2);
                ctx.scale(0.8 + 0.2 * p, 0.8 + 0.2 * p);
                ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
                ctx.shadowColor = "rgba(0,0,0,0.5)";
                ctx.shadowBlur = 16;
                ctx.beginPath();
                ctx.moveTo(-18, -26);
                ctx.lineTo(28, 0);
                ctx.lineTo(-18, 26);
                ctx.closePath();
                ctx.fill();
                ctx.restore();
            }
        }
    }
    UI.define("loop-fx", LoopFx);

    /* }}} */
    /* {{{ Comments */

    const ROW = 64;

    class LoopComments extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.clip = null;
            this._scroll = 0;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                const max = Math.max(0, this.clip.comments.length * ROW - this.getDimensions().height);
                this._scroll = Math.max(0, Math.min(max, this._scroll + (e.relY || 0)));
                this.requestPaint();
            });
        }

        onPress(e) {
            const b = UI.bounds(this);
            const i = Math.floor((e.y - b.top + this._scroll) / ROW);
            const c = this.clip && this.clip.comments[i];
            if (c && e.x - b.left > b.width - 50) {
                c.liked = !c.liked;
                c.likes += c.liked ? 1 : -1;
                this.requestPaint();
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            if (!this.clip) return;
            const scroll = this.tween("scroll", this._scroll, 140);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();
            this.clip.comments.forEach((c, i) => {
                const y = i * ROW - scroll;
                if (y < -ROW || y > h) return;
                drawAvatar(ctx, c.name, 20, y + 22, 16);
                UI.setFont(ctx, { fontSize: 12, fontFamily: STRONG });
                ctx.fillStyle = t.mutedForeground;
                ctx.textBaseline = "middle";
                ctx.fillText(c.name, 46, y + 12);
                UI.setFont(ctx, { fontSize: 14, fontFamily: FONT });
                ctx.fillStyle = t.foreground;
                ctx.fillText(c.text, 46, y + 32);
                UI.setFont(ctx, { fontSize: 12, fontFamily: FONT });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(`${c.ago}   Reply`, 46, y + 52);
                heartPath(ctx, w - 24, y + 22, 16);
                if (c.liked) {
                    ctx.fillStyle = "#fe2c55";
                    ctx.fill();
                } else {
                    ctx.strokeStyle = t.mutedForeground;
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                }
                const n = loopCount(c.likes);
                UI.setFont(ctx, { fontSize: 11, fontFamily: FONT });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(n, w - 24 - ctx.measureText(n).width / 2, y + 42);
            });
            ctx.restore();
        }
    }
    UI.define("loop-comments", LoopComments);

    /* }}} */
}
