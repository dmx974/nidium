/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The components of Forge : file tree, tabs, terminal, status bar, search box */
{
    const MONO = () => ({ fontSize: 13, fontFamily: UI.theme.fontFamilyMono });
    const EXT = {
        js:   { color: "#facc15", label: "JS", language: "js", name: "JavaScript" },
        css:  { color: "#60a5fa", label: "#", language: "css", name: "CSS" },
        json: { color: "#fb923c", label: "{}", language: "json", name: "JSON" },
        md:   { color: "#a78bfa", label: "M", language: "md", name: "Markdown" },
        html: { color: "#f87171", label: "<>", language: "html", name: "HTML" }
    };
    const extOf = (path) => EXT[(path.match(/\.(\w+)$/) || [])[1]] || { color: "#a1a1aa", label: "·", language: "text", name: "Plain Text" };
    window.ForgeExt = extOf;

    /* A small badge of the kind of the file */
    function fileIcon(ctx, x, y, path) {
        const e = extOf(path);
        ctx.fillStyle = e.color;
        UI.setFont(ctx, { fontSize: 10, fontFamily: UI.theme.fontFamilyStrong });
        const w = ctx.measureText(e.label).width;
        ctx.fillText(e.label, x + 8 - w / 2, y);
    }

    /* {{{ File tree */

    const ROW = 26;

    class ForgeTree extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.flexGrow = 1;
            this.style.overflow = false;
            this.paths = [];
            this.closed = new Set();
            this.active = "";
            this._hover = -1;
            this.on("mousemove", (e) => {
                const i = Math.floor((e.layerY - 4) / ROW);
                if (i !== this._hover) {
                    this._hover = i;
                    this.requestPaint();
                }
            });
        }

        setFiles(paths) {
            this.paths = paths.slice();
            this.requestPaint();
        }

        setActive(path) {
            this.active = path;
            /* Its folders open */
            const parts = path.split("/");
            for (let i = 1; i < parts.length; i++) this.closed.delete(parts.slice(0, i).join("/"));
            this.requestPaint();
        }

        /* The visible rows : folders first, then files, sorted */
        rows() {
            const root = { dirs: new Map(), files: [] };
            for (const p of this.paths) {
                const parts = p.split("/");
                let node = root;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { dirs: new Map(), files: [] });
                    node = node.dirs.get(parts[i]);
                }
                node.files.push(p);
            }
            const out = [];
            const walk = (node, prefix, depth) => {
                for (const name of [...node.dirs.keys()].sort()) {
                    const path = prefix + name;
                    const open = !this.closed.has(path);
                    out.push({ name, path, depth, folder: true, open });
                    if (open) walk(node.dirs.get(name), path + "/", depth + 1);
                }
                for (const p of node.files.sort()) {
                    out.push({ name: p.split("/").pop(), path: p, depth, folder: false });
                }
            };
            walk(root, "", 0);
            return out;
        }

        onPress(e) {
            const row = this.rows()[Math.floor((e.layerY - 4) / ROW)];
            if (!row) return;
            if (row.folder) {
                row.open ? this.closed.add(row.path) : this.closed.delete(row.path);
                this.requestPaint();
            } else {
                this.emit("open", { path: row.path });
            }
        }

        cursorStyle() { return "default"; }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            this.rows().forEach((r, i) => {
                const y = 4 + i * ROW;
                const cy = y + ROW / 2 + 0.5;
                if (r.path == this.active) {
                    ctx.fillStyle = "rgba(249,115,22,0.14)";
                    ctx.fillRect(6, y, w - 12, ROW, 5);
                    ctx.fillStyle = "#f97316";
                    ctx.fillRect(6, y + 5, 2, ROW - 10, 1);
                } else if (i == this._hover && this.hovered) {
                    ctx.fillStyle = "rgba(255,255,255,0.05)";
                    ctx.fillRect(6, y, w - 12, ROW, 5);
                }
                const x = 14 + r.depth * 14;
                if (r.folder) {
                    ctx.strokeStyle = t.mutedForeground;
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    if (r.open) {
                        ctx.moveTo(x + 2, cy - 2); ctx.lineTo(x + 6, cy + 2); ctx.lineTo(x + 10, cy - 2);
                    } else {
                        ctx.moveTo(x + 4, cy - 4); ctx.lineTo(x + 8, cy); ctx.lineTo(x + 4, cy + 4);
                    }
                    ctx.stroke();
                } else {
                    fileIcon(ctx, x - 2, cy, r.path);
                }
                UI.setFont(ctx, { fontSize: 13, fontFamily: r.folder ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = r.path == this.active ? t.foreground : r.folder ? "#d4d4d8" : "#a1a1aa";
                ctx.fillText(r.name, x + 20, cy);
            });
        }
    }
    UI.define("forge-tree", ForgeTree);

    /* }}} */
    /* {{{ Tabs of the open files */

    class ForgeTabs extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.height = 38;
            this.style.flexShrink = 0;
            this.style.overflow = false;
            this.tabs = [];   /* [{ path, dirty }] */
            this.active = "";
            this._hover = null;
            this.on("mousemove", (e) => {
                const hit = this.hit(e.layerX);
                const key = hit ? hit.tab.path + (hit.close ? ":x" : "") : null;
                if (key !== this._hover) {
                    this._hover = key;
                    this.requestPaint();
                }
            });
        }

        set(tabs, active) {
            this.tabs = tabs;
            this.active = active;
            this.requestPaint();
        }

        layout() {
            let x = 0;
            return this.tabs.map((tab) => {
                const name = tab.path.split("/").pop();
                const w = Math.ceil(UI.measureText(name, { fontSize: 13 })) + 64;
                const r = { tab, name, x, w };
                x += w;
                return r;
            });
        }

        hit(x) {
            const r = this.layout().find((r) => x >= r.x && x < r.x + r.w);
            return r ? { tab: r.tab, close: x > r.x + r.w - 28 } : null;
        }

        cursorStyle() { return "default"; }

        onPress(e) {
            const hit = this.hit(e.layerX);
            if (!hit) return;
            this.emit(hit.close ? "close" : "select", { path: hit.tab.path });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = "#0a0a0c";
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, h - 1, w, 1);
            ctx.textBaseline = "middle";
            const cy = h / 2 + 0.5;
            for (const r of this.layout()) {
                const active = r.tab.path == this.active;
                const hover = this.hovered && this._hover && this._hover.startsWith(r.tab.path);
                if (active) {
                    ctx.fillStyle = "#0d0d10";
                    ctx.fillRect(r.x, 0, r.w, h);
                    ctx.fillStyle = "#f97316";
                    ctx.fillRect(r.x, 0, r.w, 2);
                }
                ctx.fillStyle = t.border;
                ctx.fillRect(r.x + r.w - 1, 0, 1, h - (active ? 0 : 1));
                fileIcon(ctx, r.x + 10, cy, r.tab.path);
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                ctx.fillStyle = active ? t.foreground : t.mutedForeground;
                ctx.fillText(r.name, r.x + 32, cy);
                /* The close button, or the dot of a modified file */
                const cx = r.x + r.w - 16;
                const overClose = this.hovered && this._hover == r.tab.path + ":x";
                if (overClose) {
                    ctx.fillStyle = "rgba(255,255,255,0.1)";
                    ctx.fillRect(cx - 9, cy - 9, 18, 18, 4);
                }
                if (r.tab.dirty && !overClose) {
                    ctx.fillStyle = t.foreground;
                    ctx.beginPath();
                    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
                    ctx.fill();
                } else if (active || hover) {
                    ctx.strokeStyle = active ? t.foreground : t.mutedForeground;
                    ctx.lineWidth = 1.4;
                    ctx.beginPath();
                    ctx.moveTo(cx - 4, cy - 4); ctx.lineTo(cx + 4, cy + 4);
                    ctx.moveTo(cx + 4, cy - 4); ctx.lineTo(cx - 4, cy + 4);
                    ctx.stroke();
                }
            }
        }
    }
    UI.define("forge-tabs", ForgeTabs);

    /* }}} */
    /* {{{ Terminal : a prompt, a history, commands given to |onCommand| */

    const TLH = 19;

    class ForgeTerminal extends UI.Component {
        get focusable() { return true; }
        get acceptsText() { return true; }
        cursorStyle() { return "text"; }

        constructor(attributes) {
            super(attributes);
            this.style.flexGrow = 1;
            this.style.overflow = false;
            this.lines = [];
            this.input = "";
            this.history = [];
            this.hIndex = -1;
            this.prompt = "orbit $ ";
            this.onCommand = null;
            this._back = 0;
            this._blink = 0;
            this.scrollableY = true;
            this.on("scroll", (e) => {
                this.scrollTop = 0;
                const max = Math.max(0, this.lines.length + 1 - this.visibleLines());
                this._back = Math.max(0, Math.min(max, this._back - Math.round((e.relY || 0) / TLH)));
                this.requestPaint();
            });
        }

        visibleLines() {
            const d = this.getDimensions();
            return Math.max(1, Math.floor(((d.height || 200) - 16) / TLH));
        }

        /* Prints |text| (several lines), |color| : a color or a type (error, ok, muted, accent) */
        print(text = "", color) {
            const c = { error: "#f87171", ok: "#86efac", muted: "#71717a", accent: "#fb923c", info: "#7dd3fc" }[color] || color;
            for (const line of String(text).split("\n")) this.lines.push({ text: line, color: c });
            if (this.lines.length > 2000) this.lines.splice(0, this.lines.length - 2000);
            this._back = 0;
            this.requestPaint();
        }

        clearLines() {
            this.lines = [];
            this.requestPaint();
        }

        /* Runs |cmd| as if it was typed */
        run(cmd) {
            this.input = cmd;
            this.onKeyDown({ keyCode: 13 });
        }

        onText(text) {
            this.input += text;
            this._blink = Date.now();
            this._back = 0;
            this.requestPaint();
        }

        onKeyDown(e) {
            const k = e.keyCode, ctrl = !!e.ctrlKey;
            this._blink = Date.now();
            if (k == 13) {
                const cmd = this.input.trim();
                this.print(this.prompt + this.input, "#e4e4e7");
                this.input = "";
                this.hIndex = -1;
                if (cmd) {
                    this.history.push(cmd);
                    this.exec(cmd);
                }
            } else if (k == 8) {
                this.input = ctrl ? this.input.replace(/\S*\s*$/, "") : this.input.slice(0, -1);
            } else if (k == 38 || k == 40) {
                if (!this.history.length) return;
                if (this.hIndex < 0) this.hIndex = this.history.length;
                this.hIndex = Math.max(0, Math.min(this.history.length, this.hIndex + (k == 38 ? -1 : 1)));
                this.input = this.history[this.hIndex] || "";
            } else if (ctrl && k == 76) {
                this.clearLines();
            } else if (ctrl && k == 67) {
                this.print(this.prompt + this.input + "^C", "#e4e4e7");
                this.input = "";
            } else if (k == 27) {
                UI.escape(e);
            }
            this.requestPaint();
        }

        exec(cmd) {
            const [name, ...args] = cmd.split(/\s+/);
            switch (name) {
                case "clear": return this.clearLines();
                case "echo": return this.print(args.join(" "));
                case "history": return this.history.forEach((h, i) => this.print(String(i + 1).padStart(4) + "  " + h));
                case "date": return this.print(new Date().toString());
            }
            if (!this.onCommand || this.onCommand(name, args, this) === false) {
                this.print("forge: command not found: " + name + " (try help)", "error");
            }
        }

        onFocus() { this._blink = Date.now(); this.requestPaint(); }
        onBlur() { this.requestPaint(); }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = "#09090b";
            ctx.fillRect(0, 0, w, h);
            UI.setFont(ctx, MONO());
            ctx.textBaseline = "middle";
            const n = this.visibleLines();
            const all = this.lines.concat([{ text: this.prompt + this.input, color: t.foreground, prompt: true }]);
            const end = all.length - this._back;
            const start = Math.max(0, end - n);
            for (let i = start; i < end; i++) {
                const l = all[i];
                const y = 8 + (i - start) * TLH + TLH / 2 + 0.5;
                if (l.prompt) {
                    ctx.fillStyle = "#f97316";
                    ctx.fillText(this.prompt, 12, y);
                    const pw = ctx.measureText(this.prompt).width;
                    ctx.fillStyle = t.foreground;
                    ctx.fillText(this.input, 12 + pw, y);
                    /* The caret : a block, blinking while focused */
                    const cx = 12 + pw + ctx.measureText(this.input).width;
                    const on = this.focused && Math.floor((Date.now() - this._blink) / 530) % 2 == 0;
                    ctx.fillStyle = this.focused ? "#f97316" : "#52525b";
                    if (on || !this.focused) {
                        if (this.focused) ctx.fillRect(cx, y - 8, 8, 16);
                        else ctx.strokeRect(cx + 0.5, y - 7.5, 7, 15);
                    }
                    if (this.focused) {
                        clearTimeout(this._blinkTimer);
                        this._blinkTimer = setTimeout(() => this.requestPaint(), 530 - (Date.now() - this._blink) % 530 + 5);
                    }
                } else {
                    ctx.fillStyle = l.color || "#d4d4d8";
                    ctx.fillText(l.text, 12, y);
                }
            }
        }
    }
    UI.define("forge-terminal", ForgeTerminal);

    /* }}} */
    /* {{{ Status bar */

    class ForgeStatus extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.height = 26;
            this.style.flexShrink = 0;
            this._left = [];
            this._right = [];
        }

        set(left, right) {
            this._left = left;
            this._right = right;
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = "#0c0c0e";
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = t.border;
            ctx.fillRect(0, 0, w, 1);
            ctx.fillStyle = "#f97316";
            ctx.fillRect(0, 0, 34, h);
            ctx.fillStyle = "#0a0a0a";
            ctx.beginPath();
            ctx.moveTo(12, 9); ctx.lineTo(17, 13); ctx.lineTo(12, 17);
            ctx.moveTo(18, 17); ctx.lineTo(23, 17);
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = "#0a0a0a";
            ctx.stroke();
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
            ctx.textBaseline = "middle";
            const cy = h / 2 + 1;
            let x = 48;
            for (const item of this._left) {
                ctx.fillStyle = item.color || t.mutedForeground;
                ctx.fillText(item.text, x, cy);
                x += ctx.measureText(item.text).width + 20;
            }
            x = w - 14;
            for (const item of this._right.slice().reverse()) {
                const tw = ctx.measureText(item.text).width;
                x -= tw;
                ctx.fillStyle = item.color || t.mutedForeground;
                ctx.fillText(item.text, x, cy);
                x -= 22;
            }
        }
    }
    UI.define("forge-status", ForgeStatus);

    /* }}} */
    /* {{{ The search box of the title bar (opens the palette) */

    class ForgeSearch extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.width = 420;
            this.style.height = 28;
            this.style.flexShrink = 0;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const a = this.tween("h", this.hovered ? 1 : 0, 120);
            ctx.fillStyle = UI.mix("#141417", "#1c1c20", a);
            ctx.fillRect(0, 0, w, h, 7);
            ctx.strokeStyle = UI.mix("#27272a", "#3f3f46", a);
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 7);
            /* A magnifier */
            ctx.strokeStyle = t.mutedForeground;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(17, h / 2 - 1, 5, 0, Math.PI * 2);
            ctx.moveTo(21, h / 2 + 3); ctx.lineTo(25, h / 2 + 7);
            ctx.stroke();
            UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
            ctx.textBaseline = "middle";
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText("Search files by name", 34, h / 2 + 0.5);
            UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyMono });
            const k = "Ctrl+P", kw = ctx.measureText(k).width + 12;
            ctx.fillStyle = "#27272a";
            ctx.fillRect(w - kw - 6, 5, kw, h - 10, 4);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(k, w - kw, h / 2 + 0.5);
        }
    }
    UI.define("forge-search", ForgeSearch);

    /* }}} */
}
