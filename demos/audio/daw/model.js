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
        // MIDI: [start (samples from the clip), length, pitch, velocity] * n
        this.notes = null;
        this.noteLo = 0;
        this.noteHi = 0;
        this.name = "";
        this.gain = 1;
        this.selected = false;
        this.muted = false;
    }

    get end() { return this.start + this.length; }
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
        this.clips = [];
        this.gain = 1;
        this.pan = 0;
        this.mute = false;
        this.solo = false;
        this.arm = false;
        // Index among the tracks that make sound (the meters of the engine)
        this.channel = -1;
    }

    // First clip that ends after |pos| (the clips don't overlap, so their ends are sorted too)
    firstClipAfter(pos) {
        const clips = this.clips;
        let lo = 0, hi = clips.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (clips[mid].start + clips[mid].length > pos) hi = mid; else lo = mid + 1;
        }
        return lo;
    }

    sortClips() {
        this.clips.sort((a, b) => a.start - b.start);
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
            if (hidden) continue;

            const h = track.height || (track.kind == "folder" ? heights.folder : heights.track);
            rows.push({ track, y, h });
            y += h;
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

DAW.Source = Source;
DAW.Clip = Clip;
DAW.Track = Track;
DAW.Project = Project;

})();
