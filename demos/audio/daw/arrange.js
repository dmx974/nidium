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
        // What the mouse is doing between a press and a release: { kind, ... }
        this.drag = null;
        this.cursor = "default";
        this.scratch = {};
        this.selection = new Set();
        this.nameWidths = new Map();
        this.stats = { instances: 0, clips: 0, names: 0, buildMs: 0, draws: 0 };

        this.relayout();
    }

    // The rows again, after a folder or a lane opened or closed
    relayout() {
        this.project.layout({ track: T.trackH, folder: T.folderH, lane: T.laneH });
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
            gl.rect(0, y, w, row.h - 1, row.lane ? T.bg : row.track.kind == "folder" ? T.laneFolder : (r & 1 ? T.laneAlt : T.lane), 1);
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

        // Clips. The ones the mouse drags are drawn where they would go, over the others
        this.names.clear();
        ctx.fontFamily = T.font;
        ctx.fontSize = 10;
        ctx.fillStyle = "rgba(0,0,0,0.85)";

        const drag = this.drag, preview = drag && drag.preview, hide = preview && !drag.copy;
        const g = this.g = { start, end, spp, w, level, scale, clips: 0, names: 0 };

        for (let r = first; r < last; r++) {
            const row = rows[r], track = row.track, y = row.y - this.scrollY;

            if (row.lane) {
                this.drawAutomation(track, y, row.h, start, end);
                continue;
            }
            if (track.kind == "folder") {
                this.drawFolder(r, y, row.h, start, end);
                continue;
            }

            const clips = track.clips;
            for (let c = track.firstClipAfter(start); c < clips.length; c++) {
                const clip = clips[c];
                if (clip.start >= end) break;
                if (clip.start + clip.length <= start || (hide && clip.selected)) continue;
                this.drawClip(clip, clip, track, y, row.h, clip.selected && !preview);
            }
        }

        if (preview) {
            // One state for all: it's only read by drawClip()
            const s = this.scratch;
            for (const clip of this.selection) {
                preview(clip, s);
                const r = s.track.row;
                if (r >= first && r < last && s.start < end && s.start + s.length > start) {
                    this.drawClip(clip, s, s.track, rows[r].y - this.scrollY, rows[r].h, true);
                }
            }
        }
        clipCount = g.clips;
        nameCount = g.names;

        // The rectangle that selects
        if (drag && drag.kind == "band" && drag.moved) {
            const x0 = Math.max(-2, (Math.min(drag.p0, drag.p1) - start) / spp), x1 = Math.min(w + 2, (Math.max(drag.p0, drag.p1) - start) / spp);
            const y0 = Math.min(drag.y0, drag.y1) - this.scrollY, y1 = Math.max(drag.y0, drag.y1) - this.scrollY;
            gl.rect(x0, y0, x1 - x0, y1 - y0, T.accent, 0.12);
            gl.rect(x0, y0, x1 - x0, 1, T.accent, 0.8);
            gl.rect(x0, y1 - 1, x1 - x0, 1, T.accent, 0.8);
            gl.rect(x0, y0, 1, y1 - y0, T.accent, 0.8);
            gl.rect(x1 - 1, y0, 1, y1 - y0, T.accent, 0.8);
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

    // The height of a value in a lane at |y|, and back
    autoY(value, y, h) { return y + 4 + (1 - value) * (h - 9); }
    autoValueAt(ly, h) { return Math.max(0, Math.min(1, 1 - (ly - 4) / (h - 9))); }

    /*
        The curve of the automation of a track in its lane: a segment between two points, drawn
        by the shader, and a square on each point when they aren't too close.
    */
    drawAutomation(track, y, h, start, end) {
        const gl = this.gl, spp = this.spp, w = this.cw, drag = this.drag;
        const points = drag && drag.kind == "point" && drag.track == track ? drag.points : track.automation.points;
        const color = T.mix(track.color, [1, 1, 1], 0.35), bottom = y + h - 2, n = points.length;

        // The line of the value that changes nothing
        gl.rect(0, Math.round(this.autoY(0.75, y, h)), w, 1, T.gridBeat, 0.8);

        if (!n) {
            const ly = this.autoY(0.75, y, h);
            gl.segment(-2, ly, w + 2, ly, bottom, color, 0.9, 0.1);
            return;
        }

        // From the last point before the view
        let lo = 0, hi = n;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (points[mid][0] > start) hi = mid; else lo = mid + 1;
        }
        let i = Math.max(0, lo - 1);
        let px = (points[i][0] - start) / spp, py = this.autoY(points[i][1], y, h);
        if (px > 0) gl.segment(-2, py, Math.min(px, w + 2), py, bottom, color, 0.9, 0.1);

        for (; i < n && points[i][0] < end; i++) {
            const x0 = (points[i][0] - start) / spp, y0 = this.autoY(points[i][1], y, h);
            let x1 = w + 2, y1 = y0;
            if (i + 1 < n) {
                x1 = (points[i + 1][0] - start) / spp;
                y1 = this.autoY(points[i + 1][1], y, h);
            }
            // Cut to the view, so the numbers given to the GPU stay small
            let cx0 = x0, cy0 = y0, cx1 = x1, cy1 = y1;
            if (cx0 < -2) { cy0 = y0 + (y1 - y0) * (-2 - x0) / (x1 - x0); cx0 = -2; }
            if (cx1 > w + 2) { cy1 = y0 + (y1 - y0) * (w + 2 - x0) / (x1 - x0); cx1 = w + 2; }
            if (cx1 - cx0 >= 0.5) gl.segment(cx0, cy0, cx1, cy1, bottom, color, 0.9, 0.1);
            else gl.rect(cx0 - 0.5, Math.min(cy0, cy1), 1.3, Math.abs(cy1 - cy0), color, 0.9);
            if (x0 >= -4 && (x1 - x0 > 7 || i + 1 >= n)) {
                const held = drag && drag.kind == "point" && drag.track == track && drag.index == i;
                gl.rect(x0 - 3, y0 - 3, 6, 6, held ? [1, 1, 1] : color, 1, 1.5);
            }
        }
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
                if (clips[c].start + clips[c].length <= start) continue;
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

    /*
        A clip in the lane at |y|. |s| says where it is (start, length, offset, muted): the clip
        itself, or the state it would have at the end of a drag.
    */
    drawClip(clip, s, track, y, rowH, selected) {
        const g = this.g, gl = this.gl, spp = g.spp, bodyY = y + 1, bodyH = rowH - 3;
        const x0 = (s.start - g.start) / spp, x1 = (s.start + s.length - g.start) / spp;
        // What is out of the view is cut, so the numbers given to the GPU stay small
        const cx0 = Math.max(x0, -8), cx1 = Math.min(x1, g.w + 8);
        const cw = Math.max(1, cx1 - cx0 - (x1 - x0 > 3 ? 1 : 0));
        const flags = (selected ? 1 : 0) | (s.muted || track.mute ? 2 : 0);
        const titled = bodyH > 26 ? T.clipHead : 0;

        if (clip.source) {
            const info = clip.source.levels[g.level];
            const offset = (s.offset + (cx0 - x0) * spp) / g.scale;
            gl.clip(cx0, bodyY, cw, bodyH, track.color, 1, clip.gain, flags, info.base, offset, info.count, titled);
        } else {
            gl.clip(cx0, bodyY, cw, bodyH, track.color, 2, 1, flags, 0, 0, 0, titled);
            this.drawNotes(clip, s, x0, bodyY + titled, bodyH - titled, track.color);
        }
        g.clips++;

        // Its name, if there is room for a few letters
        if (titled && cx1 - Math.max(cx0, 0) > 30) {
            const ctx = this.namesCtx, room = cx1 - Math.max(cx0, 0) - 9;
            let name = clip.name, width = this.nameWidths.get(name);
            if (width === undefined) {
                width = ctx.measureText(name).width;
                this.nameWidths.set(name, width);
            }
            if (width > room) name = name.slice(0, Math.max(1, Math.floor(name.length * room / width)));
            ctx.fillText(name, Math.max(cx0, 0) + 4, bodyY + 10);
            g.names++;
        }
    }

    drawNotes(clip, s, x0, y, h, color) {
        const gl = this.gl, notes = clip.notes, spp = this.spp, w = this.cw;
        const range = Math.max(12, clip.noteHi - clip.noteLo + 1), noteH = Math.max(1.5, Math.min(5, (h - 4) / range));
        const ink = T.mix(color, [1, 1, 1], 0.6);

        // Notes shorter than a pixel are not worth an instance each when thousands are in view
        if (s.length / spp < 12) return;

        for (let n = 0; n < notes.length; n += 4) {
            // Only the notes that start inside the clip, and they end with it
            const at = notes[n] - s.offset;
            if (at < 0 || at >= s.length) continue;
            const nx = x0 + at / spp, nw = Math.max(1.5, Math.min(notes[n + 1], s.length - at) / spp - 0.5);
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
            if (row.lane) {
                // The lane of its automation
                ctx.fillStyle = T.css(T.mix(T.panel, T.bg, 0.6));
                ctx.fillRect(0, y, w, row.h - 1);
                ctx.fillStyle = T.css(track.color, 0.5);
                ctx.fillRect(0, y, 4, row.h - 1);
                ctx.fontSize = 10;
                ctx.fillStyle = T.css(T.textDim);
                ctx.fillText("Volume", indent + 22, y + row.h / 2 + 3.5);
                ctx.fontSize = 9;
                ctx.fillStyle = T.css(T.textFaint);
                ctx.fillText(track.automation.points.length + " points", indent + 70, y + row.h / 2 + 3.5);
                continue;
            }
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
                // Its automation lane, open or not; dim when there is no automation
                this.button(ctx, indent + 66, by, "A", !!(track.automation && track.automation.shown), T.accent);
                ctx.fontSize = 9;
                ctx.fillStyle = T.css(T.textFaint);
                ctx.fillText(track.kind == "midi" ? "MIDI" : "AUDIO", indent + 92, by + 10.5);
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
        // The tool, the snap, and what undo would undo
        ctx.fillStyle = T.css(T.accent);
        ctx.fillText(this.app.tool, 10, top - 12);
        ctx.fillStyle = T.css(this.app.snap ? T.textDim : T.textFaint);
        ctx.fillText(this.app.snap ? "snap" : "no snap", 52, top - 12);
        const last = this.app.history.done[this.app.history.done.length - 1];
        if (last) {
            ctx.fillStyle = T.css(T.textFaint);
            ctx.fillText("undo: " + last.label.toLowerCase(), 104, top - 12);
        }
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
            if (row.track.kind == "folder" || row.lane) continue;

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

        const out = { zone: "lanes", x: lx, y: ly, row: -1, track: null, lane: null, clip: null, pos: this.posAt(lx) };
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
            out.lane = row.lane;
            out.rowY = ly + this.scrollY - row.y;
            if (out.zone == "lanes" && track.kind != "folder" && !row.lane) {
                out.clip = track.clipAt(out.pos);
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

    // The selection becomes |clips|
    selectAll(clips) {
        for (const c of this.selection) c.selected = false;
        this.selection.clear();
        for (const c of clips) {
            c.selected = true;
            this.selection.add(c);
        }
        this.invalidate(CONTENT);
    }

    // {{{ Snap: to the lines of the grid that are drawn
    snapUnit() {
        const project = this.project, six = project.beatSamples / 4;
        // Off, or so close that the lines are far apart: to the sample
        if (!this.app.snap || six / this.spp > 320) return 1;
        if (six / this.spp >= 9) return six;
        if (project.beatSamples / this.spp >= 9) return project.beatSamples;
        let unit = project.barSamples;
        while (unit / this.spp < 9) unit *= 2;
        return unit;
    }

    snap(pos) {
        const unit = this.snapUnit();
        return Math.round(Math.round(pos / unit) * unit);
    }
    // }}}

    markerAt(x) {
        const markers = this.project.markers;
        for (let i = markers.length - 1; i >= 0; i--) {
            const mx = this.xOf(markers[i].pos);
            if (x >= mx - 2 && x <= mx + 9) return markers[i];
        }
        return null;
    }

    mouseDown(e, mods) {
        const hit = this.hit(e.x, e.y);
        if (!hit) return false;

        if (hit.zone == "ruler") {
            if (e.y - this.y < 14) {
                // The row of the markers and of the loop
                const marker = this.markerAt(hit.x);
                if (marker && this.app.tool == "erase") {
                    this.app.commit(DAW.Edits.markers(this.project, this.project.markers.filter((m) => m != marker), "Delete marker"));
                } else if (marker) {
                    this.drag = { kind: "marker", marker, from: marker.pos, mx: e.x, my: e.y, moved: false };
                } else {
                    const loop = this.project.loop;
                    this.drag = { kind: "loop", p0: this.snap(hit.pos), saved: [loop.start, loop.end, loop.on], mx: e.x, my: e.y, moved: false };
                }
            } else {
                // The playhead follows the mouse until the button is released
                this.drag = { kind: "locate" };
                this.app.locate(Math.max(0, hit.pos));
            }
        } else if (hit.zone == "headers" && hit.track) {
            const track = hit.track, indent = 8 + track.depth * 12, hx = e.x - this.x;
            if (track.kind == "folder") {
                track.collapsed = !track.collapsed;
                this.relayout();
                this.clampView();
                this.invalidate(ALL);
            } else if (!hit.lane && hit.rowY >= this.project.rows[hit.row].h - 19) {
                if (hx >= indent + 66 && hx < indent + 85) {
                    // Its automation lane opens or closes
                    if (!track.automation) track.automation = { points: [], shown: false };
                    track.automation.shown = !track.automation.shown;
                    this.relayout();
                    this.clampView();
                    this.invalidate(ALL);
                    return true;
                }
                if (hx >= indent && hx < indent + 19) track.mute = !track.mute;
                else if (hx >= indent + 22 && hx < indent + 41) track.solo = !track.solo;
                else if (hx >= indent + 44 && hx < indent + 63) track.arm = !track.arm;
                this.app.trackChanged(track);
                this.invalidate(CONTENT | HEADERS);
            }
        } else if (hit.zone == "lanes") {
            this.lanesDown(hit, e, mods);
        }
        return true;
    }

    lanesDown(hit, e, mods) {
        const app = this.app, project = this.project, clip = hit.clip, Edits = DAW.Edits;

        if (hit.lane) {
            this.pointDown(hit, e);
            return;
        }
        if (app.tool != "select") {
            // The other tools act on the clip under them, or on the selection when it's part of it
            if (!clip) return;
            const clips = clip.selected ? Array.from(this.selection) : [clip];
            if (app.tool == "split") app.commit(Edits.split(project, clips, this.snap(hit.pos)));
            else if (app.tool == "erase") app.commit(Edits.remove(project, clips));
            else if (app.tool == "mute") app.commit(Edits.mute(project, clips));
            return;
        }

        if (!clip) {
            // A rectangle: what it touches is selected, added to the selection with shift
            if (!mods.shift && !mods.ctrl) this.select(null, false);
            const y = hit.y + this.scrollY;
            this.drag = { kind: "band", p0: hit.pos, p1: hit.pos, y0: y, y1: y, base: new Set(this.selection), mx: e.x, my: e.y, moved: false };
            return;
        }
        if (mods.shift || mods.ctrl) {
            this.select(clip, true);
            return;
        }

        const wasSelected = clip.selected;
        if (!wasSelected) this.select(clip, false);

        // Its ends resize it, the rest moves it; alt leaves it there and moves a copy
        const x0 = this.xOf(clip.start), x1 = this.xOf(clip.end), edge = Math.min(6, (x1 - x0) / 4);
        const kind = hit.x - x0 < edge ? "trim-start" : x1 - hit.x < edge ? "trim-end" : "move";
        this.drag = {
            kind, clip, pos0: hit.pos, row0: hit.row, mx: e.x, my: e.y, moved: false, copy: kind == "move" && mods.alt, wasSelected,
            // While it moves: what gives the state of a clip of the selection, and the edit that would do it
            preview: null, edit: null,
        };
    }

    // Index of the point of an automation lane that is under the mouse, or -1
    pointAt(hit) {
        const row = this.project.rows[hit.row], points = hit.track.automation.points;
        let best = -1, distance = 7;
        for (let i = 0; i < points.length; i++) {
            const dx = Math.abs(this.xOf(points[i][0]) - hit.x);
            if (dx >= distance) continue;
            if (Math.abs(this.autoY(points[i][1], 0, row.h) - hit.rowY) < 7) {
                best = i;
                distance = dx;
            }
        }
        return best;
    }

    /*
        A press in an automation lane: on a point it holds it (the erase tool removes it), elsewhere
        it makes one and holds it. The points of the track change when the button is released.
    */
    pointDown(hit, e) {
        const track = hit.track, row = this.project.rows[hit.row], points = track.automation.points.slice();
        let index = this.pointAt(hit), added = false;

        if (this.app.tool == "erase") {
            if (index != -1) {
                points.splice(index, 1);
                this.app.commit(DAW.Edits.automation(track, points, "Delete point"));
            }
            return;
        }
        if (index == -1) {
            const pos = Math.max(0, this.snap(hit.pos));
            index = points.findIndex((p) => p[0] > pos);
            if (index == -1) index = points.length;
            points.splice(index, 0, [pos, Math.round(this.autoValueAt(hit.rowY, row.h) * 1000) / 1000]);
            added = true;
        }
        this.drag = { kind: "point", track, row: hit.row, points, index, added, mx: e.x, my: e.y, moved: false };
        this.invalidate(CONTENT);
    }

    mouseMove(e, mods) {
        const d = this.drag;
        if (!d) {
            this.hover(e);
            return false;
        }

        const lx = Math.max(0, Math.min(this.cw - 1, e.x - this.x - T.headerW));
        const ly = Math.max(0, Math.min(this.ch - 1, e.y - this.y - T.rulerH)), pos = this.posAt(lx);

        if (d.kind == "locate") {
            this.app.locate(Math.max(0, pos));
            return true;
        }
        // A click that slips by a pixel or two isn't a drag
        if (!d.moved && Math.abs(e.x - d.mx) < 3 && Math.abs(e.y - d.my) < 3) return true;
        d.moved = true;

        const project = this.project, Edits = DAW.Edits;
        switch (d.kind) {
            case "move": {
                // The clip that is held snaps, the others follow it
                const row = Math.min(project.rows.length - 1, project.rowAt(ly + this.scrollY));
                const want = this.snap(d.clip.start + pos - d.pos0) - d.clip.start;
                if (!d.fit || want != d.want || row != d.row) {
                    d.want = want;
                    d.row = row;
                    d.fit = Edits.fitMove(project, this.selection, want, row - d.row0);
                }
                const dPos = d.fit.dPos, dRows = d.fit.dRows;
                d.preview = (clip, out) => Edits.moveState(project, clip, dPos, dRows, out);
                d.edit = () => Edits.move(project, this.selection, dPos, dRows, d.copy);
                break;
            }
            case "trim-start":
            case "trim-end": {
                const side = d.kind == "trim-start" ? "start" : "end", edge = side == "start" ? d.clip.start : d.clip.end;
                const by = this.snap(edge + pos - d.pos0) - edge;
                d.preview = (clip, out) => Edits.trimState(project, clip, side, by, out);
                d.edit = () => Edits.trim(project, this.selection, side, by);
                break;
            }
            case "point": {
                // Between its neighbours
                const row = project.rows[d.row], points = d.points, before = d.index > 0 ? points[d.index - 1][0] : 0;
                const after = d.index + 1 < points.length ? points[d.index + 1][0] : project.length;
                const value = this.autoValueAt(e.y - this.y - T.rulerH + this.scrollY - row.y, row.h);
                points[d.index] = [Math.max(before, Math.min(after, this.snap(pos))), Math.round(value * 1000) / 1000];
                break;
            }
            case "band":
                d.p1 = pos;
                d.y1 = ly + this.scrollY;
                this.bandSelect(d);
                break;
            case "loop": {
                // Shown as it's dragged; the project gets it when the button is released
                const p = this.snap(pos), loop = project.loop;
                loop.start = Math.min(d.p0, p);
                loop.end = Math.max(d.p0, p);
                loop.on = true;
                this.invalidate(RULER);
                break;
            }
            case "marker":
                d.marker.pos = Math.max(0, this.snap(pos));
                this.invalidate(RULER);
                break;
        }

        this.invalidate(CONTENT);
        return true;
    }

    mouseUp(e) {
        const d = this.drag, app = this.app, project = this.project, Edits = DAW.Edits;
        this.drag = null;
        if (!d) return false;

        switch (d.kind) {
            case "move":
            case "trim-start":
            case "trim-end":
                if (d.moved && d.edit) {
                    const edit = d.edit();
                    if (app.commit(edit) && d.copy) this.selectAll(edit.added);
                } else if (!d.moved && d.wasSelected && this.selection.size > 1) {
                    // A click on one of several selected clips: only this one
                    this.select(d.clip, false);
                }
                break;
            case "point":
                if (d.added || d.moved) app.commit(Edits.automation(d.track, d.points, d.added ? "Add point" : "Move point"));
                break;
            case "loop": {
                const loop = project.loop, to = [loop.start, loop.end];
                [loop.start, loop.end, loop.on] = d.saved;
                if (!d.moved) {
                    // A click on the loop puts it on and off
                    if (d.p0 >= loop.start - this.snapUnit() && d.p0 <= loop.end) app.commit(Edits.loop(project, loop.start, loop.end, !loop.on));
                } else if (to[1] > to[0]) {
                    app.commit(Edits.loop(project, to[0], to[1], true));
                }
                break;
            }
            case "marker": {
                const to = d.marker.pos;
                d.marker.pos = d.from;
                if (d.moved && to != d.from) {
                    app.commit(Edits.markers(project, project.markers.map((m) => m == d.marker ? { pos: to, name: m.name } : m), "Move marker"));
                }
                break;
            }
        }
        this.invalidate(CONTENT | RULER);
        return true;
    }

    // What the rectangle of the mouse touches, added to what was selected before it
    bandSelect(d) {
        const project = this.project, rows = project.rows;
        const p0 = Math.min(d.p0, d.p1), p1 = Math.max(d.p0, d.p1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
        const now = new Set(d.base);

        for (let r = project.rowAt(y0); r < rows.length && rows[r].y < y1; r++) {
            const track = rows[r].track, clips = track.clips;
            if (track.kind == "folder" || rows[r].lane) continue;
            for (let c = track.firstClipAfter(p0); c < clips.length && clips[c].start < p1; c++) {
                if (clips[c].start + clips[c].length > p0) now.add(clips[c]);
            }
        }
        for (const c of this.selection) if (!now.has(c)) c.selected = false;
        for (const c of now) c.selected = true;
        this.selection = now;
    }

    // The cursor says what a press would do
    hover(e) {
        const hit = this.hit(e.x, e.y);
        let cursor = "default";
        if (hit && hit.zone == "lanes" && hit.clip && this.app.tool == "select") {
            const x0 = this.xOf(hit.clip.start), x1 = this.xOf(hit.clip.end), edge = Math.min(6, (x1 - x0) / 4);
            if (hit.x - x0 < edge || x1 - hit.x < edge) cursor = "col-resize";
        } else if (hit && hit.zone == "lanes" && (hit.clip || (hit.lane && this.pointAt(hit) != -1))) {
            cursor = "pointer";
        }
        if (cursor != this.cursor) {
            this.cursor = cursor;
            this.content.cursor = cursor;
        }
    }

    // Stops what the mouse was doing, as if it never started
    cancelDrag() {
        const d = this.drag;
        if (!d) return false;
        this.drag = null;
        if (d.kind == "loop") [this.project.loop.start, this.project.loop.end, this.project.loop.on] = d.saved;
        if (d.kind == "marker") d.marker.pos = d.from;
        if (d.kind == "band") this.selectAll(d.base);
        this.invalidate(CONTENT | RULER);
        return true;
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
