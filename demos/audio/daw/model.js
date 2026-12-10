/*
    The project: tempo, tracks (a tree, folders first), clips, notes, markers and the loop.
    Positions are in samples (doubles: a ten minute project at sample zoom needs them), the musical
    time is derived from the tempo.

    The views never walk the whole project: the clips of a track are sorted by start, and the rows
    (the tracks that are displayed, folders open or closed) are laid out once per change.
*/
(function() {

const DAW = window.DAW = window.DAW || {};

let nextId = 1;

class Source {
    constructor(name, data, kind) {
        this.id = nextId++;
        this.name = name;
        this.kind = kind;
        // Float32Array, mono
        this.data = data;
        this.length = data.length;
        // Set by DAW.Peaks: where its samples and each level of its peaks are in the textures
        this.base = 0;
        this.levels = [];
    }
}

class Clip {
    constructor(track, start, length) {
        this.id = nextId++;
        this.track = track;
        this.start = start;
        this.length = length;
        // Audio: the source and where the clip starts in it
        this.source = null;
        this.offset = 0;
        // MIDI: [start, length, pitch, velocity] * n. A note is at clip.start - clip.offset + its start, and only those inside the clip play
        this.notes = null;
        this.noteLo = 0;
        this.noteHi = 0;
        this.name = "";
        this.gain = 1;
        this.selected = false;
        this.muted = false;
    }

    get end() { return this.start + this.length; }

    // Another clip of the same sound, or of the same notes
    clone() {
        const c = new Clip(this.track, this.start, this.length);
        c.source = this.source;
        c.offset = this.offset;
        c.notes = this.notes;
        c.noteLo = this.noteLo;
        c.noteHi = this.noteHi;
        c.name = this.name;
        c.gain = this.gain;
        c.muted = this.muted;
        return c;
    }
}

class Track {
    constructor(name, kind, color) {
        this.id = nextId++;
        this.name = name;
        // "audio", "midi" or "folder"
        this.kind = kind;
        this.color = color;
        this.parent = null;
        this.depth = 0;
        this.collapsed = false;
        this.height = 0;
        // Sorted by their start; they can overlap
        this.clips = [];
        // The length of the longest one: how far back a clip that is still playing can start
        this.maxLength = 0;
        this.gain = 1;
        this.pan = 0;
        this.mute = false;
        this.solo = false;
        this.arm = false;
        // Index among the tracks that make sound (the meters of the engine)
        this.channel = -1;
        this.row = -1;
        // The mixer: what goes to the two send buses (0 to 1), and the inserts, each one on or off with an amount (0 to 1)
        this.sends = [0, 0];
        this.inserts = [{ type: "filter", on: false, amount: 0.3 }, { type: "comp", on: false, amount: 0.5 }, { type: "drive", on: false, amount: 0.3 }];
        // The volume over time: { points: [[position, value 0..1]...] sorted, shown: its lane is open }. See DAW.autoGain()
        this.automation = null;
    }

    /*
        Index of the first clip that can end after |pos|: the ones before it all end before. Clips
        can overlap, so the ones from there on still have to be checked (clip.end > pos).
    */
    firstClipAfter(pos) {
        const clips = this.clips, from = pos - this.maxLength;
        let lo = 0, hi = clips.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (clips[mid].start > from) hi = mid; else lo = mid + 1;
        }
        return lo;
    }

    // The clip at |pos|: the one drawn over the others, which is the last one
    clipAt(pos) {
        const clips = this.clips;
        let found = null;
        for (let c = this.firstClipAfter(pos); c < clips.length && clips[c].start <= pos; c++) {
            if (clips[c].start + clips[c].length > pos) found = clips[c];
        }
        return found;
    }

    // To call after the clips changed
    sortClips() {
        this.clips.sort((a, b) => a.start - b.start || a.id - b.id);
        let max = 0;
        for (const c of this.clips) max = Math.max(max, c.length);
        this.maxLength = max;
    }
}

class Project {
    constructor(sampleRate) {
        this.sampleRate = sampleRate;
        this.tempo = 128;
        this.beatsPerBar = 4;
        this.beatUnit = 4;
        this.length = 0;
        this.tracks = [];
        this.sources = [];
        this.markers = [];
        this.loop = { start: 0, end: 0, on: false };
        this.clipCount = 0;
        // The rows: see layout()
        this.rows = [];
        this.rowsHeight = 0;
        this.channels = 0;
    }

    get beatSamples() { return this.sampleRate * 60 / this.tempo; }
    get barSamples() { return this.beatSamples * this.beatsPerBar; }

    barAt(pos) { return Math.floor(pos / this.barSamples); }

    // "17.3.2" (bar, beat, sixteenth), counted from 1
    bbt(pos) {
        const beat = this.beatSamples, beats = Math.floor(pos / beat + 1e-9);
        const six = Math.floor((pos - beats * beat) / (beat / 4) + 1e-9);
        return (Math.floor(beats / this.beatsPerBar) + 1) + "." + (beats % this.beatsPerBar + 1) + "." + (six + 1);
    }

    // "0:01:23.456"
    timecode(pos) {
        const t = pos / this.sampleRate, h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
        return h + ":" + (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s.toFixed(3);
    }

    addTrack(track, parent) {
        track.parent = parent || null;
        track.depth = parent ? parent.depth + 1 : 0;
        this.tracks.push(track);
        return track;
    }

    addClip(clip) {
        clip.track.clips.push(clip);
        this.clipCount++;
        this.length = Math.max(this.length, clip.start + clip.length);
        return clip;
    }

    /*
        The rows of the arrange: the tracks whose folders are all open, with their position.
        |heights| gives the height of a track and of a folder.
    */
    layout(heights) {
        const rows = this.rows = [];
        let y = 0, channel = 0;

        for (const track of this.tracks) {
            if (track.kind != "folder") track.channel = channel++;

            let hidden = false;
            for (let p = track.parent; p; p = p.parent) hidden = hidden || p.collapsed;
            // Its row, -1 when a folder hides it
            track.row = hidden ? -1 : rows.length;
            if (hidden) continue;

            const h = track.height || (track.kind == "folder" ? heights.folder : heights.track);
            rows.push({ track, y, h, lane: null });
            y += h;
            if (track.automation && track.automation.shown) {
                // The lane of its automation: a row of the same track
                const lane = track.height ? Math.max(12, track.height) : heights.lane || 40;
                rows.push({ track, y, h: lane, lane: "volume" });
                y += lane;
            }
        }

        this.rowsHeight = y;
        this.channels = channel;
        return rows;
    }

    // Index of the first row that ends after |y|
    rowAt(y) {
        const rows = this.rows;
        let lo = 0, hi = rows.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (rows[mid].y + rows[mid].h > y) hi = mid; else lo = mid + 1;
        }
        return lo;
    }
}

/*
    Automation of the volume: a value of 0.75 changes nothing, 1 is +7.5 dB, 0 is silence. Between
    two points the value is a line; before the first and after the last it stays.
*/
DAW.autoGain = (value) => {
    const v = value / 0.75;
    return v * v * v;
};

DAW.autoValue = (points, pos) => {
    const n = points.length;
    if (!n) return 0.75;
    if (pos <= points[0][0]) return points[0][1];
    if (pos >= points[n - 1][0]) return points[n - 1][1];
    let lo = 0, hi = n - 1;
    // The last point at or before |pos|
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (points[mid][0] <= pos) lo = mid; else hi = mid - 1;
    }
    const a = points[lo], b = points[lo + 1];
    return a[1] + (b[1] - a[1]) * (pos - a[0]) / (b[0] - a[0]);
};

DAW.Source = Source;
DAW.Clip = Clip;
DAW.Track = Track;
DAW.Project = Project;

})();
