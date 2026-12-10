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
        const w = window.innerWidth, h = window.innerHeight;
        this.background.left = 0; this.background.top = 0;
        this.background.width = w; this.background.height = h;
        this.background.clear();
        const ctx = this.background.getContext("2d");
        ctx.fillStyle = T.css(T.bg);
        ctx.fillRect(0, 0, w, h);

        this.transport.layout(0, 0, w);
        this.arrange.layout(0, T.transportH, w, h - T.transportH);
    }

    listen() {
        const mods = (e) => {
            this.mods.ctrl = !!(e.ctrlKey || e.metaKey);
            this.mods.shift = !!e.shiftKey;
            this.mods.alt = !!e.altKey;
        };

        window.addEventListener("resize", () => this.layout());
        window.on("mousedown", (e) => {
            if (!this.transport.mouseDown(e)) this.arrange.mouseDown(e, this.mods);
        });
        window.on("mousemove", (e) => this.arrange.mouseMove(e));
        window.on("mouseup", (e) => this.arrange.mouseUp(e));
        window.on("wheel", (e) => this.arrange.wheel(e, this.mods));
        window.on("keyup", mods);
        window.on("keydown", (e) => {
            mods(e);
            switch (e.keyCode) {
                case 32: this.command(this.playing ? "stop" : "play"); break;
                // G and H zoom out and in, as in Cubase
                case 71: this.arrange.zoomBy(1.6, this.arrange.cw / 2); break;
                case 72: this.arrange.zoomBy(1 / 1.6, this.arrange.cw / 2); break;
                case 36: this.locate(0); this.arrange.setView(0); break;
                case 76: this.command("loop"); break;
                case 70: this.follow = !this.follow; break;
            }
        });
    }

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
            this.project.loop.on = !this.project.loop.on;
            this.engine.setLoop(this.project.loop);
            this.arrange.invalidate(DAW.Arrange.CONTENT | DAW.Arrange.RULER);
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
    const log = (s) => console.log("selftest: " + s);
    const budget = 1000 / 165;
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
        const pixels = new Uint8Array(w * h * 4);
        gl.readPixels(x0, a.ch - y0 - h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const body = clip.track.color.map((c) => c * 0.34 * 255);
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] + pixels[i + 1] + pixels[i + 2] > body[0] + body[1] + body[2] + 60) count++;
        }
        return count / (w * h);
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
    phase("all the song in view, all the tracks", 2, 3, () => {
        project.tracks.forEach((t) => { t.height = t.kind == "folder" ? 12 : 13; });
        project.layout({ track: T.trackH, folder: T.folderH });
        a.setView(0, a.maxSpp, 0);
        a.invalidate();
    }, (t, dt) => {
        a.setView(a.viewStart + dt * 300 * a.spp * Math.sin(t * 20));
        a.invalidate(DAW.Arrange.CONTENT);
    });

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
        const share = percentile(area, 0.5) / (window.innerWidth * window.innerHeight);
        log(p.name + ": " + records.length + " frames, " + drawn + " drawn (" + fps.toFixed(0) + " per second, " + partial + " partly, "
            + (share * 100).toFixed(1) + "% of the window at the median), "
            + "CPU median " + percentile(cpu, 0.5).toFixed(2) + " ms, 99% " + percentile(cpu, 0.99).toFixed(2) + ", max " + (cpu[cpu.length - 1] || 0).toFixed(2)
            + " (js " + percentile(js, 0.5).toFixed(2) + "), GPU median " + percentile(gpu, 0.5).toFixed(2) + " ms, "
            + over + " over " + budget.toFixed(2) + " ms; " + most + " rectangles at most");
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

    async function clickChecks() {
        if (!engine.ok) return;

        /*
            A low and loud track alone: its steps are small, so a cut is seen at once. The song is
            stopped on a given sample, where the track is far from zero.
        */
        const from = 65 * bar;
        const track = project.tracks.filter((t) => t.kind == "audio").map((t) => {
            const buf = samplesOf(t, from, from + bar);
            let step = 0, peak = 0, where = 0;
            for (let i = 1; i < buf.length; i++) {
                step = Math.max(step, Math.abs(buf[i] - buf[i - 1]));
                if (i > bar / 2 && Math.abs(buf[i]) > peak) { peak = Math.abs(buf[i]); where = i; }
            }
            return { track: t, score: peak / (step + 1e-9), where: from + where };
        }).sort((x, y) => y.score - x.score)[0];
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
            if (y < 10 || y + row.h > a.ch - 10 || row.track.kind == "folder") continue;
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

    check(project.rows.length == 64, "64 rows (" + project.rows.length + "), " + project.channels + " tracks that sound");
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

    await audioChecks();
    await clickChecks();
    await mouseChecks();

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
