/*
 * The tracker: the window, its views and what the keys do.
 *
 *   --song=<file>      a module of the folder (or a path) instead of the first choice
 *   --keys=azerty      the layout of the note keys: qwerty, azerty or qwertz
 *   --no-play          doesn't start the song
 *   --stats            prints the frame times and the load of the audio thread every second
 *   --selftest         see selftest.js
 */
"use strict";

(function() {

const C = TK.C;
const MODS = File.statSync("assets/mods")?.isDir ? "assets/mods" : "../assets/mods";
const arg = (name, def) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : def; };
const flag = (name) => process.argv.indexOf("--" + name) !== -1;

const INTERP = ["NONE", "LIN", "CUB", "SINC"], AMIGA = ["OFF", "A500", "A1200"], LED = { "-1": "LED: SONG", 0: "LED: OFF", 1: "LED: ON" };

class App {
    constructor() {
        const root = document.canvas;
        this.audio = new TrackerAudio(48000, 512);
        this.song = null;
        this.instrument = 1;
        this.follow = true;
        this.smooth = true;
        this.mode = "song";
        this.levels = new Float32Array(64);
        this.sounding = false;
        this.mods = { ctrl: false, shift: false, alt: false };
        this.message = null; this.messageUntil = 0;
        this.last = performance.now();
        this.t = 0;
        this.infoKey = "";
        this.statsAt = 0;
        this.rescanTimer = null;
        this.current = null;            // the entry of the browser that is loaded
        this.frameTimes = [];
        this.lastReport = null;

        // --size=1280x800: another size than the one of the NML (the window follows any size)
        const size = /^(\d+)x(\d+)$/.exec(arg("size", ""));
        if (size) window.setSize(Math.max(1100, +size[1]), Math.max(640, +size[2]));

        this.background = TK.layer(root);
        this.demo = new TK.Demo(root);
        this.info = new TK.Controls(root, null);
        this.scopes = new TK.Scopes(this, root);
        this.pattern = new TK.Pattern(this, root);
        this.orders = new TK.Orders(this, root);
        this.browser = new TK.Browser(this, root);
        this.spectrum = new TK.Spectrum(this, root);
        this.instruments = new TK.Instruments(this, root);
        this.master = new TK.Controls(root, "MASTER");
        this.sampleView = new TK.SampleView(this, root);
        this.envelope = new TK.EnvelopeView(this, root);
        this.loadSettings();
        if (arg("keys", null)) this.pattern.setKeys(arg("keys", "qwerty"));

        this.buildInfo();
        this.buildMaster();
        this.layout();
        this.listen();
        this.audio.onerror = (e) => this.status("audio thread: " + e.split("\n")[0]);
        this.frame = this.frame.bind(this);
        requestAnimationFrame(this.frame);
        this.scan();
    }

    get following() { return this.audio.playing && this.follow && this.mode !== "row"; }

    /* {{{ What is remembered between two runs: the choices of the master, the keys, the last song */

    loadSettings() {
        this.db = null;
        this.lastSong = null;
        // the self test starts from the defaults, and leaves what the user chose alone
        if (flag("selftest")) return;
        try {
            const DB = require("DB");
            this.db = new DB("private://tracker");
            const s = JSON.parse(this.db.get("settings") || "null");
            if (!s) return;
            const o = this.audio.options;
            for (const n of ["interpolation", "separation", "amiga", "led", "gain", "ramp", "loop"]) if (typeof s[n] === typeof o[n]) this.audio.set(n, s[n]);
            if (typeof s.smooth === "boolean") this.smooth = s.smooth;
            if (typeof s.follow === "boolean") this.follow = s.follow;
            if (s.keys) this.pattern.setKeys(s.keys);
            this.lastSong = s.song || null;
        } catch (e) {
            // another tracker has the database open: this one remembers nothing
            this.db = null;
        }
    }

    saveSettings() {
        if (!this.db || this.saveTimer) return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            const o = this.audio.options;
            try {
                this.db.set("settings", JSON.stringify({
                    interpolation: o.interpolation, separation: o.separation, amiga: o.amiga, led: o.led, gain: o.gain, ramp: o.ramp, loop: o.loop,
                    smooth: this.smooth, follow: this.follow, keys: this.pattern.layout_,
                    // a song asked on the command line isn't the one to come back to
                    song: arg("song", null) ? this.lastSong : this.current ? this.current.name : null
                }));
            } catch (e) { /* not saved */ }
        }, 400);
    }

    /* }}} */

    /* {{{ Panels of controls */

    buildInfo() {
        const p = this.info, audio = this.audio, pat = this.pattern;
        p.background = (ctx, w, h) => {
            ctx.fillStyle = "rgba(4, 6, 14, 0.9)";
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = C.edgeHi;
            ctx.lineWidth = 1;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        };
        // the screen: the title of the song, and a line of what it is, or a message
        p.add({
            type: "custom",
            draw: (ctx) => {
                const s = this.song, w = p.w - 20 - 190;
                ctx.fillStyle = "#05070f";
                ctx.fillRect(10, 8, w, 44);
                ctx.strokeStyle = C.edge;
                ctx.strokeRect(10.5, 8.5, w - 1, 43);
                if (!s) return;
                TK.font(ctx, 17, TK.MONO, C.cursor);
                ctx.fillText((s.title || s.name || "untitled").slice(0, Math.floor((w - 16) / 9.4)), 18, 28);
                const message = this.message && performance.now() < this.messageUntil ? this.message : null;
                TK.font(ctx, 11, TK.MONO, message ? C.play : C.dim);
                const line = message || `${s.name}  ${s.type.toUpperCase()} ${s.channels} CH  ${s.orders.length} POS  ${TK.clock(s.seconds)}${s.loops ? " LOOP" : ""}`;
                ctx.fillText(line.slice(0, Math.floor((w - 16) / 6.1)), 18, 45);
            }
        });
        const icon = (draw) => (ctx, cx, cy, col) => { ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); draw(ctx, cx, cy); };
        const bx = () => p.w - 190;
        const buttons = [
            ["play", () => audio.playing && this.mode === "song", C.vol, icon((c, x, y) => { c.moveTo(x - 6, y - 8); c.lineTo(x + 8, y); c.lineTo(x - 6, y + 8); c.fill(); }), () => this.playSong()],
            ["pattern", () => audio.playing && this.mode === "pattern", C.vol, icon((c, x, y) => { c.moveTo(x - 2, y - 7); c.lineTo(x + 9, y); c.lineTo(x - 2, y + 7); c.fill(); c.fillRect(x - 9, y - 7, 3, 14); }), () => this.playPattern()],
            ["stop", () => false, C.text, icon((c, x, y) => { c.fillRect(x - 7, y - 7, 14, 14); }), () => this.stop()],
            ["edit", () => pat.edit, C.edit, icon((c, x, y) => { c.arc(x, y, 7, 0, Math.PI * 2); c.fill(); }), () => this.toggleEdit()],
            ["follow", () => this.follow, C.play, icon((c, x, y) => { c.moveTo(x, y - 8); c.lineTo(x, y + 4); c.stroke(); c.beginPath(); c.moveTo(x - 6, y + 2); c.lineTo(x, y + 9); c.lineTo(x + 6, y + 2); c.fill(); }), () => { this.follow = !this.follow; this.changed(); }]
        ];
        this.transport = {};
        buttons.forEach(([name, on, color, ic, click], i) => {
            this.transport[name] = p.add({ type: "button", get x() { return bx() + i * 37; }, y: 8, w: 33, h: 44, on: on, color: color, icon: ic, onclick: click });
        });
        const seg = (x, label, digits, text, color) => p.add({ type: "seg", x: x, y: 74, h: 24, digits: digits, label: label, text: text, color: color });
        seg(12, "POSITION", 2, () => TK.hex2(audio.playing ? audio.pos : pat.pos));
        seg(66, "PATTERN", 2, () => TK.hex2(this.song ? this.song.orders[audio.playing ? audio.pos : pat.pos] : 0));
        seg(120, "ROW", 2, () => TK.hex2(audio.playing ? audio.row : pat.row));
        seg(176, "BPM", 3, () => String(audio.bpm), C.play);
        seg(252, "SPEED", 2, () => TK.hex2(audio.speed), C.play);
        seg(306, "TIME", 4, () => this.clockText(), C.vol);
        const stepper = (x, w, label, text, step) => p.add({ type: "step", get x() { return p.w - x; }, y: 74, w: w, h: 24, label: label, text: text, onstep: step });
        stepper(206, 58, "OCTAVE", () => String(pat.octave), (d) => { const mod = this.song && this.song.type === "mod"; pat.octave = Math.max(mod ? 1 : 0, Math.min(mod ? 3 : 7, pat.octave + d)); });
        stepper(140, 58, "STEP", () => String(pat.step), (d) => { pat.step = Math.max(0, Math.min(16, pat.step + d)); });
        stepper(74, 64, "INSTR", () => TK.hex2(this.instrument), (d) => this.selectInstrument(this.instrument + d));
    }

    clockText() {
        const audio = this.audio, pat = this.pattern, s = this.song;
        let t = audio.playing ? audio.time() : s ? s.timeline.get(pat.pos * 256 + pat.row) : -1;
        if (!(t >= 0)) return "--:--";
        return TK.clock(t);
    }

    buildMaster() {
        const p = this.master, audio = this.audio, o = audio.options;
        p.add({ type: "knob", x: 36, y: 50, r: 19, label: "VOLUME", value: o.gain / 1.5, text: (v) => String(Math.round(v * 150)), onchange: (v) => audio.set("gain", v * 1.5) });
        p.add({ type: "knob", x: 96, y: 50, r: 19, label: "STEREO", value: o.separation, text: (v) => String(Math.round(v * 100)), onchange: (v) => audio.set("separation", v) });
        p.add({ type: "knob", x: 156, y: 50, r: 19, label: "INTERPOLATION", steps: 3, value: o.interpolation / 3, color: C.cursor, text: (v) => INTERP[Math.round(v * 3)], onchange: (v) => audio.set("interpolation", Math.round(v * 3)) });
        p.add({ type: "knob", x: 222, y: 50, r: 19, label: "AMIGA", steps: 2, value: o.amiga / 2, color: C.cursor, text: (v) => AMIGA[Math.round(v * 2)], onchange: (v) => audio.set("amiga", Math.round(v * 2)) });
        const button = (i, label, on, click) => p.add({ type: "button", get x() { return p.w - 86; }, y: 20 + i * 21, w: 78, h: 18, size: 9, label: label, on: on, onclick: click });
        this.ledButton = button(0, LED[o.led], () => o.led === 1 || (o.led === -1 && audio.ledOn), () => { audio.set("led", o.led === -1 ? 1 : o.led === 1 ? 0 : -1); this.ledButton.label = LED[o.led]; });
        button(1, "DECLICK", () => o.ramp, () => audio.set("ramp", !o.ramp));
        button(2, "LOOP SONG", () => o.loop, () => audio.set("loop", !o.loop));
        button(3, "SMOOTH", () => this.smooth, () => { this.smooth = !this.smooth; });
        this.keysButton = p.add({ type: "button", x: 10, y: 0, w: 104, h: 18, size: 9, label: "", onclick: () => {
            const all = TK.Pattern.LAYOUTS;
            this.pattern.setKeys(all[(all.indexOf(this.pattern.layout_) + 1) % all.length]);
        } });
        p.add({ type: "custom", draw: (ctx) => {
            const dsp = audio.dsp, y = this.keysButton.y + 13;
            TK.font(ctx, 10, TK.MONO, C.dim);
            if (!dsp) { ctx.fillStyle = C.bad; ctx.fillText("NO AUDIO DEVICE", 124, y); return; }
            ctx.fillText("CPU", 124, y);
            ctx.fillStyle = dsp.cpuLoad > 0.5 ? C.bad : C.vol;
            ctx.fillText((dsp.cpuLoad * 100).toFixed(1).padStart(4) + "%", 148, y);
            ctx.fillStyle = C.dim;
            ctx.fillText("LAT", 196, y);
            ctx.fillStyle = C.text;
            ctx.fillText(Math.round(dsp.latency * 1000) + " ms", 220, y);
        } });
    }

    /* }}} */

    /* {{{ Layout */

    layout() {
        const W = window.innerWidth, H = window.innerHeight, G = 6;
        this.laidW = W; this.laidH = H;
        TK.place(this.background, 0, 0, W, H);
        const ctx = TK.begin(this.background);
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, W, H);

        const TOP = H < 760 ? 108 : 128;
        this.demo.layout(0, 0, W, TOP);
        const IW = 620;                               // what its displays and steppers need
        this.info.layout(W - IW - 8, 7, IW, TOP - 16);
        this.demo.limit = W - IW - 14;
        this.info.items.forEach((it) => { if (it.type === "seg" || it.type === "step") it.y = TOP - 16 - 34; });

        const BH = H < 760 ? 140 : 176, y0 = TOP + G, mid = H - y0 - BH - G * 2;
        const LW = W < 1300 ? 190 : 230, RW = 330, CW = W - LW - RW - G * 4;
        const oh = Math.round(mid * 0.42);
        this.orders.layout(G, y0, LW, oh);
        this.browser.layout(G, y0 + oh + G, LW, mid - oh - G);

        const n = this.song ? this.song.channels : 4, sh = n <= 8 ? 104 : n <= 16 ? 136 : n <= 24 ? 166 : 196;
        this.scopes.layout(LW + G * 2, y0, CW, sh);
        this.pattern.layout(LW + G * 2, y0 + sh + G, CW, mid - sh - G);

        const rx = W - RW - G, spH = 150, mH = 124;
        this.spectrum.layout(rx, y0, RW, spH);
        this.instruments.layout(rx, y0 + spH + G, RW, mid - spH - mH - G * 2);
        this.master.layout(rx, y0 + mid - mH, RW, mH);
        this.keysButton.y = mH - 26;

        const EW = Math.min(420, Math.round(W * 0.3)), by = H - BH - G;
        this.sampleView.layout(G, by, W - EW - G * 3, BH);
        this.envelope.layout(W - EW - G, by, EW, BH);
        this.infoKey = "";
    }

    /* }}} */

    /* {{{ Modules */

    // The modules of the folder, then the first song
    scan() {
        const entries = [{ name: "copper dreams", builtin: true }];
        const done = () => {
            this.browser.note = entries.length > 1 ? "your own: assets/mods" : "none yet: install.bat or sh install.sh";
            // No module but the one written in code : said in the window too
            if (entries.length <= 1 && !flag("selftest")) {
                require("AssetNotice").show({
                    name: "Tracker", missing: ["assets/mods"],
                    detail: "The classics of the demo scene come apart. One song written in code plays meanwhile.",
                });
            }
            this.browser.setEntries(entries);
            const asked = arg("song", null);
            let first = entries[0];
            if (asked) first = entries.find((e) => e.name === asked) || { name: asked.split(/[\\/]/).pop(), path: asked };
            else first = entries.find((e) => e.name === this.lastSong) || entries.find((e) => e.name === "enigma.mod") || entries[0];
            this.open(first, !flag("no-play"));
            this.started = true;
        };
        try {
            new File(MODS).listFiles((err, list) => {
                if (!err && list) {
                    const names = Array.from(list).filter((e) => e.type === "file" && /\.(mod|xm|s3m)$/i.test(e.name)).map((e) => e.name).sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
                    for (const n of names) entries.push({ name: n, path: MODS + "/" + n });
                }
                done();
            });
        } catch (e) {
            done();
        }
    }

    open(entry, play) {
        let song;
        try {
            const bytes = entry.builtin ? TrackerChip() : new Uint8Array(File.readSync(entry.path));
            song = this.audio.load(bytes, entry.name);
        } catch (e) {
            this.status(entry.name + ": " + String(e.message || e));
            console.log("[tracker] " + entry.name + ": " + e);
            return false;
        }
        this.song = song;
        this.current = entry;
        this.mode = "song";
        this.browser.current = this.browser.entries.indexOf(entry);
        this.browser.show(this.browser.current);
        this.browser.dirty = true;
        this.pattern.setSong(song);
        this.orders.setSong(song);
        this.instruments.setSong(song);
        this.levels.fill(0);
        this.layout();
        this.scopes.grid();
        // the first instrument that has something
        const list = song.type === "xm" ? song.instruments : song.samples;
        let first = 1;
        for (let i = 1; i < list.length; i++) if (list[i] && (song.type === "xm" ? list[i].samples.length : list[i].length)) { first = i; break; }
        this.selectInstrument(first);
        this.demo.setText(this.scrollText(song));
        this.saveSettings();
        this.ledButton.label = LED[this.audio.options.led];
        this.master.dirty = true;
        if (play !== false) this.playSong(0);
        return true;
    }

    scrollText(song) {
        const names = [];
        const list = song.type === "xm" ? song.instruments : song.samples;
        for (let i = 1; i < list.length; i++) { const n = list[i] && list[i].name ? list[i].name.trim() : ""; if (n) names.push(n); }
        return [
            `nidium tracker presents: ${song.title || song.name}`,
            `${song.type} - ${song.channels} channels - ${song.orders.length} positions - ${song.patterns.length} patterns - ${TK.clock(song.seconds)}`,
            names.length ? "written in its samples: " + names.join(" / ") : "",
            "the replayer mixes on the audio thread, every tick on its sample - choose none, linear, cubic or sinc with the interpolation knob",
            "space edits - enter plays - the two rows of the keyboard are a piano as in fasttracker 2",
            "greetings to everyone who ever typed a note in hex"
        ].filter(Boolean).join("      •      ");
    }

    selectInstrument(i) {
        const song = this.song;
        if (!song) return;
        const list = song.type === "xm" ? song.instruments : song.samples;
        i = Math.max(1, Math.min(list.length - 1, i));
        this.instrument = i;
        this.instruments.current = i - 1;
        this.instruments.show(i - 1);
        this.instruments.dirty = true;
        const item = list[i];
        this.sampleView.setSample(song.type === "xm" ? (item && item.samples[0]) || null : item);
        this.envelope.dirty = true;
        this.changed();
    }

    /* }}} */

    /* {{{ Transport */

    playSong(pos, row) {
        if (!this.song) return;
        this.mode = "song";
        this.audio.play(pos === undefined ? this.pattern.pos : pos, row || 0, "song");
        this.changed();
    }

    playPattern() {
        if (!this.song) return;
        this.mode = "pattern";
        this.audio.play(this.pattern.pos, 0, "pattern");
        this.changed();
    }

    // The row of the cursor alone, then the cursor goes down: a pattern heard step by step
    playRow() {
        if (!this.song) return;
        this.mode = "row";
        this.audio.play(this.pattern.pos, this.pattern.row, "row");
        this.pattern.setRow(this.pattern.row + 1);
        this.changed();
    }

    stop() {
        this.audio.stop();
        this.changed();
    }

    toggleEdit() {
        this.pattern.edit = !this.pattern.edit;
        this.pattern.overDirty = true;
        this.changed();
    }

    gotoPosition(pos) {
        if (!this.song) return;
        if (this.audio.playing && this.mode !== "row") { this.mode = "song"; this.audio.play(pos, 0, "song"); }
        this.pattern.setPos(pos);
        this.pattern.setRow(0);
        this.pattern.rowsDirty = true;
        this.orders.current = pos;
        this.orders.show(pos);
        this.orders.dirty = true;
        this.changed();
    }

    // The buttons under the list of positions
    editOrders(what) {
        const song = this.song, pos = this.pattern.pos, orders = Array.from(song.orders);
        const limit = song.type === "mod" ? 128 : 255;
        const fresh = () => {
            const rows = song.type === "xm" ? song.patterns[orders[pos]].rows : 64;
            song.patterns.push({ rows: rows, data: new Uint8Array(rows * song.channels * 5) });
            this.audio.patternChanged(song.patterns.length - 1);
            return song.patterns.length - 1;
        };
        if (what === "insert" && orders.length < limit) orders.splice(pos + 1, 0, orders[pos]);
        else if (what === "remove" && orders.length > 1) orders.splice(pos, 1);
        else if (what === "down" && orders[pos] > 0 && orders[pos] !== 255) orders[pos]--;
        else if (what === "up" && orders[pos] !== 255 && orders[pos] < 254) { if (orders[pos] + 1 >= song.patterns.length) { if (song.patterns.length >= (song.type === "mod" ? 100 : 254)) return; fresh(); } orders[pos]++; }
        else if (what === "fresh" && orders.length < limit && song.patterns.length < (song.type === "mod" ? 100 : 254)) orders.splice(pos + 1, 0, fresh());
        else return;
        song.orders = Uint8Array.from(orders);
        this.audio.orders();
        this.orders.count = orders.length;
        this.pattern.pos = Math.min(what === "insert" || what === "fresh" ? pos + 1 : pos, orders.length - 1);
        this.pattern.row = Math.min(this.pattern.row, this.pattern.pattern.rows - 1);
        this.pattern.dirty();
        this.orders.current = this.pattern.pos;
        this.orders.show(this.pattern.pos);
        this.orders.dirty = true;
        this.status(`${orders.length} positions, ${TK.clock(song.seconds)}`);
    }

    // The song was edited: its length is measured again, once the typing stops
    edited() {
        if (this.rescanTimer) clearTimeout(this.rescanTimer);
        this.rescanTimer = setTimeout(() => { this.rescanTimer = null; if (this.song) { this.audio.rescan(); this.infoKey = ""; } }, 500);
    }

    changed() {
        this.saveSettings();
        this.infoKey = "";
        this.master.dirty = true;
        this.scopes.dirty = true;
        this.orders.dirty = true;
    }

    status(text) {
        this.message = text;
        this.messageUntil = performance.now() + 2600;
        this.infoKey = "";
    }

    /* }}} */

    /* {{{ Keys and mouse */

    listen() {
        // the modifiers held, for the mouse. The event of a modifier that is released still has its own flag.
        const mods = (e, up) => {
            const m = this.mods, k = e.keyCode;
            m.ctrl = !!(e.ctrlKey || e.metaKey) && !(up && (k === 17 || k === 91));
            m.shift = !!e.shiftKey && !(up && k === 16);
            m.alt = !!e.altKey && !(up && k === 18);
        };
        window.addEventListener("resize", () => this.layout());
        window.on("keydown", (e) => { mods(e, false); this.keyDown(e); });
        window.on("keyup", (e) => { mods(e, true); this.pattern.keyUp(e); });
        const views = () => [this.info, this.master, this.pattern, this.scopes, this.orders, this.browser, this.instruments, this.sampleView, this.envelope];
        window.on("mousedown", (e) => { for (const v of views()) if (v.mouseDown && v.mouseDown(e)) { this.infoKey = ""; this.saveSettings(); break; } });
        window.on("mousemove", (e) => { for (const v of views()) if (v.mouseMove && v.mouseMove(e)) break; });
        window.on("mouseup", (e) => { for (const v of views()) if (v.mouseUp && v.mouseUp(e)) this.saveSettings(); });
        window.on("wheel", (e) => { for (const v of views()) if (v.wheel && v.wheel(e)) { this.infoKey = ""; this.saveSettings(); break; } });
    }

    keyDown(e) {
        const k = e.keyCode, ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey, pat = this.pattern, audio = this.audio;
        if (!this.song) return;
        if (k === 32) {
            if (shift) this.playRow();
            else if (audio.playing) this.stop();
            else this.toggleEdit();
            return;
        }
        if (k === 13) {
            if (ctrl) this.playPattern();
            else if (shift) this.playSong(pat.pos, pat.row);
            else this.playSong(pat.pos, 0);
            return;
        }
        if (k === 27) { this.stop(); pat.dropSelection(); return; }
        if (ctrl) {
            switch (k) {
                case 37: this.gotoPosition(Math.max(0, (audio.playing ? audio.pos : pat.pos) - 1)); return;
                case 39: this.gotoPosition(Math.min(this.song.orders.length - 1, (audio.playing ? audio.pos : pat.pos) + 1)); return;
                case 38: this.selectInstrument(this.instrument - 1); return;
                case 40: this.selectInstrument(this.instrument + 1); return;
                case 70: this.follow = !this.follow; this.changed(); return;
                case 77: audio.mute(pat.ch, !audio.mutes[pat.ch]); pat.backDirty = true; this.changed(); return;
                case 83: audio.solo(pat.ch); pat.backDirty = true; this.changed(); return;
            }
            if (k >= 48 && k <= 57) { pat.step = k - 48; this.changed(); return; }
        }
        if (pat.keyDown(e)) this.infoKey = "";
    }

    /* }}} */

    /* {{{ Frame */

    frame() {
        requestAnimationFrame(this.frame);
        const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
        this.frameTimes.push(now - this.last);
        if (this.frameTimes.length > 600) this.frameTimes.shift();
        this.last = now;
        this.t += dt;
        // a window resized by the application gets no "resize" event
        if (window.innerWidth !== this.laidW || window.innerHeight !== this.laidH) this.layout();
        const audio = this.audio, song = this.song, pat = this.pattern;
        if (!song) return;
        const was = audio.row, rowChanged = audio.update();

        // what each channel plays: the peak of its samples in the block that is heard
        const r = audio.report, n = song.channels, lv = this.levels;
        let any = audio.playing;
        const fall = Math.exp(-dt * 7);
        for (let c = 0; c < n; c++) lv[c] *= fall;
        if (r && r !== this.lastReport && r.ch.length === n * 4) {
            const P = r.scope.length / n, s = r.scope;
            for (let c = 0; c < n; c++) {
                let peak = 0;
                for (let i = c * P, e = i + P; i < e; i += 2) { const v = s[i] < 0 ? -s[i] : s[i]; if (v > peak) peak = v; }
                if (peak > lv[c]) lv[c] = peak;
            }
        }
        this.lastReport = r;
        for (let c = 0; c < n; c++) if (lv[c] > 0.003) any = true;
        this.sounding = any;

        if (rowChanged) {
            if (this.following) pat.follow(audio.pos, audio.row);
            else if (audio.playing) pat.rowsDirty = true;
            if (this.orders.current !== (audio.playing ? audio.pos : pat.pos)) {
                this.orders.current = audio.playing ? audio.pos : pat.pos;
                this.orders.show(this.orders.current, true);
            }
            this.orders.dirty = true;
            if (!audio.playing) this.changed();
        }
        if (!audio.playing && this.orders.current !== pat.pos) { this.orders.current = pat.pos; this.orders.show(pat.pos); this.orders.dirty = true; }
        const beat = rowChanged && audio.playing && audio.row % 4 === 0 && audio.row !== was;

        // the rows glide from one to the next while the song plays
        let frac = 0;
        if (this.smooth && this.following && audio.rowLength > 0) frac = Math.max(0, Math.min(1, (audio.heard() - audio.rowTime) / audio.rowLength));

        this.demo.frame(this.t, dt, lv, n, beat);
        const key = `${audio.playing}${audio.pos}.${audio.row}.${pat.pos}.${pat.row}.${audio.bpm}.${audio.speed}.${this.clockText()}.${pat.edit}.${this.follow}.${pat.octave}.${pat.step}.${this.instrument}.${this.mode}.${this.message && now < this.messageUntil}`;
        if (key !== this.infoKey) { this.infoKey = key; this.info.dirty = true; }
        this.info.frame();
        this.scopes.frame();
        pat.frame(audio.playing, frac);
        this.orders.frame();
        this.browser.frame();
        this.spectrum.frame(dt);
        this.instruments.frame(dt);
        if (now - this.statsAt > 500) {
            this.statsAt = now;
            this.keysButton.label = "KEYS: " + pat.layout_.toUpperCase();
            this.master.dirty = true;
            if (flag("stats")) this.printStats();
        }
        this.master.frame();
        this.sampleView.frame();
        this.envelope.frame();
    }

    frameStats() {
        const f = this.frameTimes.slice().sort((a, b) => a - b);
        if (!f.length) return { fps: 0, median: 0, p99: 0, worst: 0 };
        const mean = f.reduce((a, b) => a + b, 0) / f.length;
        return { fps: 1000 / mean, median: f[f.length >> 1], p99: f[Math.floor(f.length * 0.99)], worst: f[f.length - 1] };
    }

    printStats() {
        const s = this.frameStats(), dsp = this.audio.dsp;
        console.log(`[tracker] ${s.fps.toFixed(1)} fps, frame median ${s.median.toFixed(2)} ms, p99 ${s.p99.toFixed(2)}, worst ${s.worst.toFixed(1)}; audio ${dsp ? (dsp.cpuLoad * 100).toFixed(1) + "% of a block, peak " + (dsp.cpuPeak * 100).toFixed(1) + "%, latency " + (dsp.latency * 1000).toFixed(1) + " ms, underruns " + dsp.underruns : "none"}; pos ${this.audio.pos} row ${this.audio.row}`);
    }

    /* }}} */
}

window.on("ready", () => {
    try {
        const app = globalThis.Tracker = new App();
        if (flag("selftest") && globalThis.TrackerSelftest) {
            const wait = () => (app.started && app.audio.reports > 5 ? TrackerSelftest(app) : setTimeout(wait, 100));
            setTimeout(wait, 400);
        }
    } catch (e) {
        console.log("[tracker] failed to start: " + e + "\n" + e.stack);
    }
});

})();
