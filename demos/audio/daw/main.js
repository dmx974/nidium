/*
    The application: it owns the project, lays out the views in the window, gives them the mouse and
    the keys, and runs the frames. A frame is only asked when something moves (the song plays, the
    view glides to where the wheel sent it): at rest nothing runs.

    Arguments: --selftest (drives the views, prints the time of the frames, quits), --seconds=N,
    --bar=N --spp=N --track=N (the view to start with), --play (the song starts by itself).
*/
(function() {

const DAW = window.DAW;
const T = DAW.theme;

const flag = (name) => process.argv.indexOf("--" + name) != -1;
const option = (name, def) => {
    const a = process.argv.find((s) => s.startsWith("--" + name + "="));
    return a ? a.split("=")[1] : def;
};

class App {
    constructor() {
        let t = performance.now();
        this.project = DAW.makeProject();
        this.times = { project: performance.now() - t };
        t = performance.now();
        this.peaks = new DAW.Peaks(this.project.sources);
        this.times.peaks = performance.now() - t;

        const root = document.canvas;
        this.background = new Canvas(1, 1);
        this.background.position = "relative";
        this.background.ownSurface = false;
        root.add(this.background);

        t = performance.now();
        this.arrange = new DAW.Arrange(this, root);
        this.times.gpu = performance.now() - t;
        this.transport = new DAW.Transport(this, root);

        t = performance.now();
        this.engine = new DAW.Engine(this.project);
        this.times.engine = performance.now() - t;
        // The levels shown: the peaks the engine reports, falling slowly
        this.levels = new Float32Array(this.project.channels);
        this.sounding = false;

        this.playing = false;
        this.pos = 0;
        this.follow = true;
        // "select", "split", "erase" or "mute": what a click on a clip does
        this.tool = "select";
        this.snap = true;
        this.history = new DAW.History(this);
        this.mods = { ctrl: false, shift: false, alt: false };
        this.pending = false;
        this.last = performance.now();
        this.statsAt = 0;
        this.frames = 0;
        this.cpuSum = 0;
        this.lastRecord = 0;
        // Called at each frame while it returns true (the self test)
        this.driver = null;

        this.frame = this.frame.bind(this);
        this.layout();
        this.listen();
        this.requestFrame();
    }

    layout() {
        // The window of the application: under the title bar of the framework, if it has one
        const w = window.innerWidth, h = Math.max(1, window.innerHeight);
        this.background.left = 0; this.background.top = 0;
        this.background.width = w; this.background.height = h;
        this.background.clear();
        const ctx = this.background.getContext("2d");
        ctx.fillStyle = T.css(T.bg);
        ctx.fillRect(0, 0, w, h);

        this.transport.layout(0, 0, w);
        this.arrange.layout(0, T.transportH, w, Math.max(1, h - T.transportH));
        this.requestFrame();
    }

    listen() {
        // The mouse events don't say which modifiers are held: the keys do
        const mods = (e, down) => {
            this.mods.ctrl = !!(e.ctrlKey || e.metaKey);
            this.mods.shift = !!e.shiftKey;
            this.mods.alt = !!e.altKey;
            // The event of a modifier itself may tell its state before it
            if (e.keyCode == 17 || e.keyCode == 91) this.mods.ctrl = down;
            if (e.keyCode == 16) this.mods.shift = down;
            if (e.keyCode == 18) this.mods.alt = down;
        };

        window.addEventListener("resize", () => this.layout());
        window.on("mousedown", (e) => {
            if (!this.transport.mouseDown(e)) this.arrange.mouseDown(e, this.mods);
        });
        window.on("mousemove", (e) => this.arrange.mouseMove(e, this.mods));
        window.on("mouseup", (e) => this.arrange.mouseUp(e));
        window.on("wheel", (e) => this.arrange.wheel(e, this.mods));
        window.on("keyup", (e) => mods(e, false));
        window.on("keydown", (e) => {
            mods(e, true);
            this.key(e);
        });
    }

    // The shortcuts: those of Cubase where it has one
    key(e) {
        const a = this.arrange, Edits = DAW.Edits, project = this.project, selection = a.selection;
        const ctrl = !!(e.ctrlKey || e.metaKey), shift = !!e.shiftKey, alt = !!e.altKey;
        const tools = { 49: "select", 51: "split", 53: "erase", 55: "mute" };

        if (ctrl) {
            switch (e.keyCode) {
                case 90: if (shift) this.redo(); else this.undo(); break;
                case 89: this.redo(); break;
                case 65: {
                    const all = [];
                    for (const t of project.tracks) for (const c of t.clips) all.push(c);
                    a.selectAll(all);
                    break;
                }
                case 68: {
                    const edit = Edits.duplicate(project, selection);
                    if (selection.size && this.commit(edit)) a.selectAll(edit.added);
                    break;
                }
                // The selection moves by a step of the grid
                case 37: if (selection.size) this.commit(Edits.move(project, selection, -a.snapUnit(), 0, false)); break;
                case 39: if (selection.size) this.commit(Edits.move(project, selection, a.snapUnit(), 0, false)); break;
            }
            return;
        }

        switch (e.keyCode) {
            case 32: this.command(this.playing ? "stop" : "play"); break;
            // G and H zoom out and in
            case 71: a.zoomBy(1.6, a.cw / 2); break;
            case 72: a.zoomBy(1 / 1.6, a.cw / 2); break;
            case 36: this.locate(0); a.setView(0); break;
            case 76: this.command("loop"); break;
            case 70: this.follow = !this.follow; break;
            case 74: this.snap = !this.snap; a.invalidate(DAW.Arrange.HEADERS); break;
            case 8:
            case 46: if (selection.size) this.commit(Edits.remove(project, selection)); break;
            // Alt+X cuts the selection at the playhead; without a selection, everything that is there
            case 88:
                if (alt) {
                    let clips = Array.from(selection);
                    if (!clips.length) for (const t of project.tracks) for (const c of t.clips) if (c.start < this.pos && c.end > this.pos) clips.push(c);
                    this.commit(Edits.split(project, clips, this.pos));
                }
                break;
            case 77: if (shift && selection.size) this.commit(Edits.mute(project, selection)); break;
            // P puts the loop around the selection
            case 80:
                if (selection.size) {
                    let first = Infinity, last = 0;
                    for (const c of selection) { first = Math.min(first, c.start); last = Math.max(last, c.end); }
                    this.commit(Edits.loop(project, first, last, true));
                }
                break;
            case 45: {
                const n = project.markers.length + 1;
                this.commit(Edits.markers(project, project.markers.concat([{ pos: Math.round(this.pos), name: "Marker " + n }]), "Add marker"));
                break;
            }
            case 27: if (!a.cancelDrag()) a.select(null, false); break;
            default:
                if (tools[e.keyCode]) {
                    this.tool = tools[e.keyCode];
                    a.invalidate(DAW.Arrange.HEADERS);
                }
        }
    }

    // {{{ Edits
    commit(edit) {
        return this.history.commit(edit);
    }

    undo() { return this.history.undo(); }
    redo() { return this.history.redo(); }

    // An edit was applied, or undone: |tracks| have other clips, |gone| left the project, |back| came
    edited(edit, tracks, gone, back) {
        const a = this.arrange;
        for (const clip of gone) {
            clip.selected = false;
            a.selection.delete(clip);
        }
        for (const clip of back) {
            if (clip.selected) a.selection.add(clip);
        }
        for (const track of tracks) this.engine.setClips(track);
        for (const track of edit.automation || []) this.engine.setAutomation(track);
        if (edit.sets && edit.sets.length) this.engine.setLoop(this.project.loop);
        a.invalidate();
        this.transport.invalidate();
    }
    // }}}

    requestFrame() {
        if (!this.pending) {
            this.pending = true;
            requestAnimationFrame(this.frame);
        }
    }

    command(name) {
        if (name == "play" && !this.playing) {
            if (this.pos >= this.project.length) this.pos = 0;
            this.playing = true;
            this.engine.play(this.pos);
        } else if (name == "stop") {
            if (!this.playing) this.locate(0);
            this.playing = false;
            this.engine.stop();
        } else if (name == "loop") {
            const loop = this.project.loop;
            this.commit(DAW.Edits.loop(this.project, loop.start, loop.end, !loop.on));
        }
        this.transport.invalidate();
        this.requestFrame();
    }

    locate(pos) {
        this.pos = pos;
        this.engine.locate(pos);
        this.arrange.setPlayhead(pos);
        this.requestFrame();
    }

    trackChanged(track) {
        this.engine.setTrack(track);
    }

    // The levels fall by 40 dB per second from the last peak; true while one of them shows
    meters(dt) {
        const peaks = this.engine.meters, levels = this.levels, fall = Math.pow(10, -2 * dt);
        let any = false;
        for (let i = 0; i < levels.length; i++) {
            const v = Math.max(peaks[i], levels[i] * fall);
            levels[i] = v < 0.001 ? 0 : v;
            if (levels[i]) any = true;
        }
        // A peak is shown once: the next report replaces it
        if (!this.playing) peaks.fill(0);
        if (any || this.sounding) this.arrange.drawMeters(levels);
        this.sounding = any;
        return any;
    }

    frame() {
        const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
        this.pending = false;
        this.last = now;

        let busy = false;

        if (this.driver && this.driver(now, dt)) busy = true;

        if (this.playing) {
            // The engine has the clock: the sample that is heard now
            const pos = this.engine.position(now);
            if (pos >= this.project.length || !this.engine.playing) {
                this.playing = false;
                this.engine.stop();
                this.transport.invalidate();
            }
            this.pos = pos;
            busy = busy || this.playing;

            // The view turns its page when the playhead leaves it
            const a = this.arrange;
            if (this.follow && !a.target && !this.driver && (pos >= a.viewEnd || pos < a.viewStart)) {
                a.setView(pos - a.cw * a.spp * 0.05);
            }
        }

        if (this.arrange.animate(dt)) busy = true;
        if (this.meters(dt)) busy = true;
        this.arrange.setPlayhead(this.pos);
        this.arrange.update();
        this.transport.update(this.pos);
        this.showStats(now, busy);

        if (busy) this.requestFrame();
    }

    // Frames per second and the time nidium spent on a frame, from its own records
    showStats(now, busy) {
        if (now - this.statsAt < 250) return;

        const records = document.getFrameRecords(this.lastRecord);
        let cpu = 0, drawn = 0;
        for (const r of records) {
            cpu += r.js + r.layout + r.layerize + r.comp + r.draw + r.flush;
            if (r.drawn) drawn++;
            this.lastRecord = Math.max(this.lastRecord, r.frame);
        }
        const seconds = (now - this.statsAt) / 1000, a = this.arrange.stats;
        this.statsAt = now;
        if (!records.length) return;

        const m = this.engine.master;
        this.transport.setStats(
            Math.round(drawn / seconds) + " fps    " + (cpu / records.length).toFixed(2) + " ms per frame    " + a.instances + " rectangles",
            !this.engine.ok ? "no audio output" :
            "audio " + (this.engine.load * 100).toFixed(1) + "%  peak " + (this.engine.loadPeak * 100).toFixed(1) + "%    "
            + (m.momentary > -99 ? m.momentary.toFixed(1) : "-inf") + " LUFS");
        // Once more, to show what was measured when everything stops
        if (busy) setTimeout(() => this.requestFrame(), 260);
    }
}

// {{{ Self test
function percentile(sorted, p) {
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
}

async function selftest(app) {
    const a = app.arrange, project = app.project, bar = project.barSamples, engine = app.engine, sr = project.sampleRate;
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
    // --shots : pictures of the window at a few moments of the test, in the private directory of the application
    const shot = async (name) => {
        if (!flag("shots")) return;
        await sleep(80);
        window.captureWindow("private://" + name + ".png");
    };
    const log = (s) => console.log("selftest: " + s);
    // The time of a frame of this display, counted over half a second (it was the 6.06 ms of a display of 165 Hz
    // everywhere: a display of 120 Hz has 8 ms, and its frames aren't late at 7)
    let budget = 1000 / 165;
    {
        let shown = 0, counting = true;
        const count = () => { if (counting) { shown++; requestAnimationFrame(count); } };
        const from = performance.now();
        requestAnimationFrame(count);
        await sleep(500);
        counting = false;
        const hz = shown * 1000 / (performance.now() - from);
        if (hz > 30) budget = 1000 / hz;
    }
    let failed = 0;
    const check = (ok, what) => {
        if (!ok) failed++;
        log((ok ? "ok    " : "FAIL  ") + what);
    };

    // What the GPU drew in a clip: the share of its pixels that are waveform (brighter than the body)
    const inked = (clip) => {
        const gl = a.gl.gl, row = project.rows.find((r) => r.track == clip.track);
        const x0 = Math.max(0, Math.ceil(a.xOf(clip.start)) + 2), x1 = Math.min(a.cw, Math.floor(a.xOf(clip.end)) - 2);
        const y0 = Math.round(row.y - a.scrollY) + T.clipHead + 3, h = row.h - T.clipHead - 8, w = Math.min(400, x1 - x0);
        if (w <= 0 || h <= 0) return -1;
        // (a clip is placed in points, the picture is read in pixels)
        const s = gl.drawingBufferWidth / a.cw, pw = Math.round(w * s), ph = Math.round(h * s);
        const pixels = new Uint8Array(pw * ph * 4);
        gl.readPixels(Math.round(x0 * s), Math.round((a.ch - y0 - h) * s), pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const body = clip.track.color.map((c) => c * 0.34 * 255);
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] + pixels[i + 1] + pixels[i + 2] > body[0] + body[1] + body[2] + 60) count++;
        }
        return count / (pw * ph);
    };

    const phases = [];
    const phase = (name, seconds, target, setup, step) => phases.push({ name, seconds, target, setup, step });

    const kick = project.tracks.find((t) => t.name == "Pad Warm").clips[20];

    phase("at rest", 1.5, 0, () => { a.setView(60 * bar, 600, 0); }, null);
    phase("playing, view still", 3, 1, () => { app.follow = false; app.locate(61 * bar); app.command("play"); }, null);
    phases[phases.length - 1].still = true;
    phase("playing, view follows the playhead", 3, 3, () => {}, () => {
        a.setView(app.pos - a.cw * a.spp / 2);
    });
    phase("scrolling in time", 3, 3, () => { app.command("stop"); a.setView(20 * bar, 900, 0); }, (t, dt) => {
        a.setView(a.viewStart + dt * 1400 * a.spp);
    });
    phase("scrolling through the tracks", 2.5, 3, () => { a.setView(64 * bar, 1500, 0); }, (t) => {
        a.setView(a.viewStart, a.spp, (0.5 - 0.5 * Math.cos(t * Math.PI * 2)) * (project.rowsHeight - a.ch + 40));
    });
    phase("zooming from the song to the samples and back", 7, 3, () => { a.setView(0, a.maxSpp, 300); }, (t) => {
        const k = 0.5 - 0.5 * Math.cos(t * Math.PI * 2), anchor = kick.start + 20000.37;
        const spp = Math.exp(Math.log(a.maxSpp) + (Math.log(a.minSpp) - Math.log(a.maxSpp)) * k);
        a.setView(anchor - a.cw * 0.4 * spp, spp);
    });
    // The whole project held by the mouse: every clip is drawn where it would go, the project doesn't change
    let held = null;
    phase("dragging the 2000 clips at once", 3, 3, () => {
        a.setView(56 * bar, 2500, 0);
        const all = [];
        for (const t of project.tracks) for (const c of t.clips) all.push(c);
        a.selectAll(all);
        const row = project.rows.find((r) => r.track.kind == "audio" && r.track.clips.some((c) => a.xOf(c.start) > 300 && a.xOf(c.end) < a.cw - 300));
        const c = row.track.clips.find((c) => a.xOf(c.start) > 300 && a.xOf(c.end) < a.cw - 300);
        held = { x: a.x + T.headerW + (a.xOf(c.start) + a.xOf(c.end)) / 2, y: a.y + T.rulerH + row.y + row.h / 2 + 4 };
        a.mouseDown({ x: held.x, y: held.y, which: 1 }, { ctrl: false, shift: false, alt: false });
    }, (t) => {
        a.mouseMove({ x: held.x + Math.sin(t * 20) * 250, y: held.y + Math.sin(t * 9) * 120 }, app.mods);
    });
    phase("all the song in view, all the tracks", 2, 3, () => {
        check(a.drag && a.drag.kind == "move" && a.drag.moved && a.selection.size == 2000 && app.history.done.length == edits,
            "2000 clips were held, and nothing changed in the project");
        a.cancelDrag();
        a.select(null, false);
        project.tracks.forEach((t) => { t.height = t.kind == "folder" ? 12 : 13; });
        a.relayout();
        a.setView(0, a.maxSpp, 0);
        a.invalidate();
    }, (t, dt) => {
        a.setView(a.viewStart + dt * 300 * a.spp * Math.sin(t * 20));
        a.invalidate(DAW.Arrange.CONTENT);
    });

    const edits = app.history.done.length;
    let index = -1, started = 0, records = [], lastFrame = 0, most = 0, calls = 0, waiting = false;
    let jitter = { max: 0, back: 0, last: -1 };
    const collect = () => {
        for (const r of document.getFrameRecords(lastFrame)) {
            lastFrame = Math.max(lastFrame, r.frame);
            records.push(r);
        }
    };
    const report = (p) => {
        collect();
        const cpu = records.map((r) => r.js + r.layout + r.layerize + r.comp + r.draw + r.flush).sort((x, y) => x - y);
        const js = records.map((r) => r.js).sort((x, y) => x - y);
        const gpu = records.filter((r) => r.gpu !== undefined).map((r) => r.gpu).sort((x, y) => x - y);
        const drawn = records.filter((r) => r.drawn).length, over = cpu.filter((v) => v > budget).length;
        const partial = records.filter((r) => r.drawn && r.partial).length;
        const fps = drawn / p.seconds;
        const area = records.filter((r) => r.drawn && r.pixels !== undefined).map((r) => r.pixels).sort((x, y) => x - y);
        // (a frame record counts pixels of the display, the window is measured in points)
        const share = percentile(area, 0.5) / (window.innerWidth * window.innerHeight * window.devicePixelRatio * window.devicePixelRatio);
        log(p.name + ": " + records.length + " frames, " + drawn + " drawn (" + fps.toFixed(0) + " per second, " + partial + " partly, "
            + (share * 100).toFixed(1) + "% of the window at the median), "
            + "CPU median " + percentile(cpu, 0.5).toFixed(2) + " ms, 99% " + percentile(cpu, 0.99).toFixed(2) + ", max " + (cpu[cpu.length - 1] || 0).toFixed(2)
            + " (js " + percentile(js, 0.5).toFixed(2) + "), GPU median " + percentile(gpu, 0.5).toFixed(2) + " ms, "
            + over + " over " + budget.toFixed(2) + " ms; " + most + " rectangles at most");
        // Where the time of the slowest frame went
        const total = (r) => r.js + r.layout + r.layerize + r.comp + r.draw + r.flush;
        const worst = records.reduce((w, r) => !w || total(r) > total(w) ? r : w, null);
        if (worst && total(worst) > budget) {
            log("    the slowest frame (" + total(worst).toFixed(2) + " ms, " + ((worst.now - records[0].now) / 1000).toFixed(2) + " s in): "
                + ["js", "layout", "layerize", "comp", "draw", "flush", "wait", "gcMs", "heap"].filter((k) => worst[k] !== undefined)
                    .map((k) => k + " " + worst[k].toFixed(2)).join(", "));
        }
        if (p.still) {
            // The playhead, the position and the meters move: the WebGL canvas of the arrange must be left alone
            check(share < 0.05, p.name + ": the frames draw " + (share * 100).toFixed(1) + "% of the window");
            check(a.stats.draws == p.draws, p.name + ": the arrange isn't drawn again (" + (a.stats.draws - p.draws) + " times)");
            check(jitter.back == 0 && jitter.max < 3, p.name + ": the playhead never steps back (" + jitter.back + "), "
                + jitter.max.toFixed(2) + " ms from the clock at most");
        }
        if (p.target == 0) {
            check(drawn <= 3, p.name + ": nothing is drawn (" + drawn + " frames)");
            check(records.length <= 12, p.name + ": nothing runs (" + records.length + " frames)");
        } else {
            check(percentile(cpu, 0.5) <= p.target, p.name + ": median under " + p.target + " ms");
            check(percentile(cpu, 0.99) <= budget, p.name + ": 99% of the frames under " + budget.toFixed(2) + " ms");
        }
    };

    const next = (now) => {
        if (index >= 0) report(phases[index]);
        index++;
        if (index >= phases.length) return false;
        collect();
        records = [];
        most = 0;
        started = now;
        phases[index].setup();
        phases[index].draws = a.stats.draws;
        jitter = { max: 0, back: 0, last: -1 };
        return true;
    };

    // {{{ The sound, by numbers: the engine runs in a silent window as in any other
    const measure = (from, to) => new Promise((done) => engine.measure(from, to, done));
    // What a track alone must give between two positions: the sum of the squares of each side
    const F = Math.round(engine.fade * sr);
    // The samples a track gives before its fader: a clip cut in its sound fades at that end
    const samplesOf = (track, from, to) => {
        const buf = new Float32Array(to - from);
        for (const c of track.clips) {
            if (!c.source || c.muted || c.end <= from || c.start >= to) continue;
            const cutEnd = c.offset + c.length < c.source.data.length;
            for (let p = Math.max(c.start, from), e = Math.min(c.end, to); p < e; p++) {
                const at = c.offset + (p - c.start);
                let g = c.gain;
                if (c.offset > 0 && p < c.start + F) g *= (p - c.start) / F;
                if (cutEnd && p > c.end - F) g *= (c.end - p) / F;
                if (at < c.source.data.length) buf[p - from] += c.source.data[at] * g;
            }
        }
        const auto = track.automation ? track.automation.points : [];
        if (auto.length) {
            for (let i = 0; i < buf.length; i++) buf[i] *= DAW.autoGain(DAW.autoValue(auto, from + i));
        }
        return buf;
    };
    const expected = (track, from, to) => {
        const buf = samplesOf(track, from, to);
        const angle = (track.pan + 1) * Math.PI / 4;
        const gl = track.gain * Math.cos(angle) * engine.masterGain, gr = track.gain * Math.sin(angle) * engine.masterGain;
        let left = 0, right = 0;
        for (const v of buf) { left += v * gl * v * gl; right += v * gr * v * gr; }
        return { left, right };
    };

    async function audioChecks() {
        check(engine.ok, "the engine has an output" + (engine.error ? " (" + engine.error + ")" : "")
            + ": started in " + app.times.engine.toFixed(0) + " ms, latency " + (engine.latency / sr * 1000).toFixed(1) + " ms");
        if (!engine.ok) return;

        const whole = project.tracks.every((t) => t.clips.every((c) =>
            Number.isInteger(c.start) && Number.isInteger(c.length) && (!c.source || Number.isInteger(c.offset))));
        check(whole, "the clips start and end on whole samples");

        // One track alone, against the same sum made here
        const from = 65 * bar, to = from + bar / 2;
        const track = project.tracks.find((t) => t.kind == "audio" && expected(t, from, to).left > 1e-3);
        const want = expected(track, from, to);
        const underruns = engine.dsp.underruns;
        track.solo = true;
        app.trackChanged(track);
        let wait = measure(from, to);
        app.locate(from - 9600);
        app.command("play");
        let got = await wait;
        const off = Math.max(Math.abs(got.left - want.left) / want.left, Math.abs(got.right - want.right) / want.right);
        check(got.count == to - from && off < 1e-4, "\"" + track.name + "\" alone over " + got.count + " samples is what its clips give: "
            + (10 * Math.log10(got.left / got.count)).toFixed(2) + " dB on the left (" + (10 * Math.log10(want.left / (to - from))).toFixed(2)
            + " expected), off by " + off.toExponential(1));

        // Muted, it's silence; and no other track sounds, the solo is still on
        track.mute = true;
        app.trackChanged(track);
        got = await measure(to + 9600, to + 9600 + 24000);
        check(got.left === 0 && got.right === 0, "muted, it's silence (" + got.left + ", " + got.right + " over " + got.count + " samples)");
        track.mute = false;
        track.solo = false;
        app.trackChanged(track);

        // Everything: levels, loudness, the clock
        await sleep(700);
        const p0 = engine.reportedPos, t0 = performance.now(), r0 = engine.reports;
        let sounding = new Set(), worst = 0;
        for (let i = 0; i < 30; i++) {
            await sleep(50);
            engine.meters.forEach((v, c) => { if (v > 0.001) sounding.add(c); });
            // The playhead against what the audio thread says is heard
            worst = Math.max(worst, Math.abs(engine.position(performance.now()) - (engine.reportedPos - engine.latency)) / sr * 1000);
        }
        const rate = (engine.reportedPos - p0) / ((performance.now() - t0) / 1000), m = engine.master;
        check(Math.abs(rate / sr - 1) < 0.04, "the song advances at the sample rate: " + rate.toFixed(0) + " samples per second, "
            + ((engine.reports - r0) / 1.5).toFixed(0) + " reports per second");
        check(worst < 30, "the playhead is within " + worst.toFixed(1) + " ms of the sample that is heard");
        check(sounding.size >= 12, sounding.size + " tracks have a level at bar " + (app.pos / bar + 1).toFixed(1));
        check(Math.max(m.peakL, m.peakR) < 1 && m.momentary > -40 && m.momentary < -5, "master: " + m.momentary.toFixed(1) + " LUFS momentary, "
            + m.shortTerm.toFixed(1) + " short term, " + m.integrated.toFixed(1) + " integrated");
        check(typeof engine.dsp.cpuLoad == "number" && engine.load > 0 && engine.loadPeak < 0.5, "the graph takes " + (engine.load * 100).toFixed(2)
            + "% of the time of a block of " + engine.dsp.bufferSize + " samples (" + (engine.dsp.bufferSize / sr * 1000).toFixed(1) + " ms), "
            + (engine.loadPeak * 100).toFixed(2) + "% at its peak, " + (engine.dsp.underruns - underruns) + " gaps");

        // A loop of half a bar
        const loop = project.loop, saved = { start: loop.start, end: loop.end, on: loop.on };
        Object.assign(loop, { start: 70 * bar, end: 70.5 * bar, on: true });
        engine.setLoop(loop);
        app.locate(70.25 * bar);
        await sleep(1600);
        const inLoop = (p) => p >= loop.start - engine.latency - 1024 && p <= loop.end + 1024;
        check(inLoop(engine.reportedPos) && inLoop(app.pos), "a loop of half a bar holds the song (" + (engine.reportedPos / bar + 1).toFixed(2)
            + ") and the playhead (" + (app.pos / bar + 1).toFixed(2) + ")");
        Object.assign(loop, saved);
        engine.setLoop(loop);
        app.command("stop");
        await sleep(300);
        const reports = engine.reports;
        await sleep(400);
        check(engine.reports == reports, "stopped, the engine says nothing more (" + (engine.reports - reports) + " reports)");
    }
    // }}}

    // {{{ No click: the output, sample by sample, around a stop, a jump of the loop, a mute
    const capture = (seconds) => new Promise((done) => engine.capture(Math.round(seconds * sr), done));
    /*
        The biggest step from a sample to the next around the marks of a capture (from a fade
        before to two fades after), against what a fade allows: the biggest step of the rest of the
        capture, which is the music, and what a gain going from 1 to 0 in a fade adds to it, the
        peak over the length of the fade. A cut is a step of about the level of the music.
    */
    const steps = (cap, kinds) => {
        const n = cap.left.length, near = new Uint8Array(n);
        let marks = 0;
        for (let m = 0; m < cap.marks.length; m += 2) {
            if (kinds.indexOf(cap.marks[m + 1]) == -1) continue;
            marks++;
            for (let i = Math.max(1, cap.marks[m] - F - 8), e = Math.min(n, cap.marks[m] + 2 * F + 8); i < e; i++) near[i] = 1;
        }
        let at = 0, music = 0, peak = 0;
        for (let i = 1; i < n; i++) {
            const d = Math.max(Math.abs(cap.left[i] - cap.left[i - 1]), Math.abs(cap.right[i] - cap.right[i - 1]));
            if (near[i]) at = Math.max(at, d); else music = Math.max(music, d);
            peak = Math.max(peak, Math.abs(cap.left[i]), Math.abs(cap.right[i]));
        }
        return { at, music, peak, marks, ratio: at / (music + 1.1 * peak / F) };
    };
    const markOf = (cap, kind) => {
        for (let m = 0; m < cap.marks.length; m += 2) {
            if (cap.marks[m + 1] == kind) return cap.marks[m];
        }
        return -1;
    };
    const silentFrom = (cap, index) => {
        for (let i = index; i < cap.left.length; i++) {
            if (cap.left[i] !== 0 || cap.right[i] !== 0) return false;
        }
        return true;
    };

    // The track whose peak is the highest against its biggest step, over the bar at |from|, and where that peak is (in its second half)
    const mostTonal = (tracks, from) => tracks.map((t) => {
        const buf = samplesOf(t, from, from + bar);
        let step = 0, peak = 0, where = 0;
        for (let i = 1; i < buf.length; i++) {
            step = Math.max(step, Math.abs(buf[i] - buf[i - 1]));
            if (i > bar / 2 && Math.abs(buf[i]) > peak) { peak = Math.abs(buf[i]); where = i; }
        }
        return { track: t, score: peak / (step + 1e-9), where: from + where };
    }).sort((x, y) => y.score - x.score)[0];

    async function clickChecks() {
        if (!engine.ok) return;

        /*
            A low and loud track alone: its steps are small, so a cut is seen at once. The song is
            stopped on a given sample, where the track is far from zero.
        */
        const from = 65 * bar;
        const track = mostTonal(project.tracks.filter((t) => t.kind == "audio"), from);
        const quiet = async () => { await sleep(120); };

        track.track.solo = true;
        app.trackChanged(track.track);

        const stopOnPeak = async (fade) => {
            engine.setFade(fade);
            const wait = capture(2.2);
            // It starts in the middle of a clip, which is a jump too
            app.locate(from + 1000);
            app.command("play");
            engine.stopAt(track.where);
            const cap = await wait;
            await quiet();
            const s = steps(cap, [0, 1]), mark = markOf(cap, 0);
            return { s, cap, mark };
        };

        let r = await stopOnPeak(engine.fade);
        const last = Math.abs(r.cap.left[r.mark + F - 1]) / r.s.peak;
        check(r.s.marks == 2 && r.s.ratio <= 1 && silentFrom(r.cap, r.mark + F) && last < 0.02,
            "\"" + track.track.name + "\" started in a clip and stopped on a sample at " + (Math.abs(r.cap.left[r.mark]) / r.s.peak * 100).toFixed(0) + "% of its peak: "
            + "the biggest step of the stop is " + r.s.at.toExponential(2) + ", " + r.s.ratio.toFixed(2) + " of what a fade of " + F
            + " samples allows (the music steps by " + r.s.music.toExponential(2) + "), then silence");

        // The same without the fade, to know that a click would be seen
        r = await stopOnPeak(1 / sr);
        check(r.s.ratio > 5, "without the fade, the same start and stop are a step of " + r.s.at.toExponential(2) + ", " + r.s.ratio.toFixed(0) + " times that: the test sees a click");
        engine.setFade(engine.fade);

        // The loop jumps from the peak back to the middle of a clip
        const loop = project.loop, saved = { start: loop.start, end: loop.end, on: loop.on };
        Object.assign(loop, { start: track.where - Math.round(0.21 * sr), end: track.where, on: true });
        engine.setLoop(loop);
        app.locate(loop.start);
        app.command("play");
        await sleep(100);
        let cap = await capture(1);
        let s = steps(cap, [1]);
        check(s.marks >= 3 && s.ratio <= 1, "the loop jumps " + s.marks + " times in a second: the biggest step there is " + s.ratio.toFixed(2)
            + " of what a fade allows");
        Object.assign(loop, saved);
        engine.setLoop(loop);

        // Mute, and back; then a jump of the song while it plays
        app.locate(from);
        await sleep(200);
        let wait = capture(0.8);
        await sleep(150);
        track.track.mute = true;
        app.trackChanged(track.track);
        await sleep(200);
        track.track.mute = false;
        app.trackChanged(track.track);
        await sleep(150);
        app.locate(from + bar / 3);
        cap = await wait;
        s = steps(cap, [0, 1, 2]);
        check(s.marks == 4 && s.ratio <= 1, "mute, back, and a jump of the song while it plays (" + s.marks + " marks): " + s.ratio.toFixed(2)
            + " of what a fade allows");

        // Everything, stopped at any time
        track.track.solo = false;
        app.trackChanged(track.track);
        app.locate(from);
        await sleep(400);
        wait = capture(0.8);
        await sleep(450);
        app.command("stop");
        cap = await wait;
        s = steps(cap, [0]);
        const mark = markOf(cap, 0);
        check(s.marks == 1 && s.ratio <= 1 && silentFrom(cap, mark + F), "the whole song stopped: a step of " + s.at.toExponential(2) + " at most, "
            + s.ratio.toFixed(2) + " of what a fade allows (the music steps by " + s.music.toExponential(2) + "), then silence");
        await quiet();
    }
    // }}}

    // {{{ Editing, with the mouse and the keys
    async function editChecks() {
        const mouse = (...args) => window.simulateMouse(...args), Edits = DAW.Edits;
        const ax = a.x + T.headerW, ay = a.y + T.rulerH, six = project.beatSamples / 4;
        const key = async (code, held) => {
            // A modifier is a key too: down, the key, up
            if (held) window.simulateKey("down", held);
            window.simulateKey("press", code);
            if (held) window.simulateKey("up", held);
            await sleep(60);
        };
        const CTRL = 17, ALT = 18;
        const drag = async (x0, y0, x1, y1) => {
            mouse("move", x0, y0);
            mouse("down", x0, y0, 1);
            await sleep(40);
            for (let i = 1; i <= 6; i++) {
                mouse("move", x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * i / 6);
                await sleep(25);
            }
            mouse("up", x1, y1, 1);
            await sleep(80);
        };
        const total = () => project.tracks.reduce((n, t) => n + t.clips.length, 0);
        const sorted = () => project.tracks.every((t) => t.clips.every((c, i) => c.track == t && (i == 0 || t.clips[i - 1].start <= c.start)));

        a.setView(60 * bar, 600, 0);
        a.select(null, false);
        await sleep(200);
        check(a.snapUnit() == six, "at 600 samples per pixel the grid is in sixteenths (" + a.snapUnit() + " samples)");

        // A clip with room around it, on a track whose next row is a track of the same kind
        let row = null, clip = null;
        for (let r = 1; r < project.rows.length - 1 && !clip; r++) {
            row = project.rows[r];
            const y = row.y - a.scrollY, next = project.rows[r + 1].track;
            if (y < 10 || y + 2 * row.h > a.ch - 10 || row.track.kind != "audio" || next.kind != "audio" || row.lane || project.rows[r + 1].lane) continue;
            clip = row.track.clips.find((c) => a.xOf(c.start) > 150 && a.xOf(c.end) < a.cw - 250 && c.length / a.spp > 60
                && c.start % six == 0 && c.end % six == 0) || null;
        }
        check(!!clip, "a clip to edit is in view");
        if (!clip) return;

        const before = { start: clip.start, length: clip.length, offset: clip.offset, track: clip.track };
        const cx = () => ax + (a.xOf(clip.start) + a.xOf(clip.end)) / 2, cy = () => ay + project.rows[clip.track.row].y - a.scrollY + row.h / 2 + 4;
        const same = () => clip.start == before.start && clip.length == before.length && clip.offset == before.offset && clip.track == before.track;
        const undone = app.history.done.length;

        // Move: 28 pixels are 16800 samples, the clip goes to the third sixteenth (16875)
        await drag(cx(), cy(), cx() + 28, cy());
        check(clip.start == before.start + 3 * six && clip.track == before.track && app.history.done.length == undone + 1 && sorted(),
            "dragged by 28 pixels, \"" + clip.name + "\" moves by 3 sixteenths (" + (clip.start - before.start) + " samples)");
        await key(90, CTRL);
        check(same(), "ctrl+Z puts it back");
        await key(89, CTRL);
        check(clip.start == before.start + 3 * six, "ctrl+Y moves it again");
        await key(90, CTRL);

        // To the next track
        await drag(cx(), cy(), cx(), cy() + row.h);
        check(clip.track == project.rows[before.track.row + 1].track && clip.start == before.start && sorted(),
            "dragged down by a row, it goes to \"" + clip.track.name + "\"");
        await key(90, CTRL);
        check(same(), "and comes back");

        // Without the snap, to the sample
        await key(74);
        await drag(cx(), cy(), cx() + 28, cy());
        check(!app.snap && clip.start == before.start + Math.round(28 * a.spp), "without the snap (J) it moves by " + (clip.start - before.start) + " samples");
        await key(90, CTRL);
        await key(74);

        // Its ends
        let x = ax + a.xOf(clip.end) - 2;
        await drag(x, cy(), x - 19, cy());
        check(clip.length == before.length - 2 * six && clip.start == before.start, "its end dragged by -19 pixels: 2 sixteenths shorter");
        await key(90, CTRL);
        x = ax + a.xOf(clip.start) + 2;
        await drag(x, cy(), x + 10, cy());
        check(clip.start == before.start + six && clip.offset == before.offset + six && clip.end == before.start + before.length,
            "its start dragged by 10 pixels: it starts a sixteenth later, in its sound too");
        await key(90, CTRL);
        check(same() && app.history.done.length == undone, "all undone: the clip is as it was");

        // A copy (alt), a duplicate (ctrl+D), delete
        window.simulateKey("down", ALT);
        await drag(cx(), cy(), cx() + 75, cy());
        window.simulateKey("up", ALT);
        await sleep(60);
        let twin = Array.from(a.selection)[0];
        check(total() == 2001 && project.clipCount == 2001 && same() && twin && twin != clip && twin.start == before.start + 8 * six && twin.source == clip.source,
            "dragged with alt, a copy goes 8 sixteenths later and is selected");
        await key(68, CTRL);
        const second = Array.from(a.selection)[0];
        check(total() == 2002 && second.start == twin.end, "ctrl+D puts another one right after it");
        await key(46);
        check(total() == 2001 && a.selection.size == 0, "delete removes it");
        await key(90, CTRL);
        await key(90, CTRL);
        await key(90, CTRL);
        check(total() == 2000 && project.clipCount == 2000 && same(), "three undos: 2000 clips again");

        // The tools: 3 cuts, 7 mutes, 5 erases, 1 selects
        await key(51);
        mouse("click", cx(), cy());
        await sleep(120);
        const right = clip.track.clips[clip.track.clips.indexOf(clip) + 1];
        check(app.tool == "split" && total() == 2001 && clip.length + right.length == before.length && right.start == clip.end
            && right.offset == clip.offset + clip.length && clip.end % six == 0,
            "the split tool cuts it on the grid: " + clip.length + " and " + right.length + " samples");
        await key(55);
        mouse("click", cx(), cy());
        await sleep(120);
        check(clip.muted && !right.muted, "the mute tool mutes the left part");
        await key(53);
        mouse("click", cx(), cy());
        await sleep(120);
        check(total() == 2000 && clip.track.clips.indexOf(clip) == -1, "the erase tool removes it");
        await key(49);
        for (let i = 0; i < 3; i++) await key(90, CTRL);
        check(app.tool == "select" && total() == 2000 && same() && !clip.muted, "three undos: one clip again, heard");

        // A rectangle from an empty place: what it touches, counted apart
        let from = null;
        for (let y = 20; y < a.ch - 200 && !from; y += 23) {
            for (let px = 40; px < a.cw - 500 && !from; px += 37) {
                const h = a.hit(ax + px, ay + y);
                if (h && h.track && h.track.kind != "folder" && !h.lane && !h.clip) from = { x: px, y };
            }
        }
        check(!!from, "an empty place is in view");
        if (from) {
            const to = { x: from.x + 420, y: from.y + 170 };
            await drag(ax + from.x, ay + from.y, ax + to.x, ay + to.y);
            let touched = 0;
            const p0 = a.posAt(from.x), p1 = a.posAt(to.x), y0 = from.y + a.scrollY, y1 = to.y + a.scrollY;
            for (const r of project.rows) {
                if (r.track.kind == "folder" || r.lane || r.y >= y1 || r.y + r.h <= y0) continue;
                for (const c of r.track.clips) if (c.start < p1 && c.end > p0) touched++;
            }
            check(touched > 3 && a.selection.size == touched, "a rectangle of 420 by 170 pixels selects the " + touched + " clips it touches");
            await shot("selection");
            if (flag("shots")) {
                // The selection held by the mouse, and the rectangle while it's drawn
                const c = Array.from(a.selection)[0], hx = ax + (a.xOf(c.start) + a.xOf(c.end)) / 2, hy = ay + project.rows[c.track.row].y - a.scrollY + 30;
                mouse("down", hx, hy, 1);
                mouse("move", hx + 90, hy + 46);
                await shot("drag");
                window.simulateKey("press", 27);
                mouse("up", hx + 90, hy + 46, 1);
                await sleep(60);
                mouse("down", ax + from.x, ay + from.y, 1);
                mouse("move", ax + from.x + 300, ay + from.y + 120);
                await shot("band");
                mouse("up", ax + from.x + 300, ay + from.y + 120, 1);
                await sleep(60);
                await drag(ax + from.x, ay + from.y, ax + to.x, ay + to.y);
            }

            // All of them at once
            const starts = new Map(Array.from(a.selection).map((c) => [c, c.start]));
            await key(39, CTRL);
            check(Array.from(a.selection).every((c) => c.start == starts.get(c) + six) && sorted(), "ctrl+right moves them all by a sixteenth");
            await key(46);
            check(total() == 2000 - touched && a.selection.size == 0, "delete removes them");
            await key(90, CTRL);
            await key(90, CTRL);
            check(total() == 2000 && Array.from(starts).every(([c, s]) => c.start == s && c.track.clips.indexOf(c) != -1), "two undos: all back where they were");
        }

        await key(65, CTRL);
        check(a.selection.size == 2000, "ctrl+A selects the 2000 clips");
        await key(27);
        check(a.selection.size == 0, "escape selects nothing");

        // The loop, in the top row of the ruler
        const loop = project.loop, saved = [loop.start, loop.end, loop.on];
        await drag(ax + 100, a.y + 6, ax + 400, a.y + 6);
        check(loop.start == a.snap(a.posAt(100)) && loop.end == a.snap(a.posAt(400)) && loop.on,
            "a drag in the top of the ruler sets the loop: bars " + (loop.start / bar + 1).toFixed(2) + " to " + (loop.end / bar + 1).toFixed(2));
        mouse("click", ax + 250, a.y + 6);
        await sleep(120);
        check(!loop.on, "a click on it puts it off");
        await key(90, CTRL);
        await key(90, CTRL);
        check(loop.start == saved[0] && loop.end == saved[1] && loop.on == saved[2], "two undos: the loop is as it was");

        // A marker
        const markers = project.markers.length;
        app.locate(62 * bar);
        await key(45);
        check(project.markers.length == markers + 1 && project.markers.some((m) => m.pos == 62 * bar), "insert adds a marker at the playhead");
        await key(90, CTRL);
        check(project.markers.length == markers, "undone");

        // What the engine plays after edits: clips moved over each other on a track, against the same sum made here
        const kick = project.tracks.find((t) => t.name == "Kick"), from2 = 65 * bar, to2 = from2 + bar / 2;
        const moved = kick.clips.filter((c) => c.start >= from2 - 2 * bar && c.start < to2).slice(0, 2);
        app.commit(Edits.move(project, [moved[0]], 3 * six, 0, false));
        app.commit(Edits.trim(project, [moved[1] || moved[0]], "start", 2 * six));
        const want = expected(kick, from2, to2);
        kick.solo = true;
        app.trackChanged(kick);
        let wait = measure(from2, to2);
        app.locate(from2 - 9600);
        app.command("play");
        let got = await wait;
        let off = Math.abs(got.left - want.left) / want.left;
        check(off < 1e-4, "after a move and a resize on \"Kick\", the engine plays what the project says (off by " + off.toExponential(1) + ")");

        // An edit while it plays: no click, and the new clips are the ones heard
        wait = capture(0.6);
        await sleep(200);
        app.undo();
        await sleep(100);
        app.undo();
        const cap = await wait, s = steps(cap, [2]);
        check(s.marks == 2 && s.ratio <= 1, "two undos while it plays: " + s.ratio.toFixed(2) + " of what a fade allows");
        // The next place where the track plays, far enough for the song not to be there yet
        let later = 3;
        while (later < 12 && expected(kick, from2 + later * bar, to2 + later * bar).left < 1e-3) later++;
        const again = expected(kick, from2 + later * bar, to2 + later * bar);
        app.locate(from2 + later * bar - 9600);
        got = await measure(from2 + later * bar, to2 + later * bar);
        off = Math.abs(got.left - again.left) / again.left;
        check(off < 1e-4, "and what follows is the project as it was (off by " + off.toExponential(1) + ")");
        app.command("stop");
        kick.solo = false;
        app.trackChanged(kick);
        check(app.history.done.length == undone && total() == 2000, "the project is the one of the start: " + app.history.undone.length + " edits can be done again");

        // {{{ Automation lanes
        a.setView(60 * bar, 600, 0);
        await sleep(200);
        const laneRow = project.rows.find((r) => r.lane), auto = laneRow.track.automation, original = auto.points;
        const laneY = ay + laneRow.y - a.scrollY;
        check(laneRow.y - a.scrollY + laneRow.h < a.ch && original.length > 4, "the automation lane of \"" + laneRow.track.name + "\" is in view, with "
            + original.length + " points");

        // A click makes a point, on the grid and at the height of the mouse
        mouse("click", ax + 300, laneY + 12);
        await sleep(120);
        let made = auto.points.find((p) => p[0] == a.snap(a.posAt(300)));
        check(auto.points.length == original.length + 1 && made && Math.abs(made[1] - a.autoValueAt(12, laneRow.h)) < 0.002,
            "a click in the lane makes a point at bar " + (made ? (made[0] / bar + 1).toFixed(3) + ", value " + made[1] : "?"));
        // Dragged: 19 pixels are 2 sixteenths, 14 pixels down are 14 / (h - 9) of the range
        await drag(ax + 300, laneY + 12, ax + 319, laneY + 26);
        const dragged = made && auto.points.find((p) => p[0] == made[0] + 2 * six);
        check(auto.points.length == original.length + 1 && dragged && Math.abs(dragged[1] - a.autoValueAt(26, laneRow.h)) < 0.002,
            "dragged, it goes 2 sixteenths later and down to " + (dragged ? dragged[1] : "?"));
        await key(53);
        mouse("click", ax + 319, laneY + 26);
        await sleep(120);
        check(auto.points.length == original.length, "the erase tool removes it");
        await key(49);
        for (let i = 0; i < 3; i++) await key(90, CTRL);
        check(auto.points === original, "three undos: the points of the start");
        for (let i = 0; i < 3; i++) await key(89, CTRL);
        check(auto.points.length == original.length && auto.points !== original, "three redos: made, moved and removed again");
        for (let i = 0; i < 3; i++) await key(90, CTRL);

        // The A button of a track opens its lane
        const kickRow = project.rows[kick.row], rowsBefore = project.rows.length;
        const bx = a.x + 8 + kick.depth * 12 + 75, by = ay + kickRow.y - a.scrollY + kickRow.h - 10;
        mouse("click", bx, by);
        await sleep(120);
        check(project.rows.length == rowsBefore + 1 && project.rows[kick.row + 1].lane == "volume", "the A button of \"Kick\" opens its automation lane");
        mouse("click", bx, by);
        await sleep(120);
        check(project.rows.length == rowsBefore, "and closes it");

        // What the engine plays: an automated track through the dip before the drop, against the same sum made here
        const dipFrom = 63.5 * bar, dipTo = 64.5 * bar;
        const automated = project.tracks.find((t) => t.kind == "audio" && t.automation && t.automation.points.length && expected(t, dipFrom, dipTo).left > 1e-5);
        const points = automated.automation.points, flat = points.map((p) => [p[0], 0.75]);
        const wantAuto = expected(automated, dipFrom, dipTo);
        automated.automation.points = flat;
        const wantFlat = expected(automated, dipFrom, dipTo);
        automated.automation.points = points;
        automated.solo = true;
        app.trackChanged(automated);
        wait = measure(dipFrom, dipTo);
        app.locate(dipFrom - 9600);
        app.command("play");
        got = await wait;
        off = Math.abs(got.left - wantAuto.left) / wantAuto.left;
        check(off < 1e-4 && Math.abs(wantFlat.left / wantAuto.left - 1) > 0.2, "\"" + automated.name + "\" through the dip of its automation: "
            + (10 * Math.log10(got.left / wantFlat.left)).toFixed(2) + " dB from what it gives without, as computed here (off by " + off.toExponential(1) + ")");

        app.command("stop");
        automated.solo = false;
        app.trackChanged(automated);

        /*
            The curve of a low track replaced while it plays, by one that is almost silence, and
            back: its gain goes from one to the other in a fade. Without the fade it's a step.
        */
        const low = mostTonal(project.tracks.filter((t) => t.kind == "audio" && t.automation && t.automation.points.length), 66 * bar).track;
        const curve = low.automation.points, quiet = curve.map((p) => [p[0], 0.2]);
        low.solo = true;
        app.trackChanged(low);
        const replaced = async (fade) => {
            engine.setFade(fade);
            app.locate(66 * bar);
            app.command("play");
            await sleep(250);
            // Six times: whatever the sound is doing when each change comes, some come on a loud sample
            const wait = capture(0.9);
            await sleep(100);
            for (let i = 0; i < 6; i++) {
                app.commit(Edits.automation(low, quiet, "Automation"));
                await sleep(50);
                app.undo();
                await sleep(50);
            }
            const s = steps(await wait, [2]);
            app.command("stop");
            await sleep(120);
            return s;
        };
        let s2 = await replaced(engine.fade);
        check(s2.marks == 12 && s2.peak > 0.005 && s2.ratio <= 1, "the automation of \"" + low.name + "\" replaced while it plays and put back, 6 times: "
            + s2.ratio.toFixed(2) + " of what a fade allows");
        s2 = await replaced(1 / sr);
        check(s2.ratio > 2, "without the fade it's a step " + s2.ratio.toFixed(0) + " times that: the test sees it");
        engine.setFade(engine.fade);
        low.solo = false;
        app.trackChanged(low);
        check(low.automation.points === curve, "its curve is the one of the start");
        check(automated.automation.points === points && app.history.done.length == undone, "the project is the one of the start");
        // }}}

        for (let i = 0; i < 40 && app.sounding; i++) await sleep(100);
        // The keys of the system count again a second after the last simulated one
        await sleep(300);
    }
    // }}}

    // {{{ The mouse, as the user has it. The keys aren't simulated: the modifiers are set here
    async function mouseChecks() {
        const mouse = (...args) => window.simulateMouse(...args);
        const ax = a.x + T.headerW, ay = a.y + T.rulerH, mx = ax + 500, my = ay + 300;

        a.setView(60 * bar, 600, 0);
        await sleep(300);

        mouse("wheel", mx, my, 0, 120);
        await sleep(500);
        check(a.scrollY > 60, "the wheel scrolls through the tracks (" + a.scrollY.toFixed(0) + " pixels down)");

        let start = a.viewStart;
        mouse("wheel", mx, my, 120, 0);
        await sleep(500);
        check(a.viewStart > start, "a horizontal wheel scrolls in time (" + ((a.viewStart - start) / a.spp).toFixed(0) + " pixels)");

        start = a.viewStart;
        app.mods.shift = true;
        mouse("wheel", mx, my, 0, 120);
        await sleep(500);
        app.mods.shift = false;
        check(a.viewStart > start, "shift and the wheel scroll in time (" + ((a.viewStart - start) / a.spp).toFixed(0) + " pixels)");

        // Zoom in: what is under the mouse stays under it
        const under = a.posAt(500), spp = a.spp;
        app.mods.ctrl = true;
        mouse("wheel", mx, my, 0, -360);
        await sleep(700);
        app.mods.ctrl = false;
        check(a.spp < spp * 0.7 && Math.abs(a.posAt(500) - under) < 1.5 * a.spp, "ctrl and the wheel zoom on the mouse: from " + spp.toFixed(0)
            + " to " + a.spp.toFixed(0) + " samples per pixel, " + (Math.abs(a.posAt(500) - under) / a.spp).toFixed(2) + " pixels away");

        // The ruler: the playhead goes where the mouse is pressed, and follows it
        const ry = a.y + 26;
        mouse("move", ax + 200, ry);
        mouse("down", ax + 200, ry, 1);
        await sleep(120);
        const pressed = app.pos;
        check(Math.abs(app.pos - a.posAt(200)) < a.spp, "a press on the ruler puts the playhead there (bar " + (app.pos / bar + 1).toFixed(2) + ")");
        for (let x = 220; x <= 640; x += 60) {
            mouse("move", ax + x, ry);
            await sleep(30);
        }
        mouse("up", ax + 640, ry, 1);
        await sleep(120);
        check(Math.abs(app.pos - a.posAt(640)) < a.spp && app.pos > pressed, "dragged, it follows (bar " + (app.pos / bar + 1).toFixed(2) + ")");
        mouse("move", ax + 700, ry);
        await sleep(120);
        check(Math.abs(app.pos - a.posAt(640)) < a.spp, "released, it stays");

        // A clip
        let found = null;
        for (const row of project.rows) {
            const y = row.y - a.scrollY;
            if (y < 10 || y + row.h > a.ch - 10 || row.track.kind == "folder" || row.lane) continue;
            found = row.track.clips.find((c) => a.xOf(c.start) > 20 && a.xOf(c.end) < a.cw - 20 && (c.end - c.start) / a.spp > 12);
            if (found) {
                found = { clip: found, x: ax + (a.xOf(found.start) + a.xOf(found.end)) / 2, y: ay + y + row.h / 2, row };
                break;
            }
        }
        check(!!found, "a clip is in view");
        if (found) {
            mouse("click", found.x, found.y);
            await sleep(150);
            check(found.clip.selected && a.selection.size == 1, "a click selects \"" + found.clip.name + "\"");

            // The mute button of its track
            const track = found.row.track, hx = a.x + 8 + track.depth * 12 + 9, hy = ay + found.row.y - a.scrollY + found.row.h - 10;
            mouse("click", hx, hy);
            await sleep(150);
            check(track.mute, "a click on M mutes \"" + track.name + "\"");
            mouse("click", hx, hy);
            await sleep(150);
            check(!track.mute, "and another one brings it back");
        }

        // The transport
        const play = app.transport.buttons.find((b) => b.name == "play"), stop = app.transport.buttons.find((b) => b.name == "stop");
        mouse("click", play.x + play.w / 2, play.y + play.h / 2);
        await sleep(400);
        const moved = app.pos;
        check(app.playing, "a click on play starts the song");
        mouse("click", stop.x + stop.w / 2, stop.y + stop.h / 2);
        await sleep(200);
        check(!app.playing && moved > a.posAt(640), "a click on stop stops it, " + ((moved - a.posAt(640)) / sr * 1000).toFixed(0) + " ms later");
        // The meters fall, then nothing moves
        for (let i = 0; i < 40 && app.sounding; i++) await sleep(100);
        await sleep(300);
    }
    // }}}

    const lanes = project.rows.filter((r) => r.lane).length;
    check(project.rows.length - lanes == 64, "64 tracks and folders (" + (project.rows.length - lanes) + "), " + project.channels + " tracks that sound, "
        + lanes + " automation lanes open");
    check(project.clipCount == 2000, "2000 clips (" + project.clipCount + ")");
    log("project made in " + app.times.project.toFixed(0) + " ms, peaks in " + app.times.peaks.toFixed(0) + " ms, textures in "
        + app.times.gpu.toFixed(0) + " ms; " + (project.sources.reduce((n, s) => n + s.length, 0) / 1e6).toFixed(2) + " million samples in "
        + project.sources.length + " sources");

    // The waveform at three scales: peaks, samples joined by lines, samples as dots
    for (const [what, spp, lo, hi] of [["peaks", 800, 0.05, 0.9], ["samples", 1.5, 0.004, 0.5], ["dots", 1 / 16, 0.004, 0.5]]) {
        a.setView(kick.start + 30000 - a.cw * 0.5 * spp, spp, project.rows.find((r) => r.track == kick.track).y - 100);
        a.update();
        const share = inked(kick);
        check(share > lo && share < hi, "waveform drawn from the " + what + " at " + spp + " samples per pixel: " + (share * 100).toFixed(1) + "% of the clip");
    }

    // {{{ The mixer: sends, inserts, the master, by numbers
    async function mixChecks() {
        if (!engine.ok) return;
        const from = 66 * bar, to = from + 24000, g = engine.masterGain;
        const dB = (ratio) => (10 * Math.log10(ratio)).toFixed(1) + " dB";
        // What the master and the buses get between two positions, from a little before
        const run = async () => {
            const wait = measure(from, to);
            app.locate(from - 9600);
            app.command("play");
            const got = await wait;
            app.command("stop");
            await sleep(150);
            return got;
        };
        const audio = project.tracks.filter((t) => t.kind == "audio");
        const track = audio.find((t) => t.name == "Sub" && expected(t, from, to).left > 1e-6) || mostTonal(audio, from).track;
        track.solo = true;
        app.trackChanged(track);
        const dry = await run();

        // Sends: after the fader, a level of 1 is the level of the track in the master
        track.sends[0] = 1;
        track.sends[1] = 0.5;
        app.trackChanged(track);
        const sent = await run();
        const a = sent.sendA * g * g / sent.left, b = sent.sendB * g * g / sent.left;
        check(dry.sendA == 0 && dry.sendB == 0 && Math.abs(a - 1) < 1e-5 && Math.abs(b - 1 / 16) < 1e-5 && Math.abs(sent.left / dry.left - 1) < 1e-6,
            "\"" + track.name + "\" sent to the two buses: " + dB(a) + " of its level with the send at 1, " + dB(b) + " at one half, nothing before");

        // Through the reverb of the first bus: it still rings when the song has stopped
        if (engine.fx) {
            const scope = new Float32Array(1024);
            const ringing = async () => {
                app.locate(from);
                app.command("play");
                await sleep(500);
                app.command("stop");
                await sleep(250);
                engine.fx.analyser.getScope(scope, 0, false);
                let sum = 0;
                for (const v of scope) sum += v * v;
                return Math.sqrt(sum / scope.length);
            };
            const tail = await ringing();
            track.sends[0] = track.sends[1] = 0;
            app.trackChanged(track);
            await sleep(3500);
            const none = await ringing();
            check(tail > 1e-5 && none < tail / 100, "a quarter of a second after the stop the output still has the reverb of the send: "
                + (20 * Math.log10(tail)).toFixed(1) + " dBFS, against " + (none > 0 ? (20 * Math.log10(none)).toFixed(1) + " dBFS" : "silence") + " without the send");
        } else {
            console.log("selftest: no native effects in this build, the sends go nowhere");
        }
        track.sends[0] = track.sends[1] = 0;
        app.trackChanged(track);

        // Inserts, one at a time
        const insert = async (type, amount) => {
            for (const fx of track.inserts) {
                fx.on = fx.type == type;
                if (fx.on) fx.amount = amount;
            }
            app.trackChanged(track);
            return run();
        };
        const open = await insert("filter", 0), cut = await insert("filter", 1);
        check(Math.abs(open.left / dry.left - 1) < 0.25 && cut.left < dry.left / 10, "the low cut on \"" + track.name + "\": " + dB(open.left / dry.left)
            + " at 20 Hz, " + dB(cut.left / dry.left) + " at 2 kHz");
        const squeezed = await insert("comp", 1);
        check(squeezed.left < dry.left * 0.7, "its compressor with the threshold at -40 dB: " + dB(squeezed.left / dry.left));
        const driven = await insert("drive", 1);
        check(driven.left != dry.left && isFinite(driven.left), "its saturation with 24 dB of drive: " + dB(driven.left / dry.left));
        const off = await insert("", 0);
        check(off.left == dry.left, "the inserts off, the track gives exactly what it gave");

        // An insert put on and off while it plays is a fade too
        const toggled = async (fade) => {
            engine.setFade(fade);
            track.inserts[0].amount = 1;
            app.locate(from);
            app.command("play");
            await sleep(250);
            const wait = capture(0.9);
            await sleep(100);
            for (let i = 0; i < 12; i++) {
                track.inserts[0].on = !track.inserts[0].on;
                app.trackChanged(track);
                await sleep(50);
            }
            const s = steps(await wait, [2]);
            app.command("stop");
            await sleep(120);
            return s;
        };
        let s = await toggled(engine.fade);
        check(s.marks == 12 && s.peak > 0.005 && s.ratio <= 1, "the low cut put on and off 6 times while it plays: " + s.ratio.toFixed(2) + " of what a fade allows");
        s = await toggled(1 / sr);
        check(s.ratio > 2, "without the fade it's a step " + s.ratio.toFixed(0) + " times that: the test sees it");
        engine.setFade(engine.fade);

        // The fader of the master
        engine.setMaster(g / 2);
        const half = await run();
        engine.setMaster(g);
        check(Math.abs(half.left / dry.left - 0.25) < 1e-6, "the master 6 dB down: " + dB(half.left / dry.left));

        // The levels the mixer shows: only the track that is alone has one
        app.locate(from);
        app.command("play");
        await sleep(300);
        const levels = Array.from(engine.levels), mine = track.channel * 4;
        const others = levels.filter((v, i) => (i < mine || i >= mine + 4) && v > -190).length;
        check(levels[mine] > -60 && levels[mine + 2] > -70 && levels[mine + 2] <= levels[mine] && others == 0, "the meter of \"" + track.name + "\" alone: peak "
            + levels[mine].toFixed(1) + " dBFS, RMS " + levels[mine + 2].toFixed(1) + ", and " + others + " other levels");
        const out = engine.analysis;
        if (out) {
            check(out.peak > -80 && out.peak < 0 && isFinite(out.lufsM), "the output, after the effects of the master: peak " + out.peak.toFixed(1)
                + " dBFS, " + out.lufsM.toFixed(1) + " LUFS momentary, compressor " + engine.fx.compressor.meter("reduction").toFixed(2)
                + " dB, limiter " + engine.fx.limiter.meter("reduction").toFixed(2) + " dB");
        }
        app.command("stop");
        track.solo = false;
        app.trackChanged(track);
        // Until the meters are down: what follows measures the frames at rest
        await sleep(200);
        for (let i = 0; i < 40 && app.sounding; i++) await sleep(100);
    }
    // }}}

    await audioChecks();
    await clickChecks();
    await mouseChecks();
    await editChecks();
    await mixChecks();

    app.driver = (now, dt) => {
        if (index < 0 || now - started >= phases[index].seconds * 1000) {
            waiting = false;
            if (!next(now)) {
                log(failed ? failed + " FAILED" : "all passed");
                app.driver = null;
                setTimeout(() => window.quit(), 100);
                return false;
            }
        }
        const p = phases[index];
        if (p.step) p.step((now - started) / (p.seconds * 1000), dt);
        most = Math.max(most, a.stats.instances);
        if (++calls % 300 == 0) collect();
        if (app.playing && p.still && now - started > 300) {
            // The step of the playhead against the one of the clock
            const pos = engine.position(now);
            if (jitter.last >= 0) {
                const step = (pos - jitter.last) / sr * 1000;
                if (step < 0) jitter.back++;
                jitter.max = Math.max(jitter.max, Math.abs(step - (now - jitter.at)));
            }
            jitter.last = pos;
            jitter.at = now;
        }
        // At rest nothing asks for a frame: a timer ends the phase
        if (p.target == 0) {
            if (!waiting) setTimeout(() => app.requestFrame(), p.seconds * 1000 + 20);
            waiting = true;
            return false;
        }
        return true;
    };
    app.requestFrame();
}
// }}}

window.addEventListener("ready", function() {
    const app = DAW.app = new App();

    if (flag("selftest")) {
        // Let the window settle first
        setTimeout(() => selftest(app), 600);
    } else if (option("seconds", null)) {
        setTimeout(() => window.quit(), parseFloat(option("seconds")) * 1000);
    }

    // --bar=65.5 --spp=2 --track=20 : the view to start with (samples per pixel, first row)
    if (option("bar", null) || option("spp", null)) {
        const a = app.arrange, spp = parseFloat(option("spp", a.spp)), row = parseInt(option("track", "0"), 10);
        a.setView((parseFloat(option("bar", "1")) - 1) * app.project.barSamples, spp, app.project.rows[Math.min(row, 63)].y);
    }
    // --play : the song starts by itself, at the left of the view
    if (flag("play")) {
        app.follow = false;
        app.locate(app.arrange.viewStart);
        app.command("play");
    }
});

})();
