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
            const rank = s => s.nidiumComponent ? 0 : /embed[:/\\]|[/\\]src[/\\]Embed[/\\]/i.test(s.url) ? 3 : /^file:/.test(s.url) ? 1 : 2;
            return [...this.scripts.values()].filter(s => s.url.toLowerCase().includes(this.filter))
                .sort((a, b) => rank(a) - rank(b) || short(a.url).localeCompare(short(b.url)));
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

        async open(script, line = 0) {
            if (!script) return;
            this.top = Math.max(0, line - 5);
            this.offset = 0;
            this.status = "";
            if (this.active === script) { this.invalidate(); return; }
            this.active = script;
            this.lines = [];
            const index = this.files().indexOf(script);
            this.first = Math.max(0, index - 3);
            try {
                const r = await this.cdp.send("Debugger.getScriptSource", { scriptId: script.scriptId });
                if (this.active === script) {
                    this.lines = r.scriptSource.split(/\r?\n/);
                    this.top = Math.max(0, line - 5);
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

        draw() {
            const { ctx, w, h } = this.p;
            HUD.frame(this.p);
            this.hits = [];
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
            this.first = clamp(this.first, 0, Math.max(0, files.length - Math.floor((h - y0) / 28)));
            for (let i = this.first, y = y0; i < files.length && y < h - 18; i++, y += 28) {
                const s = files[i], sel = s === this.active;
                if (sel) rect(ctx, 7, y, left - 14, 27, C.selected, 5);
                icon(ctx, "file-code", 22, y + 14, 14, sel ? C.cyan : C.dim);
                label(ctx, short(s.url), 38, y + 14, 12, sel ? C.cyan : C.text, sel, "left", left - 52);
                this.hits.push({ x: 0, y, w: left, h: 28, fn: () => this.open(s) });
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
                icon(ctx, glyph, x + 17, 24, 15, enabled ? C.cyan : C.dim);
                if (width > 34) label(ctx, title + "  " + key, x + 31, 23, 12, enabled ? C.hi : C.dim, true);
                this.hits.push({ x, y: 9, w: width, h: 29, fn: () => this.action(method) });
                x += width + 6;
            }
            if (paused && this.p.preview.live && x + 172 < right) {
                rect(ctx, x, 9, 164, 29, C.cyan, 6);
                icon(ctx, "columns-2", x + 17, 24, 15, C.activeFg);
                label(ctx, "Resume & compare", x + 32, 23, 12, C.activeFg, true);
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
            this.top = clamp(this.top, 0, Math.max(0, this.lines.length - Math.floor((h - y0 - 34) / rowH)));
            const loc = this.frame && this.frame.location;
            ctx.save();
            ctx.beginPath(); ctx.rect(left + 1, y0, right - left - 2, h - y0 - 34); ctx.clip();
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
            if (type === "wheel") {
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
