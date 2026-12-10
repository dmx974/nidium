/*
    The arrange view: rulers (bars and time), track headers, and the lanes with their clips.

    It's made of a few canvases, each repainted only when what it shows changes:

      content   WebGL (arrange-gl.js): lanes, grid, clips, waveforms, notes     view or project changes
      names     2D, recorded: the names of the clips                            view or project changes
      ruler     2D, recorded: bars, time, markers, loop                         the horizontal view changes
      headers   2D, recorded: the names and the buttons of the tracks           vertical scroll, a track changes
      playhead  a line of 1 pixel, moved by a transformation                    never repainted

    While the song plays only the playhead moves: a frame then draws two columns of pixels.
    The view is a position in samples (a double) and a number of samples per pixel; what is given to
    the GPU is relative to the left of the view, so it stays exact at any zoom.
*/
(function() {

const DAW = window.DAW = window.DAW || {};
const T = DAW.theme;

const CONTENT = 1, RULER = 2, HEADERS = 4, ALL = 7;

function layer(parent, surface) {
    const canvas = new Canvas(1, 1);
    canvas.position = "relative";
    if (!surface) canvas.ownSurface = false;
    parent.add(canvas);
    return canvas;
}

function place(canvas, x, y, w, h) {
    canvas.left = x;
    canvas.top = y;
    canvas.width = Math.max(1, w);
    canvas.height = Math.max(1, h);
}

const TIME_STEPS = [0.00001, 0.00002, 0.00005, 0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
    1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

class Arrange {
    constructor(app, parent) {
        this.app = app;
        this.project = app.project;

        this.content = layer(parent, true);
        this.gl = new DAW.ArrangeGL(this.content);
        this.gl.setPeaks(app.peaks);
        this.names = layer(parent);
        this.namesCtx = this.names.getContext("2d");
        this.ruler = layer(parent);
        this.rulerCtx = this.ruler.getContext("2d");
        this.headers = layer(parent);
        this.headersCtx = this.headers.getContext("2d");
        this.playhead = layer(parent);
        this.playheadCtx = this.playhead.getContext("2d");
        // The levels of the tracks, at the right of their headers
        this.meters = layer(parent);
        this.metersCtx = this.meters.getContext("2d");
        this.meters.pointerEvents = false;
        this.names.pointerEvents = false;
        this.playhead.pointerEvents = false;

        this.x = this.y = 0;
        this.w = this.h = 1;
        // The lanes
        this.cw = this.ch = 1;

        this.viewStart = 0;
        this.spp = 4096;
        this.scrollY = 0;
        // Where the view goes (wheel, keys): reached in a few frames
        this.target = null;
        this.dirty = ALL;
        this.playPos = 0;
        this.drag = null;
        this.selection = new Set();
        this.nameWidths = new Map();
        this.stats = { instances: 0, clips: 0, names: 0, buildMs: 0, draws: 0 };

        this.project.layout({ track: T.trackH, folder: T.folderH });
    }

    // {{{ Geometry
    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        this.cw = Math.max(1, w - T.headerW);
        this.ch = Math.max(1, h - T.rulerH);

        this.gl.resize(this.cw, this.ch);
        place(this.content, x + T.headerW, y + T.rulerH, this.cw, this.ch);
        place(this.names, x + T.headerW, y + T.rulerH, this.cw, this.ch);
        place(this.ruler, x + T.headerW, y, this.cw, T.rulerH);
        place(this.headers, x, y, T.headerW, h);
        place(this.playhead, x + T.headerW, y + 14, 1, this.ch + T.rulerH - 14);
        place(this.meters, x + T.headerW - 9, y + T.rulerH, 6, this.ch);

        const ctx = this.playheadCtx;
        this.playhead.clear();
        ctx.fillStyle = T.css(T.playhead);
        ctx.fillRect(0, 0, 1, this.ch + T.rulerH);

        this.clampView();
        this.invalidate(ALL);
        this.setPlayhead(this.playPos);
    }

    get maxSpp() { return this.project.length * 1.04 / this.cw; }
    get minSpp() { return 1 / 32; }
    get viewEnd() { return this.viewStart + this.cw * this.spp; }

    xOf(pos) { return (pos - this.viewStart) / this.spp; }
    posAt(x) { return this.viewStart + x * this.spp; }

    clampView() {
        this.spp = Math.max(this.minSpp, Math.min(this.maxSpp, this.spp));
        this.viewStart = Math.max(0, Math.min(this.project.length * 1.04 - this.cw * this.spp, this.viewStart));
        this.scrollY = Math.max(0, Math.min(this.project.rowsHeight - this.ch + 40, this.scrollY));
    }

    invalidate(what) {
        this.dirty |= what === undefined ? ALL : what;
        this.app.requestFrame();
    }

    // The view at once
    setView(start, spp, scrollY) {
        const before = [this.viewStart, this.spp, this.scrollY];
        this.viewStart = start;
        if (spp !== undefined) this.spp = spp;
        if (scrollY !== undefined) this.scrollY = scrollY;
        this.target = null;
        this.clampView();
        if (before[0] != this.viewStart || before[1] != this.spp) this.invalidate(CONTENT | RULER);
        if (before[2] != this.scrollY) this.invalidate(CONTENT | HEADERS);
        this.setPlayhead(this.playPos);
    }

    // Zooms by |factor| around the pixel |x| of the lanes, smoothly
    zoomBy(factor, x) {
        const t = this.target || (this.target = { spp: this.spp, start: this.viewStart, y: this.scrollY, anchor: null });
        const spp = Math.max(this.minSpp, Math.min(this.maxSpp, t.spp * factor));
        // The sample under |x| stays there
        const pos = t.anchor && t.anchor.x == x ? t.anchor.pos : this.viewStart + x * this.spp;
        t.anchor = { x, pos };
        t.spp = spp;
        t.start = pos - x * spp;
        this.app.requestFrame();
    }

    scrollBy(dx, dy) {
        const t = this.target || (this.target = { spp: this.spp, start: this.viewStart, y: this.scrollY, anchor: null });
        t.anchor = null;
        t.start = Math.max(0, Math.min(this.project.length * 1.04 - this.cw * t.spp, t.start + dx * t.spp));
        t.y = Math.max(0, Math.min(this.project.rowsHeight - this.ch + 40, t.y + dy));
        this.app.requestFrame();
    }

    // A step towards the target; true while it moves
    animate(dt) {
        const t = this.target;
        if (!t) return false;

        const k = 1 - Math.exp(-dt * 22);
        const logSpp = Math.log(this.spp) + (Math.log(t.spp) - Math.log(this.spp)) * k;
        let spp = Math.exp(logSpp), start, y = this.scrollY + (t.y - this.scrollY) * k;

        if (Math.abs(spp - t.spp) < t.spp * 0.002) spp = t.spp;
        if (t.anchor) {
            start = t.anchor.pos - t.anchor.x * spp;
        } else {
            start = this.viewStart + (t.start - this.viewStart) * k;
            if (Math.abs(start - t.start) < spp * 0.25) start = t.start;
        }
        if (Math.abs(y - t.y) < 0.25) y = t.y;

        const done = spp == t.spp && y == t.y && (t.anchor || start == t.start);
        const target = this.target;
        this.setView(start, spp, y);
        this.target = done ? null : target;
        return !done;
    }

    setPlayhead(pos) {
        this.playPos = pos;
        const x = Math.round(this.xOf(pos));
        const visible = x >= 0 && x < this.cw;
        if (visible) this.playhead.translateX = x;
        if (this.playhead.visible != visible) this.playhead.visible = visible;
    }
    // }}}

    // {{{ Drawing
    update() {
        const dirty = this.dirty;
        if (!dirty) return;
        this.dirty = 0;

        const t0 = performance.now();
        if (dirty & CONTENT) this.drawContent();
        if (dirty & RULER) this.drawRuler();
        if (dirty & HEADERS) this.drawHeaders();
        this.stats.buildMs = performance.now() - t0;
    }

    drawContent() {
        const gl = this.gl, project = this.project, rows = project.rows;
        const w = this.cw, h = this.ch, spp = this.spp, start = this.viewStart, end = start + w * spp;
        const { level, tpp, scale } = DAW.Peaks.levelFor(spp);
        const ctx = this.namesCtx, head = T.clipHead;
        let clipCount = 0, nameCount = 0;

        gl.begin();

        // Lanes
        const first = project.rowAt(this.scrollY);
        let last = first;
        for (let r = first; r < rows.length && rows[r].y - this.scrollY < h; r++) {
            const row = rows[r], y = row.y - this.scrollY;
            gl.rect(0, y, w, row.h - 1, row.track.kind == "folder" ? T.laneFolder : (r & 1 ? T.laneAlt : T.lane), 1);
            last = r + 1;
        }

        // Grid: sixteenths, beats, bars, and samples when they are far apart
        const beat = project.beatSamples, bar = project.barSamples;
        const lines = (unit, color, alpha, skip) => {
            if (unit / spp < 9) return;
            for (let i = Math.ceil(start / unit); i * unit < end; i++) {
                if (skip && i % skip == 0) continue;
                gl.rect(Math.round((i * unit - start) / spp), 0, 1, h, color, alpha);
            }
        };
        if (spp < 1 / 8) lines(1, T.gridSub, 0.6, 0);
        lines(beat / 4, T.gridSub, 1, 4);
        lines(beat, T.gridBeat, 1, project.beatsPerBar);
        let barStep = 1;
        while (bar * barStep / spp < 9) barStep *= 2;
        lines(bar * barStep, T.gridBar, barStep > 1 ? 0.6 : 1, 0);

        // The loop
        const loop = project.loop;
        if (loop.end > start && loop.start < end) {
            const x0 = Math.max(-1, (loop.start - start) / spp), x1 = Math.min(w + 1, (loop.end - start) / spp);
            gl.rect(x0, 0, x1 - x0, h, T.loop, loop.on ? 0.09 : 0.035);
        }

        // Clips
        this.names.clear();
        ctx.fontFamily = T.font;
        ctx.fontSize = 10;
        ctx.fillStyle = "rgba(0,0,0,0.85)";

        for (let r = first; r < last; r++) {
            const row = rows[r], track = row.track, y = row.y - this.scrollY;

            if (track.kind == "folder") {
                this.drawFolder(r, y, row.h, start, end);
                continue;
            }

            const clips = track.clips, bodyY = y + 1, bodyH = row.h - 3;
            for (let c = track.firstClipAfter(start); c < clips.length; c++) {
                const clip = clips[c];
                if (clip.start >= end) break;

                const x0 = (clip.start - start) / spp, x1 = (clip.start + clip.length - start) / spp;
                // What is out of the view is cut, so the numbers given to the GPU stay small
                const cx0 = Math.max(x0, -8), cx1 = Math.min(x1, w + 8);
                const cw = Math.max(1, cx1 - cx0 - (x1 - x0 > 3 ? 1 : 0));
                const flags = (clip.selected ? 1 : 0) | (clip.muted || track.mute ? 2 : 0);
                const titled = bodyH > 26 ? head : 0;

                if (clip.source) {
                    const info = clip.source.levels[level];
                    const offset = (clip.offset + (cx0 - x0) * spp) / scale;
                    gl.clip(cx0, bodyY, cw, bodyH, track.color, 1, clip.gain, flags, info.base, offset, info.count, titled);
                } else {
                    gl.clip(cx0, bodyY, cw, bodyH, track.color, 2, 1, flags, 0, 0, 0, titled);
                    this.drawNotes(clip, x0, bodyY + titled, bodyH - titled, track.color);
                }
                clipCount++;

                // Its name, if there is room for a few letters
                if (titled && cx1 - Math.max(cx0, 0) > 30) {
                    const room = cx1 - Math.max(cx0, 0) - 9;
                    let name = clip.name, width = this.nameWidths.get(name);
                    if (width === undefined) {
                        width = ctx.measureText(name).width;
                        this.nameWidths.set(name, width);
                    }
                    if (width > room) name = name.slice(0, Math.max(1, Math.floor(name.length * room / width)));
                    ctx.fillText(name, Math.max(cx0, 0) + 4, bodyY + 10);
                    nameCount++;
                }
            }
        }

        // Markers
        for (const marker of project.markers) {
            if (marker.pos >= start && marker.pos < end) {
                gl.rect(Math.round((marker.pos - start) / spp), 0, 1, h, T.solo, 0.35);
            }
        }

        gl.draw(T.bg, tpp, level);

        this.stats.draws++;
        this.stats.instances = gl.count;
        this.stats.clips = clipCount;
        this.stats.names = nameCount;
    }

    // The clips of the tracks of a folder, as lines in its lane
    drawFolder(index, y, h, start, end) {
        const gl = this.gl, tracks = this.project.tracks, folder = this.project.rows[index].track, spp = this.spp;
        const at = tracks.indexOf(folder);
        let children = 0;
        for (let i = at + 1; i < tracks.length && tracks[i].depth > folder.depth; i++) children++;
        if (!children) return;

        const step = Math.max(1, Math.floor((h - 6) / children)), lineH = Math.max(1, step - 1);
        const stride = Math.ceil(children * step / (h - 6));
        for (let k = 0; k < children; k += stride) {
            const track = tracks[at + 1 + k], clips = track.clips, ly = y + 3 + Math.floor(k / stride) * step;
            if (ly + lineH > y + h - 2) break;
            let runStart = -1, runEnd = -1;
            for (let c = track.firstClipAfter(start); c < clips.length && clips[c].start < end; c++) {
                // Clips that touch are one line
                const x0 = Math.max(-1, (clips[c].start - start) / spp), x1 = Math.min(this.cw + 1, (clips[c].start + clips[c].length - start) / spp);
                if (runEnd >= 0 && x0 - runEnd < 1.5) {
                    runEnd = x1;
                    continue;
                }
                if (runEnd >= 0) gl.rect(runStart, ly, Math.max(1, runEnd - runStart - 1), lineH, track.color, 0.8);
                runStart = x0;
                runEnd = x1;
            }
            if (runEnd >= 0) gl.rect(runStart, ly, Math.max(1, runEnd - runStart - 1), lineH, track.color, 0.8);
        }
    }

    drawNotes(clip, x0, y, h, color) {
        const gl = this.gl, notes = clip.notes, spp = this.spp, w = this.cw;
        const range = Math.max(12, clip.noteHi - clip.noteLo + 1), noteH = Math.max(1.5, Math.min(5, (h - 4) / range));
        const ink = T.mix(color, [1, 1, 1], 0.6);

        // Notes shorter than a pixel are not worth an instance each when thousands are in view
        if (clip.length / spp < 12) return;

        for (let n = 0; n < notes.length; n += 4) {
            const nx = x0 + notes[n] / spp, nw = Math.max(1.5, notes[n + 1] / spp - 0.5);
            if (nx > w || nx + nw < 0) continue;
            const ny = y + 2 + (h - 4 - noteH) * (1 - (notes[n + 2] - clip.noteLo) / range);
            gl.rect(Math.max(-2, nx), ny, Math.min(nw, w + 4), noteH, ink, 0.5 + notes[n + 3] / 254);
        }
    }

    drawRuler() {
        const ctx = this.rulerCtx, project = this.project, w = this.cw, h = T.rulerH;
        const spp = this.spp, start = this.viewStart, end = start + w * spp;
        // Three rows: markers and loop, bars, time
        const r1 = 14, r2 = 36;

        this.ruler.clear();
        ctx.fillStyle = T.css(T.panel);
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = T.css(T.bg, 0.55);
        ctx.fillRect(0, 0, w, r1);
        ctx.fillStyle = T.css(T.edge);
        ctx.fillRect(0, r2 - 0.5, w, 1);
        ctx.fillRect(0, h - 1, w, 1);

        // The loop
        const loop = project.loop;
        if (loop.end > start && loop.start < end) {
            const x0 = Math.max(0, (loop.start - start) / spp), x1 = Math.min(w, (loop.end - start) / spp);
            ctx.fillStyle = T.css(T.loop, loop.on ? 0.6 : 0.22);
            ctx.fillRect(x0, 1, x1 - x0, r1 - 2);
        }

        ctx.fontFamily = T.font;
        ctx.fontSize = 10;

        // Markers
        for (const marker of project.markers) {
            const x = Math.round((marker.pos - start) / spp);
            if (x < -90 || x > w) continue;
            ctx.fillStyle = T.css(T.solo);
            ctx.beginPath();
            ctx.moveTo(x, r1 + 4);
            ctx.lineTo(x, 2);
            ctx.lineTo(x + 6, 2);
            ctx.lineTo(x + 6, 8);
            ctx.closePath();
            ctx.fill();
            ctx.fillText(marker.name, x + 10, 10.5);
        }

        ctx.fontFeatureSettings = "tnum";

        // Bars; then beats, sixteenths and samples when there is room for their labels
        const beat = project.beatSamples, bar = project.barSamples, bpb = project.beatsPerBar, six = beat / 4;
        const bbt = (pos, depth) => {
            const s = Math.floor(pos / six + 1e-6), b = Math.floor(s / 4);
            return (Math.floor(b / bpb) + 1) + (depth > 0 ? "." + (b % bpb + 1) : "") + (depth > 1 ? "." + (s % 4 + 1) : "");
        };
        let unit = bar, depth = 0, step = 1;
        if (six / spp >= w * 0.6) {
            // Closer than a sixteenth: so many samples after it
            unit = 1;
            depth = 3;
            for (const n of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) {
                step = n;
                if (n / spp >= 84) break;
            }
        } else {
            if (six / spp >= 50) { unit = six; depth = 2; } else if (beat / spp >= 50) { unit = beat; depth = 1; }
            while (unit * step / spp < 50) step *= 2;
        }

        ctx.fillStyle = T.css(T.textDim);
        for (let i = Math.floor(start / (unit * step)); i * unit * step < end; i++) {
            const pos = i * unit * step, x = Math.round((pos - start) / spp);
            let label;
            if (depth == 3) {
                const at = Math.floor(pos / six + 1e-6) * six;
                label = bbt(pos, 2) + " +" + Math.round(pos - at);
            } else {
                label = bbt(pos, depth);
            }
            ctx.fillRect(x, r1 + 3, 1, r2 - r1 - 3);
            ctx.fillText(label, x + 4, r2 - 7);
        }
        // Ticks between the labels
        const minor = depth == 3 ? Math.max(1, step / (step % 5 == 0 || step == 1 ? 5 : 4)) : unit * step / 4;
        if (minor / spp >= 5 && minor < unit * step) {
            const every = Math.round(unit * step / minor);
            ctx.fillStyle = T.css(T.textFaint);
            for (let i = Math.ceil(start / minor); i * minor < end; i++) {
                if (i % every) ctx.fillRect(Math.round((i * minor - start) / spp), r2 - 6, 1, 5);
            }
        }

        // Time
        const sr = project.sampleRate, secPerPx = spp / sr;
        let ts = TIME_STEPS[TIME_STEPS.length - 1];
        for (const s of TIME_STEPS) {
            if (s / secPerPx >= 74) { ts = s; break; }
        }
        ctx.fillStyle = T.css(T.textFaint);
        for (let i = Math.floor(start / sr / ts); i * ts * sr < end; i++) {
            const t = i * ts, x = Math.round((t * sr - start) / spp);
            const m = Math.floor(t / 60 + 1e-9), s = Math.max(0, t - m * 60);
            const digits = ts >= 1 ? 0 : ts >= 0.1 ? 1 : ts >= 0.01 ? 2 : ts >= 0.001 ? 3 : ts >= 0.0001 ? 4 : 5;
            ctx.fillRect(x, r2 + 2, 1, h - r2 - 3);
            ctx.fillText(m + ":" + (s < 10 ? "0" : "") + s.toFixed(digits), x + 4, h - 7);
        }
        const tick = ts / 5;
        if (tick / secPerPx >= 5) {
            for (let i = Math.ceil(start / sr / tick); i * tick * sr < end; i++) {
                if (i % 5) ctx.fillRect(Math.round((i * tick * sr - start) / spp), h - 6, 1, 5);
            }
        }
        ctx.fontFeatureSettings = "normal";
    }

    drawHeaders() {
        const ctx = this.headersCtx, project = this.project, rows = project.rows, w = T.headerW, h = this.h;

        this.headers.clear();
        ctx.fillStyle = T.css(T.panel);
        ctx.fillRect(0, 0, w, h);

        ctx.fontFamily = T.font;
        const top = T.rulerH;

        for (let r = project.rowAt(this.scrollY); r < rows.length; r++) {
            const row = rows[r], track = row.track, y = top + row.y - this.scrollY;
            if (y >= h) break;

            const folder = track.kind == "folder", indent = 8 + track.depth * 12;
            ctx.fillStyle = T.css(folder ? T.panelHi : (r & 1 ? T.panel : T.mix(T.panel, T.bg, 0.25)));
            ctx.fillRect(0, y, w, row.h - 1);
            ctx.fillStyle = T.css(track.color);
            ctx.fillRect(0, y, 4, row.h - 1);

            const mid = y + (folder ? row.h / 2 : 15);
            if (folder) {
                // The triangle that opens and closes it
                ctx.fillStyle = T.css(T.textDim);
                ctx.beginPath();
                if (track.collapsed) {
                    ctx.moveTo(indent, mid - 4); ctx.lineTo(indent + 6, mid); ctx.lineTo(indent, mid + 4);
                } else {
                    ctx.moveTo(indent - 1, mid - 3); ctx.lineTo(indent + 7, mid - 3); ctx.lineTo(indent + 3, mid + 4);
                }
                ctx.closePath();
                ctx.fill();
                ctx.fontSize = 10;
                ctx.fontWeight = 700;
                ctx.fillStyle = T.css(T.text);
                ctx.fillText(track.name, indent + 13, mid + 3.5);
                ctx.fontWeight = 400;
                continue;
            }

            ctx.fontSize = 11;
            ctx.fillStyle = T.css(track.mute ? T.textFaint : T.text);
            ctx.fillText(track.name, indent + 22, mid + 4);
            ctx.fontSize = 9;
            ctx.fillStyle = T.css(T.textFaint);
            ctx.fontFeatureSettings = "tnum";
            ctx.textAlign = "right";
            ctx.fillText(String(track.channel + 1), indent + 15, mid + 3.5);
            ctx.textAlign = "left";
            ctx.fontFeatureSettings = "normal";

            if (row.h >= 34) {
                // Mute, solo, record, and what the track is
                const by = y + row.h - 19;
                this.button(ctx, indent, by, "M", track.mute, T.mute);
                this.button(ctx, indent + 22, by, "S", track.solo, T.solo);
                this.button(ctx, indent + 44, by, "R", track.arm, T.record);
                ctx.fontSize = 9;
                ctx.fillStyle = T.css(T.textFaint);
                ctx.fillText(track.kind == "midi" ? "MIDI" : "AUDIO", indent + 70, by + 10.5);
            }
        }

        // The corner, over the tracks that scrolled under it
        ctx.fillStyle = T.css(T.panel);
        ctx.fillRect(0, 0, w, top);
        ctx.fillStyle = T.css(T.edge);
        ctx.fillRect(0, top - 1, w, 1);
        ctx.fillRect(w - 1, 0, 1, h);
        ctx.fontSize = 10;
        ctx.fillStyle = T.css(T.textDim);
        ctx.fillText(project.channels + " tracks   " + project.clipCount + " clips", 10, 24);
        ctx.fillStyle = T.css(T.textFaint);
        ctx.textAlign = "right";
        ctx.fillText("bars", w - 10, 29);
        ctx.fillText("time", w - 10, top - 7);
        ctx.textAlign = "left";
    }

    /*
        The level of each track in view, from |levels| (0 to 1 per channel, already smoothed).
        Called at each frame while something sounds: a few rectangles in a canvas 6 pixels wide.
    */
    drawMeters(levels) {
        const ctx = this.metersCtx, rows = this.project.rows, h = this.ch;

        this.meters.clear();
        for (let r = this.project.rowAt(this.scrollY); r < rows.length; r++) {
            const row = rows[r], y = row.y - this.scrollY;
            if (y >= h) break;
            if (row.track.kind == "folder") continue;

            const v = levels[row.track.channel], top = y + 3, full = row.h - 7;
            ctx.fillStyle = T.css(T.bg);
            ctx.fillRect(0, top, 6, full);
            if (v <= 0.001) continue;
            // -60 dB at the bottom, 0 dB at the top
            const level = Math.max(0, Math.min(1, 1 + Math.log10(v) / 3)), bar = Math.round(full * level);
            ctx.fillStyle = T.css(level > 0.95 ? T.record : level > 0.8 ? T.solo : T.ok);
            ctx.fillRect(1, top + full - bar, 4, bar);
        }
    }

    button(ctx, x, y, label, on, color) {
        ctx.fillStyle = on ? T.css(color) : T.css(T.bg);
        ctx.fillRect(x, y, 19, 14);
        ctx.fontSize = 9;
        ctx.fontWeight = 700;
        ctx.fillStyle = on ? "#111" : T.css(T.textDim);
        ctx.fillText(label, x + 6, y + 10.5);
        ctx.fontWeight = 400;
    }
    // }}}

    // {{{ Mouse
    // What is at a point of the window: { zone: "lanes" | "ruler" | "headers", x, y, row, track, clip, pos }
    hit(mx, my) {
        const lx = mx - this.x - T.headerW, ly = my - this.y - T.rulerH;
        if (mx < this.x || my < this.y || mx >= this.x + this.w || my >= this.y + this.h) return null;

        const out = { zone: "lanes", x: lx, y: ly, row: -1, track: null, clip: null, pos: this.posAt(lx) };
        if (ly < 0) {
            out.zone = lx < 0 ? "corner" : "ruler";
            return out;
        }
        if (lx < 0) out.zone = "headers";

        const r = this.project.rowAt(ly + this.scrollY);
        if (r < this.project.rows.length) {
            const row = this.project.rows[r], track = row.track;
            out.row = r;
            out.track = track;
            out.rowY = ly + this.scrollY - row.y;
            if (out.zone == "lanes" && track.kind != "folder") {
                const c = track.firstClipAfter(out.pos);
                if (c < track.clips.length && track.clips[c].start <= out.pos) out.clip = track.clips[c];
            }
        }
        return out;
    }

    select(clip, add) {
        if (!add) {
            for (const c of this.selection) c.selected = false;
            this.selection.clear();
        }
        if (clip) {
            if (add && clip.selected) {
                clip.selected = false;
                this.selection.delete(clip);
            } else {
                clip.selected = true;
                this.selection.add(clip);
            }
        }
        this.invalidate(CONTENT);
    }

    mouseDown(e, mods) {
        const hit = this.hit(e.x, e.y);
        if (!hit) return false;

        if (hit.zone == "ruler") {
            // The playhead follows the mouse until the button is released
            this.drag = "locate";
            this.app.locate(Math.max(0, hit.pos));
        } else if (hit.zone == "headers" && hit.track) {
            const track = hit.track, indent = 8 + track.depth * 12, hx = e.x - this.x;
            if (track.kind == "folder") {
                track.collapsed = !track.collapsed;
                this.project.layout({ track: T.trackH, folder: T.folderH });
                this.clampView();
                this.invalidate(ALL);
            } else if (hit.rowY >= this.project.rows[hit.row].h - 19) {
                if (hx >= indent && hx < indent + 19) track.mute = !track.mute;
                else if (hx >= indent + 22 && hx < indent + 41) track.solo = !track.solo;
                else if (hx >= indent + 44 && hx < indent + 63) track.arm = !track.arm;
                this.app.trackChanged(track);
                this.invalidate(CONTENT | HEADERS);
            }
        } else if (hit.zone == "lanes") {
            this.select(hit.clip, mods.shift || mods.ctrl);
        }
        return true;
    }

    mouseMove(e) {
        if (this.drag == "locate") {
            const x = Math.max(0, Math.min(this.cw - 1, e.x - this.x - T.headerW));
            this.app.locate(Math.max(0, this.posAt(x)));
            return true;
        }
        return false;
    }

    mouseUp(e) {
        const was = this.drag;
        this.drag = null;
        return !!was;
    }

    wheel(e, mods) {
        const hit = this.hit(e.x, e.y);
        if (!hit) return false;

        if (mods.ctrl) {
            // Rolled away from the user, it zooms in
            this.zoomBy(Math.pow(1.0035, e.yrel), Math.max(0, hit.x));
        } else if (mods.shift) {
            this.scrollBy(e.yrel * 1.2, 0);
        } else {
            // A positive step goes down, or to the right
            this.scrollBy(e.xrel * 1.2, e.yrel);
        }
        return true;
    }
    // }}}
}

Arrange.CONTENT = CONTENT;
Arrange.RULER = RULER;
Arrange.HEADERS = HEADERS;
Arrange.ALL = ALL;
DAW.Arrange = Arrange;

})();
