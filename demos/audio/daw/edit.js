/*
    Editing: every change of the project is an edit, a plain object that says what it changes and
    from what, so it can be undone and done again:

        { label,
          clips:   [{ clip, from, to }]    states of a clip: { track, start, length, offset, muted }
          added:   [clip]                  clips that come (clip.track says where)
          removed: [clip]                  clips that go
          sets:    [{ object, key, from, to }]     anything else: the loop, the markers, the points of an automation
          automation: [track] }            the tracks whose automation the sets change

    The functions of DAW.Edits make edits and change nothing; DAW.History applies them. While the
    mouse drags clips the edit is made again at each move and only shown (see arrange.js): the
    project changes once, when the button is released.
*/
(function() {

const DAW = window.DAW = window.DAW || {};

const stateOf = (clip) => ({ track: clip.track, start: clip.start, length: clip.length, offset: clip.offset, muted: clip.muted });
const MIN_LENGTH = 64;

class History {
    constructor(app) {
        this.app = app;
        this.done = [];
        this.undone = [];
        this.limit = 500;
    }

    static isEmpty(edit) {
        return !edit || !((edit.clips && edit.clips.length) || (edit.added && edit.added.length)
            || (edit.removed && edit.removed.length) || (edit.sets && edit.sets.length));
    }

    // Applies an edit and remembers it; false when it changes nothing
    commit(edit) {
        if (History.isEmpty(edit)) return false;
        this.apply(edit, true);
        this.done.push(edit);
        if (this.done.length > this.limit) this.done.shift();
        this.undone.length = 0;
        return true;
    }

    undo() {
        const edit = this.done.pop();
        if (!edit) return null;
        this.apply(edit, false);
        this.undone.push(edit);
        return edit;
    }

    redo() {
        const edit = this.undone.pop();
        if (!edit) return null;
        this.apply(edit, true);
        this.done.push(edit);
        return edit;
    }

    apply(edit, forward) {
        const project = this.app.project, touched = new Set();
        const detach = (clip) => {
            const at = clip.track.clips.indexOf(clip);
            if (at != -1) clip.track.clips.splice(at, 1);
            touched.add(clip.track);
        };
        const attach = (clip) => {
            clip.track.clips.push(clip);
            touched.add(clip.track);
        };
        const going = (forward ? edit.removed : edit.added) || [], coming = (forward ? edit.added : edit.removed) || [];

        for (const clip of going) {
            detach(clip);
            project.clipCount--;
        }
        for (const c of edit.clips || []) {
            const clip = c.clip, s = forward ? c.to : c.from;
            if (s.track != clip.track) {
                detach(clip);
                clip.track = s.track;
                attach(clip);
            }
            clip.start = s.start;
            clip.length = s.length;
            clip.offset = s.offset;
            clip.muted = s.muted;
            touched.add(clip.track);
        }
        for (const clip of coming) {
            attach(clip);
            project.clipCount++;
        }
        for (const track of touched) track.sortClips();
        for (const s of edit.sets || []) s.object[s.key] = forward ? s.to : s.from;

        this.app.edited(edit, touched, going, coming);
    }
}

const Edits = {
    MIN_LENGTH,

    /*
        How far the clips can really move: all of them move by the same amount, the first one
        doesn't go before the start of the song, and they only change of row if each one finds a
        track of its kind there. Returns { dPos, dRows }.
    */
    fitMove(project, clips, dPos, dRows) {
        let first = Infinity, last = 0;
        for (const c of clips) {
            first = Math.min(first, c.start);
            last = Math.max(last, c.start + c.length);
        }
        dPos = Math.round(Math.max(-first, Math.min(project.length - last, dPos)));

        if (dRows) {
            const rows = project.rows;
            for (const c of clips) {
                const to = c.track.row < 0 ? null : rows[c.track.row + dRows];
                if (!to || to.lane || to.track.kind != c.track.kind) {
                    dRows = 0;
                    break;
                }
            }
        }
        return { dPos, dRows };
    },

    // The state of a clip moved by what fitMove() gave, written in |out|
    moveState(project, clip, dPos, dRows, out) {
        out.track = dRows ? project.rows[clip.track.row + dRows].track : clip.track;
        out.start = clip.start + dPos;
        out.length = clip.length;
        out.offset = clip.offset;
        out.muted = clip.muted;
        return out;
    },

    // The clips moved by |dPos| samples and |dRows| rows (see fitMove()); with |copy| they stay and copies go
    move(project, clips, dPos, dRows, copy) {
        const fit = Edits.fitMove(project, clips, dPos, dRows);
        const edit = { label: copy ? "Copy" : "Move", clips: [], added: [] };
        if (!fit.dPos && !fit.dRows) return edit;

        for (const c of clips) {
            const to = Edits.moveState(project, c, fit.dPos, fit.dRows, {});
            if (copy) {
                const twin = c.clone();
                twin.track = to.track;
                twin.start = to.start;
                edit.added.push(twin);
            } else {
                edit.clips.push({ clip: c, from: stateOf(c), to });
            }
        }
        return edit;
    },

    /*
        The state of a clip whose start (|side| is "start") or end moved by |d| samples, written in
        |out|. A clip doesn't get longer than its sound, nor shorter than a few samples.
    */
    trimState(project, clip, side, d, out) {
        const end = clip.start + clip.length;
        out.track = clip.track;
        out.start = clip.start;
        out.length = clip.length;
        out.offset = clip.offset;
        out.muted = clip.muted;
        if (side == "start") {
            const start = Math.round(Math.max(Math.max(0, clip.start - clip.offset), Math.min(end - MIN_LENGTH, clip.start + d)));
            out.offset += start - clip.start;
            out.length = end - start;
            out.start = start;
        } else {
            const most = clip.source ? clip.start + clip.source.length - clip.offset : project.length;
            out.length = Math.round(Math.max(clip.start + MIN_LENGTH, Math.min(most, project.length, end + d))) - clip.start;
        }
        return out;
    },

    trim(project, clips, side, d) {
        const edit = { label: "Resize", clips: [] };
        for (const c of clips) {
            const to = Edits.trimState(project, c, side, d, {});
            if (to.start != c.start || to.length != c.length) edit.clips.push({ clip: c, from: stateOf(c), to });
        }
        return edit;
    },

    // The clips that are at |pos| cut in two there
    split(project, clips, pos) {
        const edit = { label: "Split", clips: [], added: [] };
        pos = Math.round(pos);
        for (const c of clips) {
            if (pos - c.start < MIN_LENGTH || c.start + c.length - pos < MIN_LENGTH) continue;
            const to = stateOf(c), right = c.clone();
            to.length = pos - c.start;
            right.start = pos;
            right.length = c.start + c.length - pos;
            right.offset = c.offset + to.length;
            edit.clips.push({ clip: c, from: stateOf(c), to });
            edit.added.push(right);
        }
        return edit;
    },

    remove(project, clips) {
        return { label: "Delete", removed: Array.from(clips) };
    },

    // Copies right after the clips, as one block
    duplicate(project, clips) {
        let first = Infinity, last = 0;
        for (const c of clips) {
            first = Math.min(first, c.start);
            last = Math.max(last, c.start + c.length);
        }
        const edit = Edits.move(project, clips, last - first, 0, true);
        edit.label = "Duplicate";
        return edit;
    },

    // Muted if one of them sounds, else heard again
    mute(project, clips) {
        const edit = { label: "Mute", clips: [] };
        let any = false;
        for (const c of clips) any = any || !c.muted;
        for (const c of clips) {
            if (c.muted == any) continue;
            const to = stateOf(c);
            to.muted = any;
            edit.clips.push({ clip: c, from: stateOf(c), to });
        }
        return edit;
    },

    loop(project, start, end, on) {
        const loop = project.loop, sets = [];
        const set = (key, to) => { if (loop[key] !== to) sets.push({ object: loop, key, from: loop[key], to }); };
        set("start", Math.round(start));
        set("end", Math.round(end));
        set("on", on);
        return { label: "Loop", sets };
    },

    // The points of the automation of a track as they must be: [[position, value]...], sorted
    automation(track, points, label) {
        return {
            label: label || "Automation", automation: [track],
            sets: [{ object: track.automation, key: "points", from: track.automation.points, to: points }],
        };
    },

    // The markers as they must be: [{ pos, name }], sorted here
    markers(project, markers, label) {
        const to = markers.slice().sort((a, b) => a.pos - b.pos);
        return { label: label || "Marker", sets: [{ object: project, key: "markers", from: project.markers, to }] };
    },
};

DAW.History = History;
DAW.Edits = Edits;

})();
