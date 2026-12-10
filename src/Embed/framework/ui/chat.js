/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-chat id="chat" me="me" placeholder="Write a message..." style="height: 420px"></ui-chat>

    chat.messages = [{ id, author: "Ada", text: "Hello", time: Date.now() }, ...];
    chat.addMessage({ author: "me", text: "Hi!" });

    me          : the author of the messages on the right (default "me")
    messages    : [{ id, author, text, time (ms), avatar (an image) }]
    placeholder : the text of the composer ("" hides the composer)
    sending     : true disables the composer (while waiting)
    Bubbles on the left (others) and the right (me), an avatar and the name of the
    author once per group (the same author, less than 5 minutes between messages), a
    separator at each new day, the time under the last message of a group.
    The list is a <ui-scroll-area stick-to-bottom> : it follows the new messages while
    it is at the bottom, and stays where it is when the user scrolled up.
    Methods : addMessage(message), clearMessages(), scrollToBottom()
    Events  : send { text } (Enter in the composer, or the button)
*/
(function() {
    const GROUP_MS = 5 * 60 * 1000;
    const PALETTE = ["#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#8b5cf6", "#0ea5e9", "#ef4444", "#22c55e"];
    const FONT = () => ({ fontSize: 14, fontFamily: UI.theme.fontFamily });

    const colorOf = (name) => {
        let h = 0;
        for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
        return PALETTE[h % PALETTE.length];
    };
    const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
    const pad2 = (n) => (n < 10 ? "0" : "") + n;
    const clock = (ms) => { const d = new Date(ms); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); };

    function dayLabel(ms) {
        const d = new Date(ms), now = new Date();
        const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
        if (days == 0) return "Today";
        if (days == 1) return "Yesterday";
        return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    }

    class ChatDay extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.height = 36;
            this.style.flexShrink = 0;
            this.label = "";
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            const lw = ctx.measureText(this.label).width + 24;
            ctx.fillStyle = t.muted;
            ctx.fillRect((w - lw) / 2, 8, lw, 22, 11);
            ctx.fillStyle = t.mutedForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, (w - lw) / 2 + 12, 19.5);
        }
    }

    class ChatMessage extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 36;
            this.msg = null;
            this.mine = false;
            this.first = true;
            this.last = true;
            this._lw = -1;
        }

        setup(msg, mine, first, last) {
            this.msg = msg;
            this.mine = mine;
            this.first = first;
            this.last = last;
            this._lw = -1;
            this.requestPaint();
        }

        layout(w) {
            const maxBubble = Math.min(Math.round(w * 0.72), 460);
            const lines = UI.wrapText(this.msg.text, maxBubble - 28, FONT());
            const tw = Math.max(...lines.map((l) => UI.measureText(l, FONT())));
            const showName = this.first && !this.mine;
            const bw = Math.max(44, Math.ceil(tw) + 28), bh = lines.length * 20 + 16;
            const top = showName ? 20 : 0;
            return { lines, bw, bh, top, showName, height: top + bh + (this.last ? 20 : 3) };
        }

        paint(ctx, w, h) {
            const t = UI.theme, m = this.msg;
            if (!m) return;
            if (this._lw !== w) {
                this._L = this.layout(w);
                this._lw = w;
            }
            const L = this._L;
            if (Math.abs(L.height - h) > 0.5 && this._need !== L.height) {
                this._need = L.height;
                setTimeout(() => { this.style.height = L.height; }, 0);
            }
            const av = 32, gutter = av + 10;
            const x = this.mine ? w - 12 - L.bw : 12 + gutter;
            ctx.textBaseline = "middle";

            if (L.showName) {
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(m.author, x + 4, 10);
            }
            /* The corners at the side of the avatar are squarer inside a group */
            ctx.fillStyle = this.mine ? t.primary : t.secondary;
            ctx.fillRect(x, L.top, L.bw, L.bh, 16);
            if (!this.first) {
                const sx = this.mine ? x + L.bw - 16 : x;
                ctx.fillRect(sx, L.top, 16, 16, 4);
            }
            if (!this.last) {
                const sx = this.mine ? x + L.bw - 16 : x;
                ctx.fillRect(sx, L.top + L.bh - 16, 16, 16, 4);
            } else if (!this.mine) {
                ctx.fillRect(x, L.top + L.bh - 12, 12, 12, 3);
            } else {
                ctx.fillRect(x + L.bw - 12, L.top + L.bh - 12, 12, 12, 3);
            }
            UI.setFont(ctx, FONT());
            ctx.fillStyle = this.mine ? t.primaryForeground : t.secondaryForeground;
            L.lines.forEach((line, i) => ctx.fillText(line, x + 14, L.top + 8 + i * 20 + 10.5));

            if (this.last) {
                UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                const s = clock(m.time || Date.now());
                ctx.fillText(s, this.mine ? x + L.bw - ctx.measureText(s).width - 4 : x + 4, L.top + L.bh + 10);
            }

            if (!this.mine && this.last) {
                const cy = L.top + L.bh - av / 2;
                ctx.fillStyle = colorOf(m.author);
                ctx.beginPath();
                ctx.arc(12 + av / 2, cy, av / 2, 0, Math.PI * 2);
                ctx.fill();
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = "#ffffff";
                const s = initials(m.author);
                ctx.fillText(s, 12 + av / 2 - ctx.measureText(s).width / 2, cy + 0.5);
            }
        }
    }

    class Chat extends UI.Component {
        static get props() {
            return {
                me:          { type: String, default: "me" },
                messages:    { type: Array, default: [] },
                placeholder: { type: String, default: "Write a message..." },
                sending:     { type: Boolean }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this._rows = [];
            this._list = [];
            this.scroll = new UI.ScrollArea({ "stick-to-bottom": "true" });
            this.scroll.stickToBottom = true;
            this.scroll.style.flexGrow = 1;
            this.scroll.style.flexShrink = 1;
            this.scroll.viewport.style.flexDirection = "column";
            this.scroll.viewport.style.paddingTop = 8;
            this.add(this.scroll);

            this.composer = new UI.Stack({ direction: "row", gap: 8 });
            this.composer.style.paddingLeft = this.composer.style.paddingRight = 12;
            this.composer.style.paddingTop = this.composer.style.paddingBottom = 12;
            this.composer.style.flexShrink = 0;
            this.composer.style.alignItems = "center";
            this.input = new UI.Input({ placeholder: "Write a message..." });
            this.input.style.flexGrow = 1;
            this.input.on("submit", () => this.send());
            this.button = new UI.Button({ icon: "ion-paper-airplane" });
            this.button.size = "icon";
            this.button.on("press", () => this.send());
            this.composer.add(this.input);
            this.composer.add(this.button);
            this.add(this.composer);
            this.syncProps();
        }

        onload() {
            super.onload();
            this.syncProps();
            this.rebuild();
        }

        syncProps() {
            this.input.placeholder = this.placeholder;
            this.composer.style.display = this.placeholder === "" && !this.composer._force ? "none" : "flex";
            this.input.disabled = this.sending;
            this.button.disabled = this.sending;
        }

        propChanged(name) {
            if (!this.input) return;
            if (name == "messages") { this._own = true; this.rebuild(); }
            else if (name == "me") this.rebuild();
            else this.syncProps();
        }

        send() {
            const text = String(this.input.value || "").trim();
            if (!text || this.sending) return;
            this.input.value = "";
            this.emit("send", { text });
        }

        clearMessages() {
            this.messages = [];
        }

        rebuild() {
            for (const row of this._rows) row.removeFromParent();
            this._rows = [];
            this._list = [];
            for (const m of this.messages || []) this.append(m, true);
            this.scroll.scrollToBottom({ smooth: false });
        }

        addMessage(message) {
            /* The default array is shared by every chat : take a copy first */
            if (!this._own) {
                this._setProp("messages", (this.messages || []).slice());
            }
            const m = Object.assign({ time: Date.now() }, message);
            this.messages.push(m);
            this.append(m, false);
        }

        append(m, bulk) {
            const prev = this._list[this._list.length - 1];
            const sameDay = prev && new Date(prev.time).toDateString() == new Date(m.time).toDateString();
            if (!prev || !sameDay) {
                const day = new ChatDay({});
                day.label = dayLabel(m.time);
                this.scroll.viewport.add(day);
                this._rows.push(day);
            }
            const grouped = prev && sameDay && prev.author === m.author && m.time - prev.time < GROUP_MS;
            const el = new ChatMessage({});
            el.setup(m, m.author === this.me, !grouped, true);
            if (grouped) {
                const before = this._rows[this._rows.length - 1];
                before.setup(before.msg, before.mine, before.first, false);
            }
            this.scroll.viewport.add(el);
            this._rows.push(el);
            this._list.push(m);
        }

        scrollToBottom(options) {
            this.scroll.scrollToBottom(options);
        }

        paint() {}
    }

    UI.define("chat-day", ChatDay);
    UI.define("chat-message", ChatMessage);
    UI.define("chat", Chat);
})();
