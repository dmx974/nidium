/*
 * MOD: the ProTracker replayer (2.3), ported with its order of operations and its quirks, since the classics were
 * written by ear on it:
 * - the periods of its 16 finetune tables, as they are (they aren't an exact curve);
 * - what a tick does, in the order of mt_music: effects, then the row, then the position;
 * - a sample number without note changes the sample at the end of the one that plays (Paula keeps its pointers);
 * - a loop that starts at 0 plays the whole sample once before it loops;
 * - 9xx with a note is applied twice to the start of the next notes without sample number;
 * - Fxx over 1F is a tempo, unless the module was made for the vertical blank (see load());
 * - the ramp of the tremolo follows the position of the vibrato, the vibrato and the tremolo are reset by a note
 *   unless E4x/E7x say otherwise, the fine slides are played again by a pattern delay, EFx inverts the loop...
 *
 * Modules with more than 4 channels (xCHN, xxCH) come from PC trackers: same effects, but 8 octaves, wider limits
 * and the clock of the PC players.
 *
 * Self-contained: sent as text to the audio thread (see core.js).
 */
function TrackerMOD(core) {
    "use strict";

    // The periods of ProTracker: finetune 0..7, then -8..-1. 3 octaves, C-1 to B-3.
    const PT = [
        856,808,762,720,678,640,604,570,538,508,480,453,428,404,381,360,339,320,302,285,269,254,240,226,214,202,190,180,170,160,151,143,135,127,120,113,
        850,802,757,715,674,637,601,567,535,505,477,450,425,401,379,357,337,318,300,284,268,253,239,225,213,201,189,179,169,159,150,142,134,126,119,113,
        844,796,752,709,670,632,597,563,532,502,474,447,422,398,376,355,335,316,298,282,266,251,237,224,211,199,188,177,167,158,149,141,133,125,118,112,
        838,791,746,704,665,628,592,559,528,498,470,444,419,395,373,352,332,314,296,280,264,249,235,222,209,198,187,176,166,157,148,140,132,125,118,111,
        832,785,741,699,660,623,588,555,524,495,467,441,416,392,370,350,330,312,294,278,262,247,233,220,208,196,185,175,165,156,147,139,131,124,117,110,
        826,779,736,694,655,619,584,551,520,491,463,437,413,390,368,347,328,309,292,276,260,245,232,219,206,195,184,174,164,155,146,138,130,123,116,109,
        820,774,730,689,651,614,580,547,516,487,460,434,410,387,365,345,325,307,290,274,258,244,230,217,205,193,183,172,163,154,145,137,129,122,115,109,
        814,768,725,684,646,610,575,543,513,484,457,431,407,384,363,342,323,305,288,272,256,242,228,216,204,192,181,171,161,152,144,136,128,121,114,108,
        907,856,808,762,720,678,640,604,570,538,508,480,453,428,404,381,360,339,320,302,285,269,254,240,226,214,202,190,180,170,160,151,143,135,127,120,
        900,850,802,757,715,675,636,601,567,535,505,477,450,425,401,379,357,337,318,300,284,268,253,238,225,212,200,189,179,169,159,150,142,134,126,119,
        894,844,796,752,709,670,632,597,563,532,502,474,447,422,398,376,355,335,316,298,282,266,251,237,223,211,199,188,177,167,158,149,141,133,125,118,
        887,838,791,746,704,665,628,592,559,528,498,470,444,419,395,373,352,332,314,296,280,264,249,235,222,209,198,187,176,166,157,148,140,132,125,118,
        881,832,785,741,699,660,623,588,555,524,494,467,441,416,392,370,350,330,312,294,278,262,247,233,220,208,196,185,175,165,156,147,139,131,123,117,
        875,826,779,736,694,655,619,584,551,520,491,463,437,413,390,368,347,328,309,292,276,260,245,232,219,206,195,184,174,164,155,146,138,130,123,116,
        868,820,774,730,689,651,614,580,547,516,487,460,434,410,387,365,345,325,307,290,274,258,244,230,217,205,193,183,172,163,154,145,137,129,122,115,
        862,814,768,725,684,646,610,575,543,513,484,457,431,407,384,363,342,323,305,288,272,256,242,228,216,203,192,181,171,161,152,144,136,128,121,114
    ];
    const SINE = [0,24,49,74,97,120,141,161,180,197,212,224,235,244,250,253,255,253,250,244,235,224,212,197,180,161,141,120,97,74,49,24];
    const FUNK = [0,5,6,7,8,10,11,13,16,19,22,26,32,43,64,128];
    const KEYS = 120;           // the notes of a cell: key 36 is C-1 of ProTracker (period 856), key 48 its C-2
    const SIGNATURES = /^(M\.K\.|M!K!|M&K!|N\.T\.|FLT4|[1-9]CHN|[1-9][0-9]C[HN]|CD81|OKTA)$/;

    /*
     * The period of each key for the 16 finetunes: the tables of ProTracker for its 3 octaves, the curve they
     * follow elsewhere.
     */
    const periods = new Uint16Array(16 * KEYS);
    for (let ft = 0; ft < 16; ft++) {
        const tune = ft < 8 ? ft : ft - 16;
        for (let k = 0; k < KEYS; k++) {
            periods[ft * KEYS + k] = k >= 36 && k < 72 ? PT[ft * 36 + k - 36]
                : Math.max(1, Math.round(856 * Math.pow(2, (36 - k) / 12 - tune / 96)));
        }
    }

    function signature(b) {
        if (b.length < 1084 + 1024) return null;
        const sig = String.fromCharCode(b[1080], b[1081], b[1082], b[1083]);
        return SIGNATURES.test(sig) ? sig : null;
    }

    function load(b) {
        const sig = signature(b);
        const channels = /^[1-9]CHN/.test(sig) ? +sig[0] : /^[1-9][0-9]C/.test(sig) ? +sig.slice(0, 2) : sig === "CD81" || sig === "OKTA" ? 8 : 4;
        const strict = channels === 4;
        const song = {
            type: "mod", signature: sig, title: core.text(b, 0, 20), channels: channels, strict: strict,
            speed: 6, bpm: 125, restart: 0, linear: false,
            vblank: false,          // the ticks follow the screen (50 Hz), Fxx only sets the speed
            orders: null, patterns: [], samples: [null], instruments: null
        };

        const len = Math.max(1, Math.min(128, b[950]));
        song.orders = new Uint8Array(len);
        let count = 0;
        // ProTracker looks at the 128 positions to count the patterns, also after the end of the song
        for (let i = 0; i < 128; i++) {
            if (i < len) song.orders[i] = b[952 + i];
            if (b[952 + i] > count && b[952 + i] < 128) count = b[952 + i];
        }
        count++;
        song.restart = b[951] < len ? b[951] : 0;

        let at = 1084;
        for (let p = 0; p < count; p++) {
            const data = new Uint8Array(64 * channels * 5);
            for (let i = 0; i < 64 * channels; i++, at += 4) {
                if (at + 4 > b.length) break;
                const period = ((b[at] & 0x0F) << 8) | b[at + 1];
                let note = 0;
                if (period) {
                    // the key of the nearest period of the table without finetune
                    let k = Math.round(36 + 12 * Math.log2(856 / period));
                    k = Math.max(0, Math.min(KEYS - 1, k));
                    note = k + 1;
                }
                data[i * 5] = note;
                data[i * 5 + 1] = (b[at] & 0xF0) | (b[at + 2] >> 4);
                data[i * 5 + 3] = b[at + 2] & 0x0F;
                data[i * 5 + 4] = b[at + 3];
                /*
                 * Fxx over 1F is a tempo for ProTracker (the CIA timer). The trackers before it count on the
                 * vertical blank and ignore it: a "tempo" nobody would ask for (under 64) tells such a module.
                 */
                if ((b[at + 2] & 0x0F) === 0xF && b[at + 3] >= 0x20 && b[at + 3] < 0x40) song.vblank = true;
            }
            song.patterns.push({ rows: 64, data: data });
        }

        for (let i = 0; i < 31; i++) {
            const h = 20 + i * 30;
            let length = ((b[h + 22] << 8) | b[h + 23]) * 2;
            const loopStart = ((b[h + 26] << 8) | b[h + 27]) * 2, loopLength = ((b[h + 28] << 8) | b[h + 29]) * 2;
            if (at + length > b.length) length = Math.max(0, b.length - at);
            const pcm = new Float32Array(length);
            for (let k = 0; k < length; k++) pcm[k] = (b[at + k] << 24 >> 24) / 128;
            at += length;
            const looped = loopLength > 2 && loopStart < length;
            song.samples.push({
                name: core.text(b, h, 22), pcm: pcm, length: length, bits: 8,
                loopStart: looped ? loopStart : 0, loopLength: looped ? Math.min(loopLength, length - loopStart) : 0,
                loopType: looped ? 1 : 0, fullAttack: strict,
                volume: Math.min(64, b[h + 25]), finetune: b[h + 24] & 0x0F, pan: 0
            });
        }
        return song;
    }

    function create(song) {
        const N = song.channels, strict = song.strict;
        const MIN = strict ? 113 : 28, MAX = strict ? 856 : 3424;
        const visited = core.Visited(song.orders.length);
        const p = {
            pos: 0, row: 0, count: 0, speed: 6, bpm: 125, pattern: 0, ended: false, looped: false,
            channels: []
        };
        let breakPos = 0, breakFlag = false, jumpFlag = false, delay = 0, delay2 = 0, rowsPlayed = 0, ending = false;

        function Channel(i) {
            return {
                index: i, pan: (i & 3) === 0 || (i & 3) === 3 ? -1 : 1,
                note: 0, cmd: 0, param: 0,
                sample: null, start: 0, length: 0,
                period: 0, out: 0, finetune: 0, volume: 0, outVolume: 0,
                portDir: 0, portSpeed: 0, wanted: 0,
                vibCmd: 0, vibPos: 0, tremCmd: 0, tremPos: 0, wave: 0, glissFunk: 0,
                offset: 0, loopRow: 0, loopCount: 0, funkOffset: 0, wavePos: 0
            };
        }

        const table = (c) => c.finetune * KEYS;
        // the first key of the table whose period isn't over this one (ProTracker searches its tables this way)
        function keyOf(c, period) {
            const t = table(c), from = strict ? 36 : 0, to = strict ? 72 : KEYS;
            for (let k = from; k < to; k++) if (period >= periods[t + k]) return k;
            return -1;
        }
        // The period some keys above a key. ProTracker reads past its table of 36 notes: in the next finetune.
        function periodAbove(c, k, add) {
            if (!strict) return periods[table(c) + Math.min(KEYS - 1, k + add)];
            const i = c.finetune * 36 + k - 36 + add;
            return i < PT.length ? PT[i] : 0;
        }

        function start(c) {
            const s = c.sample;
            if (!s || !s.length) { core.trigger(c.index, null, 0); return; }
            // an offset over the sample leaves 2 bytes to play: only the loop is heard
            if (c.length <= 2) core.trigger(c.index, s, s.unit ? s.wrapAt - s.unit : s.length);
            else core.trigger(c.index, s, c.start);
        }

        function portaUp(c, amount) {
            c.period -= amount;
            if (c.period < MIN) c.period = MIN;
            c.out = c.period;
        }

        function portaDown(c, amount) {
            c.period += amount;
            if (c.period > MAX) c.period = MAX;
            c.out = c.period;
        }

        function setTonePorta(c, key) {
            c.wanted = periods[table(c) + key];
            c.portDir = 0;
            if (c.period === c.wanted) c.wanted = 0;
            else if (c.period > c.wanted) c.portDir = 1;
        }

        function tonePorta(c) {
            if (!c.wanted) return;
            if (c.portDir) {
                c.period -= c.portSpeed;
                if (c.period <= c.wanted) { c.period = c.wanted; c.wanted = 0; }
            } else {
                c.period += c.portSpeed;
                if (c.period >= c.wanted) { c.period = c.wanted; c.wanted = 0; }
            }
            c.out = c.period;
            if (c.glissFunk & 0x0F) {
                const k = keyOf(c, c.period);
                if (k >= 0) c.out = periods[table(c) + k];
            }
        }

        // The value (0..255) of the vibrato or of the tremolo at a position
        function wave(type, pos, signPos) {
            const i = (pos >> 2) & 0x1F;
            if (type === 0) return SINE[i];
            if (type === 1) return signPos & 0x80 ? 255 - (i << 3) : i << 3;
            return 255;
        }

        function vibrato(c) {
            const d = (wave(c.wave & 3, c.vibPos, c.vibPos) * (c.vibCmd & 15)) >> 7;
            c.out = c.vibPos & 0x80 ? c.period - d : c.period + d;
            c.vibPos = (c.vibPos + ((c.vibCmd >> 2) & 0x3C)) & 0xFF;
        }

        function tremolo(c) {
            // the ramp reads the sign of the position of the vibrato: a slip of ProTracker that is part of it
            const d = (wave((c.wave >> 4) & 3, c.tremPos, c.vibPos) * (c.tremCmd & 15)) >> 6;
            let v = c.tremPos & 0x80 ? c.volume - d : c.volume + d;
            c.outVolume = v < 0 ? 0 : v > 64 ? 64 : v;
            c.tremPos = (c.tremPos + ((c.tremCmd >> 2) & 0x3C)) & 0xFF;
        }

        function volumeSlide(c) {
            const up = c.param >> 4;
            if (up) c.volume = Math.min(64, c.volume + up);
            else c.volume = Math.max(0, c.volume - (c.param & 15));
            c.outVolume = c.volume;
        }

        function sampleOffset(c) {
            if (c.param) c.offset = c.param;
            const o = c.offset * 256;
            if (o >= c.length) c.length = 2;
            else { c.length -= o; c.start += o; }
        }

        // EFx: every so often, the next byte of the loop is inverted
        function funk(c) {
            const speed = c.glissFunk >> 4, s = c.sample;
            if (!speed) return;
            c.funkOffset += FUNK[speed];
            if (c.funkOffset < 128) return;
            c.funkOffset = 0;
            if (!s || !s.unit) return;
            if (++c.wavePos >= s.loopLength) c.wavePos = 0;
            if (!core.scanning) core.invertLoopSample(s, c.wavePos);
        }

        function extended(c) {
            const x = c.param & 15;
            switch (c.param >> 4) {
                case 0x0: core.ledByModule = !(x & 1); break;
                case 0x1: if (!p.count) portaUp(c, x); break;
                case 0x2: if (!p.count) portaDown(c, x); break;
                case 0x3: c.glissFunk = (c.glissFunk & 0xF0) | x; break;
                case 0x4: c.wave = (c.wave & 0xF0) | x; break;
                case 0x5: c.finetune = x; break;
                case 0x6:
                    if (p.count) break;
                    if (!x) { c.loopRow = p.row; break; }
                    if (!c.loopCount) c.loopCount = x;
                    else if (!--c.loopCount) break;
                    breakPos = c.loopRow;
                    breakFlag = true;
                    visited.unmark(p.pos, c.loopRow, p.row);
                    break;
                case 0x7: c.wave = (c.wave & 0x0F) | (x << 4); break;
                case 0x9:
                    if (!x) break;
                    if (!p.count && c.note) break;
                    if (p.count % x === 0) start(c);
                    break;
                case 0xA: if (!p.count) { c.volume = Math.min(64, c.volume + x); c.outVolume = c.volume; } break;
                case 0xB: if (!p.count) { c.volume = Math.max(0, c.volume - x); c.outVolume = c.volume; } break;
                case 0xC: if (p.count === x) { c.volume = 0; c.outVolume = 0; } break;
                case 0xD: if (p.count === x && c.note) { start(c); c.out = c.period; } break;
                case 0xE: if (!p.count && !delay2) delay = x + 1; break;
                case 0xF:
                    if (p.count) break;
                    c.glissFunk = (c.glissFunk & 0x0F) | (x << 4);
                    if (x) funk(c);
                    break;
            }
        }

        // What the effect of a row does at its first tick
        function firstTick(c) {
            funk(c);
            switch (c.cmd) {
                case 0x9: sampleOffset(c); break;
                case 0xB: p.pos = c.param - 1; breakPos = 0; jumpFlag = true; break;
                case 0xC: c.volume = Math.min(64, c.param); c.outVolume = c.volume; break;
                case 0xD:
                    breakPos = (c.param >> 4) * 10 + (c.param & 15);
                    if (breakPos > 63) breakPos = 0;
                    jumpFlag = true;
                    break;
                case 0xE: extended(c); break;
                case 0xF:
                    if (!c.param) { stopSong(); break; }
                    if (c.param < 0x20) { p.speed = c.param; p.count = 0; }
                    else if (!song.vblank) p.bpm = c.param;
                    break;
                default: c.out = c.period;
            }
        }

        // ... and at the other ticks
        function otherTicks(c) {
            funk(c);
            if (!c.cmd && !c.param) { c.out = c.period; return; }
            switch (c.cmd) {
                case 0x0: {
                    const t = p.count % 3;
                    if (!t) { c.out = c.period; break; }
                    const k = keyOf(c, c.period);
                    if (k >= 0) c.out = periodAbove(c, k, t === 1 ? c.param >> 4 : c.param & 15);
                    break;
                }
                case 0x1: portaUp(c, c.param); break;
                case 0x2: portaDown(c, c.param); break;
                case 0x3: if (c.param) c.portSpeed = c.param; tonePorta(c); break;
                case 0x4:
                    if (c.param & 0x0F) c.vibCmd = (c.vibCmd & 0xF0) | (c.param & 0x0F);
                    if (c.param & 0xF0) c.vibCmd = (c.vibCmd & 0x0F) | (c.param & 0xF0);
                    vibrato(c);
                    break;
                case 0x5: tonePorta(c); volumeSlide(c); break;
                case 0x6: vibrato(c); volumeSlide(c); break;
                case 0xE: extended(c); break;
                default:
                    c.out = c.period;
                    if (c.cmd === 0x7) {
                        if (c.param & 0x0F) c.tremCmd = (c.tremCmd & 0xF0) | (c.param & 0x0F);
                        if (c.param & 0xF0) c.tremCmd = (c.tremCmd & 0x0F) | (c.param & 0xF0);
                        tremolo(c);
                    } else if (c.cmd === 0xA) volumeSlide(c);
            }
        }

        function stopSong() {
            p.looped = true;
            if (!core.loop) { p.ended = true; return; }
            p.pos = song.restart - 1;
            breakPos = 0;
            jumpFlag = true;
        }

        function playCell(c, d, o) {
            const note = d[o], ins = d[o + 1];
            c.cmd = d[o + 3];
            c.param = d[o + 4];
            c.note = note;
            if (!note && !ins && !c.cmd && !c.param) c.out = c.period;
            if (ins && ins < song.samples.length) {
                const s = song.samples[ins];
                c.sample = s;
                c.start = 0;
                // the length ProTracker gives Paula: up to the end of the loop, the whole sample when it starts at 0
                c.length = s.unit ? s.attack : s.length;
                c.finetune = s.finetune;
                c.volume = s.volume;
                c.outVolume = s.volume;
                c.wavePos = 0;
            }
            if (!note) { firstTick(c); return; }
            const key = note - 1;
            if (c.cmd === 0xE && (c.param & 0xF0) === 0x50) c.finetune = c.param & 15;
            else if (c.cmd === 3 || c.cmd === 5) { setTonePorta(c, key); firstTick(c); return; }
            else if (c.cmd === 9) firstTick(c);
            c.period = periods[table(c) + key];
            // a delayed note starts at its tick
            if (c.cmd === 0xE && (c.param & 0xF0) === 0xD0) { firstTick(c); return; }
            if (!(c.wave & 4)) c.vibPos = 0;
            if (!(c.wave & 0x40)) c.tremPos = 0;
            start(c);
            c.out = c.period;
            firstTick(c);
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
            if (!pat) return;
            const d = pat.data;
            for (let i = 0, o = p.row * N * 5; i < N; i++, o += 5) playCell(p.channels[i], d, o);
            /*
             * Paula gets the loop of each channel at every row: a sample chosen without a note is heard when the
             * one that plays reaches its end, or at once when it already did.
             */
            for (let i = 0; i < N; i++) {
                const c = p.channels[i], v = core.voices[i], s = c.sample;
                if (!s || s === v.sample) continue;
                if (v.on && !v.stopping) v.queued = s;
                else if (v.ended && s.unit) core.trigger(i, s, s.wrapAt - s.unit);
            }
        }

        function nextPosition() {
            p.row = breakPos;
            breakPos = 0;
            jumpFlag = false;
            if (core.mode === "pattern") return;
            p.pos++;
            if (p.pos >= song.orders.length || p.pos < 0) {
                p.pos = song.restart;
                // ProTracker moves to the next position while the last row still plays: the song ends after it
                if (!core.loop) { p.looped = true; ending = true; }
            }
        }

        function output() {
            const clock = strict ? (core.pal ? 3546894.6 : 3579545) : 3579364;
            for (let i = 0; i < N; i++) {
                const c = p.channels[i];
                core.setFrequency(i, c.out > 0 ? clock / c.out : 0);
                core.setVolume(i, c.outVolume / 64, c.pan, false);
            }
        }

        p.reset = function(pos, row) {
            p.channels = [];
            for (let i = 0; i < N; i++) p.channels.push(Channel(i));
            p.pos = Math.max(0, Math.min(song.orders.length - 1, pos));
            p.row = Math.max(0, Math.min(63, row));
            p.speed = song.speed;
            p.bpm = song.bpm;
            p.count = p.speed;
            p.ended = false;
            p.looped = false;
            breakPos = 0; breakFlag = false; jumpFlag = false; delay = 0; delay2 = 0; rowsPlayed = 0; ending = false;
            visited.clear();
        };

        p.step = function() {
            if (++p.count >= p.speed) {
                p.count = 0;
                // a single row was asked: it's done
                if (core.mode === "row" && rowsPlayed) { core.playing = false; return; }
                if (ending) { p.ended = true; return; }
                if (!delay2) newRow();
                else for (let i = 0; i < N; i++) otherTicks(p.channels[i]);
                if (p.ended) return;
                p.row++;
                if (delay) { delay2 = delay; delay = 0; }
                if (delay2 && --delay2) p.row--;
                if (breakFlag) { breakFlag = false; p.row = breakPos; breakPos = 0; }
                if (p.row >= 64) nextPosition();
            } else {
                for (let i = 0; i < N; i++) otherTicks(p.channels[i]);
            }
            if (jumpFlag) nextPosition();
        };

        p.tick = function(playing) {
            if (!playing || p.ended) return;
            p.step();
            if (p.ended) { core.playing = false; return; }
            output();
        };

        // A note of the keyboard: sample, key (0..119), on a channel
        p.jam = function(ch, ins, key, volume) {
            const c = p.channels[ch], s = song.samples[ins];
            if (!c || !s) return;
            c.sample = s; c.start = 0; c.length = s.unit ? s.attack : s.length;
            c.finetune = s.finetune;
            c.volume = c.outVolume = volume === undefined ? s.volume : volume;
            c.period = c.out = periods[table(c) + Math.max(0, Math.min(KEYS - 1, key))];
            c.cmd = 0; c.param = 0;
            start(c);
            output();
        };

        p.release = function(ch) {
            core.stopVoice(ch);
        };

        // For the interface: what a channel plays
        p.state = function(ch) {
            const c = p.channels[ch];
            return c ? { period: c.out, volume: c.outVolume / 64 } : null;
        };

        p.reset(0, 0);
        return p;
    }

    core.MOD = { periods: periods, KEYS: KEYS, PT: PT };
    core.formats.push({ name: "mod", detect: (b) => !!signature(b), load: load, create: create });
}

if (typeof module !== "undefined") module.exports = TrackerMOD;
