/*
 * S3M: Scream Tracker 3, as its replayer does it:
 * - periods of 14317056 / Hz from the C2SPD of each sample (the Amiga table times 4);
 * - one memory of the last parameter for D, E, F, I, J, K, L, Q, R and S, another one for G, a third for H and U;
 * - the fine and extra fine slides (DxF/DFx, EFx/EEx, FFx/FEx) at the first tick, the others at the next ones,
 *   or at all of them when the module asks for the fast volume slides (or comes from ST 3.00);
 * - the limits of the Amiga when the module asks for them, the default panning of its header.
 * Its AdLib instruments aren't played.
 *
 * Cells: note 1..96 (key + 1, C-4 is key 48), 97 is a cut (^^^). Volume: 0x10 + 0..64. Effect: 1..26 for A..Z.
 *
 * Self-contained: sent as text to the audio thread (see core.js).
 */
function TrackerS3M(core) {
    "use strict";

    const NOTES = [1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907];
    const FINETUNE = [7895, 7941, 7985, 8046, 8107, 8169, 8232, 8280, 8363, 8413, 8463, 8529, 8581, 8651, 8723, 8757];
    const SINE = new Int16Array(64);
    for (let i = 0; i < 64; i++) SINE[i] = Math.round(255 * Math.sin(2 * Math.PI * i / 64));
    const A = 1, B = 2, C = 3, D = 4, E = 5, F = 6, G = 7, H = 8, I = 9, J = 10, K = 11, L = 12, O = 15, Q = 17, R = 18, S = 19, T = 20, U = 21, V = 22, X = 24;

    const detect = (b) => b.length > 0x60 && b[0x2C] === 0x53 && b[0x2D] === 0x43 && b[0x2E] === 0x52 && b[0x2F] === 0x4D;
    const u16 = (b, o) => b[o] | (b[o + 1] << 8);
    const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

    function load(b) {
        const orders = u16(b, 0x20), instruments = u16(b, 0x22), patterns = u16(b, 0x24), flags = u16(b, 0x26);
        const version = u16(b, 0x28), signed = u16(b, 0x2A) === 1, master = b[0x33];
        const song = {
            type: "s3m", title: core.text(b, 0, 28), channels: 0,
            speed: b[0x31] || 6, bpm: b[0x32] >= 0x21 ? b[0x32] : 125, globalVolume: Math.min(64, b[0x30]),
            masterVolume: master & 0x7F, stereo: !!(master & 0x80),
            fastSlides: !!(flags & 64) || version === 0x1300, amigaLimits: !!(flags & 16),
            restart: 0, orders: null, patterns: [], samples: [null], instruments: null, pans: []
        };

        // The channels that play samples, in the order of their slots
        const slot = new Int8Array(32).fill(-1);
        for (let i = 0; i < 32; i++) {
            const type = b[0x40 + i];
            if (type < 16) {
                slot[i] = song.channels++;
                song.pans.push(song.stereo ? (type < 8 ? 3 : 12) : 7.5);
            }
        }
        if (!song.channels) { song.channels = 1; song.pans.push(7.5); }

        let at = 0x60;
        /*
         * 254 is a marker that is skipped. 255 ends the song, but what follows is kept: some modules have several
         * parts there, that the demo they were made for chose itself (Second Reality). The player comes back to
         * the start of the part it's in.
         */
        const list = [];
        for (let i = 0; i < orders; i++) { const o = b[at + i]; if (o !== 254) list.push(o); }
        while (list.length && list[list.length - 1] === 255) list.pop();
        while (list.length && list[0] === 255) list.shift();
        song.orders = new Uint8Array(list.length ? list : [0]);
        at += orders;
        const insAt = at, patAt = at + instruments * 2, panAt = patAt + patterns * 2;
        if (b[0x35] === 252) {
            for (let i = 0; i < 32; i++) {
                const v = b[panAt + i];
                if ((v & 0x20) && slot[i] >= 0 && song.stereo) song.pans[slot[i]] = v & 0x0F;
            }
        }

        for (let i = 0; i < instruments; i++) {
            const h = u16(b, insAt + i * 2) * 16;
            const s = { name: core.text(b, h + 0x30, 28), pcm: new Float32Array(0), length: 0, loopStart: 0, loopLength: 0, loopType: 0, volume: 0, c5speed: 8363, bits: 8, pan: 0 };
            song.samples.push(s);
            if (!h || b[h] !== 1) continue;
            const data = ((b[h + 0x0D] << 16) | u16(b, h + 0x0E)) * 16;
            let length = u32(b, h + 0x10);
            const loopBegin = u32(b, h + 0x14), loopEnd = u32(b, h + 0x18), f = b[h + 0x1F];
            const wide = !!(f & 4), bytes = wide ? 2 : 1;
            if (data + length * bytes > b.length) length = Math.max(0, Math.floor((b.length - data) / bytes));
            const pcm = new Float32Array(length);
            if (wide) {
                for (let k = 0; k < length; k++) {
                    const v = u16(b, data + k * 2);
                    pcm[k] = (signed ? (v << 16 >> 16) : v - 32768) / 32768;
                }
            } else {
                for (let k = 0; k < length; k++) pcm[k] = (signed ? (b[data + k] << 24 >> 24) : b[data + k] - 128) / 128;
            }
            s.pcm = pcm;
            s.length = length;
            s.bits = wide ? 16 : 8;
            s.volume = Math.min(64, b[h + 0x1C]);
            s.c5speed = u32(b, h + 0x20) || 8363;
            if ((f & 1) && loopEnd > loopBegin && loopBegin < length) {
                s.loopType = 1;
                s.loopStart = loopBegin;
                s.loopLength = Math.min(loopEnd, length) - loopBegin;
            }
        }

        const N = song.channels;
        for (let p = 0; p < patterns; p++) {
            const data = new Uint8Array(64 * N * 5);
            const h = u16(b, patAt + p * 2) * 16;
            song.patterns.push({ rows: 64, data: data });
            if (!h) continue;
            let q = h + 2, row = 0;
            const end = Math.min(b.length, h + 2 + u16(b, h));
            while (row < 64 && q < end) {
                const what = b[q++];
                if (!what) { row++; continue; }
                const c = slot[what & 31], o = c >= 0 ? (row * N + c) * 5 : -1;
                if (what & 32) {
                    const note = b[q++], ins = b[q++];
                    if (o >= 0) {
                        data[o] = note === 254 ? 97 : note === 255 ? 0 : Math.min(96, (note >> 4) * 12 + (note & 15) + 1);
                        data[o + 1] = ins;
                    }
                }
                if (what & 64) { const v = b[q++]; if (o >= 0 && v <= 64) data[o + 2] = 0x10 + v; }
                if (what & 128) {
                    const cmd = b[q++], info = b[q++];
                    if (o >= 0) { data[o + 3] = cmd > 26 ? 0 : cmd; data[o + 4] = info; }
                }
            }
        }
        return song;
    }

    function create(song) {
        const N = song.channels;
        const MIN = song.amigaLimits ? 452 : 64, MAX = song.amigaLimits ? 3424 : 32767;
        const visited = core.Visited(song.orders.length);
        const p = { pos: 0, row: 0, count: 0, speed: 6, bpm: 125, pattern: 0, ended: false, looped: false, channels: [], globalVolume: 64 };
        let jumpPos = -1, breakRow = -1, loopTo = -1, loopRow = 0, loopCount = 0, delayRows = 0, delaying = false, rowsPlayed = 0, started = false;

        function Channel(i) {
            return {
                index: i, pan: song.pans[i],
                note: 0, ins: 0, vol: 0, cmd: 0, info: 0,
                sample: null, c5speed: 8363, key: 0,
                period: 0, out: 0, volume: 0, outVolume: 0,
                mem: 0, portaSpeed: 0, target: 0, vibMem: 0, vibPos: 0, tremPos: 0, vibWave: 0, tremWave: 0,
                offset: 0, retrig: 0, tremor: 0, tremorOn: true, cut: false, playing: false
            };
        }

        function periodOf(c, key) {
            const speed = c.c5speed || 8363;
            return Math.floor(8363 * ((NOTES[key % 12] * 16) >> Math.floor(key / 12)) / speed);
        }

        const clamp = (c) => { if (c.period < MIN) c.period = MIN; if (c.period > MAX) c.period = MAX; };

        function start(c, offset) {
            const s = c.sample;
            if (!s || !s.length) { core.trigger(c.index, null, 0); c.playing = false; return; }
            core.trigger(c.index, s, offset || 0);
            c.playing = true;
            c.cut = false;
        }

        function wave(type, pos) {
            pos &= 63;
            switch (type & 3) {
                case 1: return 255 - pos * 8;                   // a ramp down
                case 2: return pos < 32 ? 255 : -255;           // a square
                default: return SINE[pos];
            }
        }

        function volumeSlide(c, info, first) {
            const hi = info >> 4, lo = info & 15;
            if (lo === 0x0F && hi) { if (first) c.volume += hi; }
            else if (hi === 0x0F && lo) { if (first) c.volume -= lo; }
            else if (first && !song.fastSlides) return;
            else if (!lo) c.volume += hi;
            else c.volume -= lo;
            c.volume = c.volume < 0 ? 0 : c.volume > 64 ? 64 : c.volume;
            c.outVolume = c.volume;
        }

        function tonePorta(c) {
            if (!c.target || !c.period) return;
            const d = c.portaSpeed * 4;
            if (c.period < c.target) { c.period += d; if (c.period > c.target) c.period = c.target; }
            else if (c.period > c.target) { c.period -= d; if (c.period < c.target) c.period = c.target; }
            c.out = c.period;
        }

        function vibrato(c, shift) {
            c.out = c.period + ((wave(c.vibWave, c.vibPos) * (c.vibMem & 15)) >> shift);
            c.vibPos = (c.vibPos + (c.vibMem >> 4)) & 63;
        }

        function retrigVolume(c, how) {
            let v = c.volume;
            switch (how) {
                case 1: v -= 1; break; case 2: v -= 2; break; case 3: v -= 4; break; case 4: v -= 8; break; case 5: v -= 16; break;
                case 6: v = (v * 2 / 3) | 0; break; case 7: v >>= 1; break;
                case 9: v += 1; break; case 10: v += 2; break; case 11: v += 4; break; case 12: v += 8; break; case 13: v += 16; break;
                case 14: v = (v * 3 / 2) | 0; break; case 15: v *= 2; break;
            }
            c.volume = c.outVolume = v < 0 ? 0 : v > 64 ? 64 : v;
        }

        // The note, the sample and the volume of a cell
        function playNote(c) {
            const tone = c.cmd === G || c.cmd === L;
            if (c.ins) {
                const s = song.samples[c.ins];
                if (s && s.length) {
                    c.sample = s;
                    c.c5speed = s.c5speed;
                    c.volume = c.outVolume = s.volume;
                } else if (s) {
                    c.sample = s;
                }
            }
            if (c.note === 97) {
                c.cut = true;
                c.playing = false;
                core.stopVoice(c.index);
            } else if (c.note) {
                c.key = c.note - 1;
                const period = periodOf(c, c.key);
                if (tone && c.playing) {
                    c.target = period;
                } else {
                    c.period = c.out = period;
                    clamp(c);
                    c.target = period;
                    if (!(c.vibWave & 4)) c.vibPos = 0;
                    if (!(c.tremWave & 4)) c.tremPos = 0;
                    c.retrig = 0;
                    let offset = 0;
                    if (c.cmd === O) {
                        if (c.info) c.offset = c.info;
                        offset = c.offset * 256;
                        const s = c.sample;
                        // past the end: Scream Tracker starts in the loop, or plays nothing
                        if (s && offset >= s.length) offset = s.unit ? s.loopStart : s.length;
                    }
                    start(c, offset);
                }
            }
            if (c.vol) c.volume = c.outVolume = c.vol - 0x10;
        }

        function special(c, info, first) {
            const x = info & 15;
            switch (info >> 4) {
                case 0x2: if (first) { c.c5speed = FINETUNE[x]; } break;
                case 0x3: if (first) c.vibWave = x; break;
                case 0x4: if (first) c.tremWave = x; break;
                case 0x8: if (first && song.stereo) c.pan = x; break;
                case 0xB:
                    // one loop for the whole pattern in Scream Tracker, not one per channel
                    if (!first || delaying) break;
                    if (!x) { loopRow = p.row; break; }
                    if (!loopCount) loopCount = x;
                    else if (!--loopCount) { loopRow = p.row + 1; break; }
                    loopTo = loopRow;
                    break;
                case 0xC: if (p.count === x && x) { c.volume = c.outVolume = 0; c.cut = true; c.playing = false; core.stopVoice(c.index); } break;
                case 0xD: if (p.count === x && x) playNote(c); break;
                case 0xE: if (first && !delaying) { delayRows = x; delaying = x > 0; } break;
            }
        }

        // The effect of a cell at a tick. first: the first tick of the row
        function effect(c, first) {
            let info = c.info;
            switch (c.cmd) {
                case A: if (first && info) p.speed = info; return;
                case B: if (first) { jumpPos = info; if (breakRow < 0) breakRow = 0; } return;
                case C: if (first) { breakRow = (info >> 4) * 10 + (info & 15); if (breakRow > 63) breakRow = 0; } return;
                case T: if (first && info >= 0x21) p.bpm = info; return;
                case V: if (first && info <= 64) p.globalVolume = info; return;
                case X: if (first && info <= 0x80 && song.stereo) c.pan = info * 15 / 0x80; return;
                case G: if (first) { if (info) c.portaSpeed = info; } else tonePorta(c); return;
                case H: case U:
                    if (first) {
                        if (info & 0x0F) c.vibMem = (c.vibMem & 0xF0) | (info & 0x0F);
                        if (info & 0xF0) c.vibMem = (c.vibMem & 0x0F) | (info & 0xF0);
                    } else vibrato(c, c.cmd === U ? 7 : 5);
                    return;
                case O: return;
            }
            // the others share the memory of their last parameter
            if (info) c.mem = info; else info = c.mem;
            switch (c.cmd) {
                case D: volumeSlide(c, info, first); break;
                case E:
                    if (info >= 0xF0) { if (first) c.period += (info & 15) * 4; }
                    else if (info >= 0xE0) { if (first) c.period += info & 15; }
                    else if (!first) c.period += info * 4;
                    clamp(c);
                    c.out = c.period;
                    break;
                case F:
                    if (info >= 0xF0) { if (first) c.period -= (info & 15) * 4; }
                    else if (info >= 0xE0) { if (first) c.period -= info & 15; }
                    else if (!first) c.period -= info * 4;
                    clamp(c);
                    c.out = c.period;
                    break;
                case I: {
                    // tremor: the note is heard for x + 1 ticks, then silent for y + 1
                    if (c.tremor > 0) c.tremor--;
                    else {
                        c.tremorOn = !c.tremorOn;
                        c.tremor = c.tremorOn ? info >> 4 : info & 15;
                    }
                    c.outVolume = c.tremorOn ? c.volume : 0;
                    break;
                }
                case J: {
                    const t = p.count % 3;
                    c.out = !t ? c.period : periodOf(c, Math.min(95, c.key + (t === 1 ? info >> 4 : info & 15)));
                    break;
                }
                case K: if (!first) vibrato(c, 5); volumeSlide(c, info, first); break;
                case L: if (!first) tonePorta(c); volumeSlide(c, info, first); break;
                case Q:
                    if (first && !c.note) c.retrig++;
                    else if (!first) c.retrig++;
                    if ((info & 15) && c.retrig >= (info & 15)) {
                        c.retrig = 0;
                        retrigVolume(c, info >> 4);
                        start(c, 0);
                    }
                    break;
                case R: {
                    if (first) break;
                    const v = c.volume + ((wave(c.tremWave, c.tremPos) * (info & 15)) >> 6);
                    c.outVolume = v < 0 ? 0 : v > 64 ? 64 : v;
                    c.tremPos = (c.tremPos + (info >> 4)) & 63;
                    break;
                }
                case S: special(c, info, first); break;
            }
        }

        function newRow() {
            const pi = song.orders[p.pos], pat = song.patterns[pi];
            if (visited.mark(p.pos, p.row)) {
                p.looped = true;
                if (!core.loop) { p.ended = true; return; }
                visited.clear();
                visited.mark(p.pos, p.row);
            }
            p.pattern = pi;
            core.rowStarts(p.pos, p.row, pi);
            rowsPlayed++;
            const d = pat ? pat.data : null;
            for (let i = 0, o = p.row * N * 5; i < N; i++, o += 5) {
                const c = p.channels[i];
                c.note = d ? d[o] : 0; c.ins = d ? d[o + 1] : 0; c.vol = d ? d[o + 2] : 0; c.cmd = d ? d[o + 3] : 0; c.info = d ? d[o + 4] : 0;
                // without vibrato, tremolo or tremor the channel is back to its own period and volume
                if (c.cmd !== H && c.cmd !== U && c.cmd !== K && c.cmd !== J) c.out = c.period;
                if (c.cmd !== R && c.cmd !== I) { c.outVolume = c.volume; c.tremorOn = true; c.tremor = 0; }
                // a delayed note is played at its tick
                if (!(c.cmd === S && (c.info >> 4) === 0xD && (c.info & 15))) playNote(c);
                if (c.cmd) effect(c, true);
            }
        }

        // The end of the song, or of one of its parts: back to where the part starts
        function wrap() {
            if (p.pos < song.orders.length && song.orders[p.pos] !== 255) return;
            let start = Math.min(p.pos, song.orders.length) - 1;
            while (start >= 0 && song.orders[start] !== 255) start--;
            p.pos = start + 1;
            if (!core.loop) { p.looped = true; p.ended = true; }
        }

        // The row after this one: a jump, a break, a loop, or the next
        function advance() {
            if (loopTo >= 0) {
                visited.unmark(p.pos, loopTo, p.row);
                p.row = loopTo;
                loopTo = -1; jumpPos = -1; breakRow = -1;
                return;
            }
            if (jumpPos >= 0 || breakRow >= 0) {
                const row = breakRow >= 0 ? breakRow : 0;
                loopRow = 0;
                if (core.mode !== "pattern") {
                    p.pos = jumpPos >= 0 ? jumpPos : p.pos + 1;
                    wrap();
                }
                p.row = row;
                jumpPos = -1; breakRow = -1;
                return;
            }
            if (++p.row >= 64) {
                p.row = 0;
                loopRow = 0;
                if (core.mode !== "pattern") { p.pos++; wrap(); }
            }
        }

        function output() {
            const scale = p.globalVolume / 64 * song.masterVolume / 48 / 64;
            for (let i = 0; i < N; i++) {
                const c = p.channels[i];
                core.setFrequency(i, c.out > 0 ? 14317056 / c.out : 0);
                core.setVolume(i, c.cut ? 0 : c.outVolume * scale, (c.pan - 7.5) / 7.5, false);
            }
        }

        p.reset = function(pos, row) {
            p.channels = [];
            for (let i = 0; i < N; i++) p.channels.push(Channel(i));
            p.pos = Math.max(0, Math.min(song.orders.length - 1, pos));
            if (song.orders[p.pos] === 255) p.pos++;
            p.row = Math.max(0, Math.min(63, row));
            p.speed = song.speed;
            p.bpm = song.bpm;
            p.globalVolume = song.globalVolume || 64;
            p.count = 0;
            p.ended = false;
            p.looped = false;
            jumpPos = -1; breakRow = -1; loopTo = -1; loopRow = 0; loopCount = 0; delayRows = 0; delaying = false; rowsPlayed = 0; started = false;
            visited.clear();
        };

        p.tick = function(playing) {
            if (!playing || p.ended) return;
            if (!started) {
                started = true;
                p.count = 0;
                newRow();
            } else if (++p.count >= p.speed) {
                p.count = 0;
                if (delayRows > 0) {
                    // the row again, without its notes
                    delayRows--;
                    for (let i = 0; i < N; i++) { const c = p.channels[i]; if (c.cmd) effect(c, true); }
                } else {
                    if (core.mode === "row" && rowsPlayed) { core.playing = false; return; }
                    delaying = false;
                    advance();
                    if (!p.ended) newRow();
                }
            } else {
                for (let i = 0; i < N; i++) { const c = p.channels[i]; if (c.cmd) effect(c, false); }
            }
            if (p.ended) { core.playing = false; return; }
            output();
        };

        p.jam = function(ch, ins, key, volume) {
            const c = p.channels[ch], s = song.samples[ins];
            if (!c || !s) return;
            c.sample = s; c.c5speed = s.c5speed; c.key = key;
            c.volume = c.outVolume = volume === undefined ? s.volume : volume;
            c.period = c.out = periodOf(c, Math.max(0, Math.min(95, key)));
            c.cmd = 0;
            start(c, 0);
            output();
        };

        p.release = function(ch) {
            const c = p.channels[ch];
            if (c) { c.cut = true; c.playing = false; }
            core.stopVoice(ch);
        };

        p.state = function(ch) {
            const c = p.channels[ch];
            return c ? { period: c.out, volume: c.outVolume / 64 } : null;
        };

        p.reset(0, 0);
        return p;
    }

    core.formats.push({ name: "s3m", detect: detect, load: load, create: create });
}

if (typeof module !== "undefined") module.exports = TrackerS3M;
