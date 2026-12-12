/* SpiderMonkey's CDP debugger. Enable lazily on the first visit to Sources. */
(function() {
    const { C, icon, text, label, clamp, inRect, rect, hexA } = HUD;
    const short = url => String(url || "(anonymous)").split(/[\\/]/).pop();
    const describe = v => v ? (v.description || v.unserializableValue || String(v.value)) : "—";

    class Sources {
        constructor(p, invalidate, show) {
            this.p = p;
            this.invalidate = invalidate;
            this.show = show;
            this.reset();
        }

        reset() {
            this.lock = false;
            this.scripts = new Map();
            this.sorted = this.drag = this.hover = null;
            this.bars = [];
            this.breakpoints = new Map();
            this.active = this.paused = this.frame = null;
            this.enabling = null;
            this.compareOnResume = false;
            this.enabled = false;
            this.locals = [];
            this.lines = [];
            this.hits = [];
            this.top = this.first = this.offset = this.stackTop = this.localTop = 0;
            this.status = "";
            this.filter = "";
            this.waiting = false;
        }

        attach(cdp) {
            this.cdp = cdp;
            const on = (event, fn) => cdp.on("Debugger." + event, data => {
                if (this.cdp !== cdp) return;
                fn(data);
                this.invalidate();
            });
            on("scriptParsed", s => {
                if (!s.url || !s.length) return;
                if (s.nidiumComponent) s.url = s.nidiumComponent;
                this.scripts.set(s.scriptId, s);
                this.sorted = null;
            });
            on("paused", pause => {
                this.paused = pause;
                this.waiting = false;
                this.stackTop = 0;
                this.show();
                const [top, caller, handler] = pause.callFrames;
                const signal = top && top.functionName === "pauseOnSignalChange";
                // Skip the template scope proxy to show the actual expression.
                const writer = caller?.functionName === "set" && /Template\.js$/.test(caller.url) && handler || caller;
                if (top) this.selectFrame(signal && writer ? writer : top);
                if (signal && window.Inspector.trap) {
                    const { key, name } = window.Inspector.trap;
                    this.status = "Before write   ·   " + name + "." + key + "    /    Select the first frame for previous and next";
                }
            });
            on("resumed", () => {
                this.paused = this.frame = null;
                this.waiting = false;
                this.locals = [];
                this.status = "";
                if (this.compareOnResume) {
                    this.compareOnResume = false;
                    const preview = this.p.preview;
                    if (!preview.pin) preview.togglePin();
                    window.Inspector.setPaused(false);
                    window.Inspector.setView("elements");
                    window.Inspector.refreshTree();
                    preview.last = 0;
                    preview.changed = true;
                }
            });
        }

        error(e) {
            this.status = String(e.message || e);
            this.invalidate();
        }

        files() {
            if (this.sorted && this.query === this.filter) return this.sorted;
            this.query = this.filter;
            const rank = s => s.nidiumComponent ? 0 : /embed[:/\\]|[/\\]src[/\\]Embed[/\\]/i.test(s.url) ? 3 : /^file:/.test(s.url) ? 1 : 2;
            this.sorted = [...this.scripts.values()].filter(s => s.url.toLowerCase().includes(this.filter))
                .sort((a, b) => rank(a) - rank(b) || short(a.url).localeCompare(short(b.url)));
            return this.sorted;
        }

        async component(file) {
            await this.enable();
            const path = encodeURI(file).replace(/#/g, "%23");
            const s = [...this.scripts.values()].findLast(s => s.nidiumComponent === "nidium-sfc:///" + path);
            if (s) await this.open(s);
            else this.error("No setup script for " + file);
        }

        async enable() {
            if (this.enabled || !this.cdp.agentReady) return this.enabling;
            this.enabled = true;
            try {
                this.enabling = this.cdp.send("Debugger.enable");
                await this.enabling;
                const list = this.files();
                if (!this.active && list.length) this.open(list[0]);
                else if (!list.length) this.status = "No matching scripts";
            } catch (e) { this.enabled = false; this.error(e); }
            finally { this.enabling = null; }
        }

        async open(script, line = null) {
            if (!script) return;
            // Clicking a file keeps both scroll positions if it is already open.
            if (this.active === script && line === null) return;
            this.top = Math.max(0, (line || 0) - 5);
            this.offset = 0;
            this.status = "";
            const index = this.files().indexOf(script);
            const count = this.pageSize || 1;
            if (index >= 0 && index < this.first) this.first = index;
            else if (index >= this.first + count) this.first = index - count + 1;
            this.invalidate();
            if (this.active === script) return;
            this.active = script;
            this.lines = [];
            try {
                const r = await this.cdp.send("Debugger.getScriptSource", { scriptId: script.scriptId });
                if (this.active === script) {
                    this.lines = r.scriptSource.split(/\r?\n/);
                }
            } catch (e) { this.error(e); }
            this.invalidate();
        }

        async selectFrame(frame) {
            this.frame = frame;
            this.locals = [];
            this.localTop = 0;
            const loc = frame.location;
            this.open(this.scripts.get(loc.scriptId), loc.lineNumber);
            this.invalidate();
            const scopes = frame.scopeChain.filter(s => s.type !== "global" && s.object.objectId);
            try {
                const groups = await Promise.all(scopes.slice(0, 6).map(async s => {
                    const r = await this.cdp.send("Runtime.getProperties", { objectId: s.object.objectId, ownProperties: true });
                    return [{ header: s.type }, ...(r.result || []).map(p => ({ name: p.name, value: describe(p.value) }))];
                }));
                if (this.frame === frame) this.locals = groups.flat();
            } catch (e) { if (this.frame === frame) this.error(e); }
            this.invalidate();
        }

        async toggle(line) {
            const s = this.active;
            if (!s || this.lock) return;
            const key = s.scriptId + ":" + line;
            const old = this.breakpoints.get(key);
            this.lock = true;
            try {
                if (old) {
                    await this.cdp.send("Debugger.removeBreakpoint", { breakpointId: old.id });
                    this.breakpoints.delete(key);
                    this.status = "Breakpoint removed";
                } else {
                    const r = await this.cdp.send("Debugger.setBreakpoint", { location: { scriptId: s.scriptId, lineNumber: line } });
                    const actual = r.actualLocation.lineNumber;
                    const dest = s.scriptId + ":" + actual;
                    if (this.breakpoints.has(dest)) await this.cdp.send("Debugger.removeBreakpoint", { breakpointId: r.breakpointId });
                    else this.breakpoints.set(dest, { id: r.breakpointId, line: actual, script: s });
                    this.status = "Breakpoint at " + short(s.url) + "  ·  " + (actual + 1);
                }
            } catch (e) { this.error(e); }
            finally { this.lock = false; this.invalidate(); }
        }

        action(method) {
            if (!this.enabled || this.waiting || (!this.paused && method !== "pause")) return;
            if (method === "pause") this.waiting = true;
            this.cdp.send("Debugger." + method).catch(e => { this.waiting = this.compareOnResume = false; this.error(e); });
            this.invalidate();
        }

        key(e) {
            if (e.keyCode === 119) this.action(this.paused ? "resume" : "pause");
            else if (e.keyCode === 121) this.action("stepOver");
            else if (e.keyCode === 122) this.action(e.shiftKey ? "stepOut" : "stepInto");
            else return false;
            return true;
        }

        scrollbar(key, x, y, h, count, page) {
            const max = Math.max(0, count - page);
            this[key] = clamp(this[key], 0, max);
            if (!max || h < 30) return;
            const thumb = Math.max(24, h * page / count);
            const top = y + this[key] / max * (h - thumb);
            const hot = this.drag?.key === key || this.hover === key;
            const { ctx } = this.p;
            rect(ctx, x + 3, y, 6, h, C.line, 3);
            rect(ctx, x + (hot ? 2 : 3), top, hot ? 8 : 6, thumb, hot ? C.cyan : C.dim, 4);
            this.bars.push({ key, x, y, w: 12, h, thumb, top, max, page });
        }

        draw() {
            const { ctx, w, h } = this.p;
            HUD.frame(this.p);
            this.hits = [];
            this.bars = [];
            const files = this.files();
            const left = this.left = clamp(Math.floor(w * 0.21), 158, 292);
            const sidebar = w > 840 ? 262 : this.paused ? 186 : 0;
            const right = this.right = w - sidebar;
            const rowH = 21, y0 = 85;
            rect(ctx, left, 1, right - left, h - 2, C.surface);
            rect(ctx, left, 1, 1, h - 2, C.line);
            rect(ctx, right, 1, 1, h - 2, C.line);
            label(ctx, "Scripts", 14, 22, 14, C.hi, true);
            text(ctx, files.length, left - 12, 22, 11, C.dim, "right");
            this.pageSize = Math.max(1, Math.floor((h - y0 - 4) / 28));
            this.scrollbar("first", left - 14, y0, h - y0 - 6, files.length, this.pageSize);
            if (!files.length) label(ctx, "No matching scripts", 14, y0 + 13, 12, C.dim);
            for (let i = this.first, y = y0; i < Math.min(files.length, this.first + this.pageSize); i++, y += 28) {
                const s = files[i], sel = s === this.active;
                if (sel || this.hover === s) rect(ctx, 7, y, left - 24, 27, sel ? C.selected : C.hover, 5);
                HUD.iconLabel(ctx, "file-code", short(s.url), 15, y + 14, { size: 14, font: 12,
                    ink: sel ? C.cyan : C.dim, color: sel ? C.cyan : C.text, strong: sel, max: left - 38 });
                this.hits.push({ x: 0, y, w: left - 14, h: 28, script: s, fn: () => this.open(s) });
            }
            const paused = this.paused;
            const actions = [
                [paused ? "play" : "pause", paused ? "Resume" : "Pause", paused ? "resume" : "pause", "F8"],
                ["step-forward", "Over", "stepOver", "F10"], ["arrow-down-to-line", "Into", "stepInto", "F11"],
                ["arrow-up-from-line", "Out", "stepOut", "⇧F11"]
            ];
            let x = left + 10;
            for (const [glyph, title, method, key] of actions) {
                const width = right - left > 445 ? (title === "Resume" ? 114 : 98) : 34;
                const enabled = paused || method === "pause";
                rect(ctx, x, 9, width, 29, method === "resume" ? C.selected : C.card, 6);
                HUD.iconLabel(ctx, glyph, width > 34 ? title + "  " + key : "", x + width / 2, 24,
                    { size: 15, font: 12, ink: enabled ? C.cyan : C.dim, color: enabled ? C.hi : C.dim, align: "center", strong: true });
                this.hits.push({ x, y: 9, w: width, h: 29, fn: () => this.action(method) });
                x += width + 6;
            }
            if (paused && this.p.preview.live && x + 172 < right) {
                rect(ctx, x, 9, 164, 29, C.cyan, 6);
                HUD.iconLabel(ctx, "columns-2", "Resume & compare", x + 82, 24,
                    { size: 15, font: 12, color: C.activeFg, align: "center", strong: true });
                this.hits.push({ id: "resumeCompare", x, y: 9, w: 164, h: 29, fn: () => {
                    this.compareOnResume = true;
                    this.action("resume");
                } });
                x += 174;
            }
            if (x + 112 < right) label(ctx, paused ? "Paused" : this.waiting ? "Waiting for JS…" : "Running", right - 14, 24, 12, paused ? C.amber : C.green, true, "right", right - x - 16);
            const url = this.active ? this.active.url + (this.active.nidiumComponent ? "   ·   Generated setup" : "") : "Loading scripts…";
            label(ctx, url, left + 16, 61, 12, C.dim, false, "left", right - left - 28);
            rect(ctx, left, 78, right - left, 1, C.line);
            this.scrollbar("top", right - 14, y0, h - y0 - 34, this.lines.length, Math.max(1, Math.floor((h - y0 - 34) / rowH)));
            const loc = this.frame && this.frame.location;
            ctx.save();
            ctx.beginPath(); ctx.rect(left + 1, y0, right - left - 16, h - y0 - 34); ctx.clip();
            for (let i = this.top, y = y0; i < this.lines.length && y < h - 30; i++, y += rowH) {
                const line = i;
                const here = loc && loc.scriptId === this.active.scriptId && loc.lineNumber === i;
                if (here) rect(ctx, left + 1, y, right - left - 1, rowH, hexA(C.amber, 0.17));
                if (this.breakpoints.has(this.active.scriptId + ":" + i)) rect(ctx, left + 9, y + 5, 11, 11, C.red, 6);
                text(ctx, String(i + 1), left + 57, y + 11, 12, here ? C.amber : C.dim, "right");
                this.hits.push({ x: left, y, w: 62, h: rowH, fn: () => this.toggle(line) });
                const code = this.lines[i].replace(/\t/g, "    ").slice(this.offset, this.offset + 250);
                let px = left + 72;
                for (const token of code.split(/(\/\/.*|".*?"|'.*?'|\b(?:async|await|function|const|let|var|if|for|else|of|new|class|return|this|true|false|null|undefined|import|from|\d+)\b)/g)) {
                    if (!token || px >= right) continue;
                    const col = token.startsWith("//") ? C.dim : /^["']/.test(token) ? C.green :
                        /^\d+$/.test(token) ? C.amber : /^(async|await|function|const|let|var|if|for|else|of|new|class|return|this|true|false|null|undefined|import|from)$/.test(token) ? C.violet : C.text;
                    text(ctx, token, px, y + 11, 13, col);
                    px += ctx.measureText(token).width;
                }
            }
            ctx.restore();
            label(ctx, this.status || "Click a line number to toggle a breakpoint   ·   Shift + scroll to pan", left + 14, h - 17, 12, C.dim, false, "left", right - left - 24);
            if (!sidebar) return;
            const section = (title, y) => label(ctx, title, right + 14, y, 13, C.hi, true);
            section(paused ? "Call stack" : "Breakpoints", 23);
            const list = paused ? paused.callFrames : [...this.breakpoints.values()];
            const bottom = this.bottom = paused ? Math.floor(h * 0.37) : h;
            this.stackTop = clamp(this.stackTop, 0, Math.max(0, list.length - Math.floor((bottom - 44) / 40)));
            if (!list.length) label(ctx, "No breakpoints yet", right + 14, 60, 12, C.dim);
            for (let i = this.stackTop, y = 40; i < list.length && y <= bottom - 38; i++, y += 40) {
                const f = list[i];
                const script = paused ? this.scripts.get(f.location.scriptId) : f.script;
                const line = paused ? f.location.lineNumber : f.line;
                if (f === this.frame) rect(ctx, right + 6, y, sidebar - 12, 38, C.selected, 5);
                label(ctx, paused ? f.functionName || "(anonymous)" : short(script.url), right + 14, y + 10, 12, C.text, true, "left", sidebar - 30);
                label(ctx, (paused ? short(script && script.url) + "  ·  " : "Line ") + (line + 1), right + 14, y + 26, 11, C.dim, false, "left", sidebar - 30);
                this.hits.push({ x: right, y, w: sidebar, h: 40, fn: () => paused ? this.selectFrame(f) : this.open(script, line) });
            }
            if (!paused) return;
            section("Scope", bottom + 20);
            this.localTop = clamp(this.localTop, 0, Math.max(0, this.locals.length - Math.floor((h - bottom - 49) / 22)));
            for (let i = this.localTop, y = bottom + 47; i < this.locals.length && y < h - 12; i++, y += 22) {
                const it = this.locals[i];
                label(ctx, it.header || it.name + "  =  " + it.value, right + 14, y, 12,
                      it.header ? C.cyan : C.text, !!it.header, "left", sidebar - 28);
            }
        }

        mouse(type, x, y, e) {
            const bar = this.bars.find(r => inRect(r, x, y));
            if (type === "up") this.drag = null;
            else if (type === "leave") this.hover = null;
            else if (type === "move" && this.drag) {
                const d = this.drag;
                this[d.key] = clamp(Math.round(d.start + (y - d.anchor) * d.max / (d.h - d.thumb)), 0, d.max);
            } else if (type === "move") {
                this.hover = bar?.key || this.hits.find(r => r.script && inRect(r, x, y))?.script;
            } else if (type === "down" && bar) {
                if (y >= bar.top && y <= bar.top + bar.thumb)
                    this.drag = { ...bar, anchor: y, start: this[bar.key] };
                else this[bar.key] = clamp(this[bar.key] + (y < bar.top ? -bar.page : bar.page), 0, bar.max);
            } else if (type === "wheel") {
                const by = Math.sign(e.deltaY) * 3;
                if (x < this.left) this.first += by;
                else if (x >= this.right) {
                    if (y < this.bottom) this.stackTop += by;
                    else this.localTop += by;
                } else if (e.shiftKey) this.offset = Math.max(0, this.offset + by * 3);
                else this.top += by;
            } else if (type === "down") {
                const hit = this.hits.find(r => inRect(r, x, y));
                if (hit) hit.fn();
            } else return;
            this.invalidate();
        }
    }

    window.Sources = Sources;
})();
