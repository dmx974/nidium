/*
 * XM: FastTracker 2, following the order of its replayer (the row, then the volume column, then the effect, then
 * the envelopes at every tick):
 * - linear periods (64 per semitone) or the Amiga ones, by the flag of the module;
 * - instruments: the sample of each key, volume and panning envelopes with sustain and loop, fadeout after the
 *   key is released, auto-vibrato with its sweep;
 * - the volume column and its effects, the memories of each effect;
 * - what FT2 does and other players often don't: a sample number alone restarts the envelopes, a note alone
 *   doesn't, the arpeggio counts the ticks backward, the row a pattern loop goes to is also where the next
 *   pattern starts (E60), Rxy at the first tick only without volume column, K00 releases at once.
 *
 * Cells: note 1..96 (key + 1, C-4 is key 48), 97 releases the key. Volume: the byte of the file. Effect: 0..35.
 *
 * Self-contained: sent as text to the audio thread (see core.js).
 */
function TrackerXM(core) {
    "use strict";

    const SINE = [0,24,49,74,97,120,141,161,180,197,212,224,235,244,250,253,255,253,250,244,235,224,212,197,180,161,141,120,97,74,49,24];
    const u16 = (b, o) => b[o] | (b[o + 1] << 8);
    const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    const i8 = (v) => v << 24 >> 24;

    function detect(b) {
        if (b.length < 336) return false;
        const sig = "Extended Module: ";
        for (let i = 0; i < sig.length; i++) if (b[i] !== sig.charCodeAt(i)) return false;
        return true;
    }

    function envelope(b, o, count, sustain, loopStart, loopEnd, flags) {
        const points = [];
        count = Math.min(12, count);
        for (let i = 0; i < count; i++) points.push({ x: u16(b, o + i * 4), y: Math.min(64, u16(b, o + i * 4 + 2)) });
        const on = !!(flags & 1) && count > 0;
        return {
            points: points, on: on,
            sustain: on && (flags & 2) && sustain < count ? sustain : -1,
            loopStart: on && (flags & 4) && loopEnd < count && loopStart <= loopEnd ? loopStart : -1,
            loopEnd: on && (flags & 4) && loopEnd < count && loopStart <= loopEnd ? loopEnd : -1
        };
    }

    function load(b) {
        const headerSize = u32(b, 60), channels = u16(b, 68), patterns = u16(b, 70), instruments = u16(b, 72);
        const song = {
            type: "xm", title: core.text(b, 17, 20), tracker: core.text(b, 38, 20), channels: Math.max(1, Math.min(64, channels)),
            speed: u16(b, 76) || 6, bpm: u16(b, 78) || 125, linear: !!(u16(b, 74) & 1),
            restart: u16(b, 66), orders: null, patterns: [], samples: [null], instruments: [null]
        };
        const length = Math.max(1, Math.min(256, u16(b, 64)));
        song.orders = new Uint8Array(length);
        for (let i = 0; i < length; i++) song.orders[i] = b[80 + i];
        if (song.restart >= length) song.restart = 0;

        const N = song.channels;
        let at = 60 + headerSize;
        for (let p = 0; p < patterns; p++) {
            const head = u32(b, at), rows = Math.max(1, Math.min(256, u16(b, at + 5))), packed = u16(b, at + 7);
            const data = new Uint8Array(rows * N * 5);
            let q = at + head;
            const end = q + packed;
            if (packed) {
                for (let i = 0; i < rows * channels && q < end; i++) {
                    let note = 0, ins = 0, vol = 0, fx = 0, param = 0;
                    const what = b[q++];
                    if (what & 0x80) {
                        if (what & 1) note = b[q++];
                        if (what & 2) ins = b[q++];
                        if (what & 4) vol = b[q++];
                        if (what & 8) fx = b[q++];
                        if (what & 16) param = b[q++];
                    } else {
                        note = what; ins = b[q++]; vol = b[q++]; fx = b[q++]; param = b[q++];
                    }
                    const c = i % channels;
                    if (c >= N) continue;
                    const o = (Math.floor(i / channels) * N + c) * 5;
                    data[o] = note > 97 ? 0 : note; data[o + 1] = ins; data[o + 2] = vol; data[o + 3] = fx > 35 ? 0 : fx; data[o + 4] = param;
                }
            }
            song.patterns.push({ rows: rows, data: data });
            at = end;
        }
        // a position can name a pattern the file doesn't have: 64 empty rows
        for (let i = 0; i < length; i++) {
            while (song.orders[i] >= song.patterns.length) song.patterns.push({ rows: 64, data: new Uint8Array(64 * N * 5) });
        }

        for (let i = 0; i < instruments && at + 29 <= b.length; i++) {
            const size = u32(b, at), count = u16(b, at + 27);
            const ins = { name: core.text(b, at + 4, 22), samples: [], map: new Uint8Array(96), volume: null, panning: null, fadeout: 0, vibType: 0, vibSweep: 0, vibDepth: 0, vibRate: 0 };
            song.instruments.push(ins);
            if (!count) { at += size; continue; }
            const sampleHeader = u32(b, at + 29);
            for (let k = 0; k < 96; k++) ins.map[k] = b[at + 33 + k];
            ins.volume = envelope(b, at + 129, b[at + 225], b[at + 227], b[at + 228], b[at + 229], b[at + 233]);
            ins.panning = envelope(b, at + 177, b[at + 226], b[at + 230], b[at + 231], b[at + 232], b[at + 234]);
            ins.vibType = b[at + 235]; ins.vibSweep = b[at + 236]; ins.vibDepth = b[at + 237]; ins.vibRate = b[at + 238];
            ins.fadeout = u16(b, at + 239);
            at += size;
            const heads = [];
            for (let k = 0; k < count; k++, at += sampleHeader) {
                const type = b[at + 14];
                heads.push({
                    bytes: u32(b, at), loopStart: u32(b, at + 4), loopLength: u32(b, at + 8), wide: !!(type & 16), stereo: !!(type & 32),
                    sample: {
                        name: core.text(b, at + 18, 22), pcm: null, length: 0, loopStart: 0, loopLength: 0, loopType: type & 3,
                        volume: Math.min(64, b[at + 12]), finetune: i8(b[at + 13]), pan: b[at + 15], relNote: i8(b[at + 16]), bits: type & 16 ? 16 : 8
                    }
                });
            }
            for (const h of heads) {
                const s = h.sample, unit = (h.wide ? 2 : 1) * (h.stereo ? 2 : 1);
                let frames = Math.floor(h.bytes / unit);
                const avail = Math.max(0, b.length - at);
                if (h.bytes > avail) frames = Math.floor(avail / unit);
                const pcm = new Float32Array(frames);
                // the samples are stored as differences
                if (h.wide) {
                    let v = 0;
                    for (let k = 0; k < frames; k++) { v = (v + u16(b, at + k * 2)) & 0xFFFF; pcm[k] = (v << 16 >> 16) / 32768; }
                } else {
                    let v = 0;
                    for (let k = 0; k < frames; k++) { v = (v + b[at + k]) & 0xFF; pcm[k] = (v << 24 >> 24) / 128; }
                }
                at += h.bytes;
                s.pcm = pcm;
                s.length = frames;
                if (s.loopType === 3) s.loopType = 2;
                s.loopStart = Math.floor(h.loopStart / (h.wide ? 2 : 1));
                s.loopLength = Math.floor(h.loopLength / (h.wide ? 2 : 1));
                if (!s.loopLength) s.loopType = 0;
                ins.samples.push(s);
                song.samples.push(s);
            }
        }
        return song;
    }

    function create(song) {
        const N = song.channels, linear = song.linear;
        const visited = core.Visited(song.orders.length);
        const p = { pos: 0, row: 0, count: 0, speed: 6, bpm: 125, pattern: 0, ended: false, looped: false, channels: [], globalVolume: 64 };
        let breakPos = 0, breakFlag = false, jumpFlag = false, delay = 0, delay2 = 0, rowsPlayed = 0, started = false;

        function Channel(i) {
            return {
                index: i, note: 0, ins: 0, vol: 0, fx: 0, param: 0,
                instrument: null, sample: null, lastNote: 0, relNote: 0, finetune: 0,
                period: 0, out: 0, wanted: 0, portaDir: 0,
                realVol: 0, outVol: 0, pan: 128, oldVol: 0, oldPan: 128,
                portaSpeed: 0, portaUp: 0, portaDown: 0, finePortaUp: 0, finePortaDown: 0, xFinePortaUp: 0, xFinePortaDown: 0,
                volSlide: 0, fineVolUp: 0, fineVolDown: 0, globalSlide: 0, panSlide: 0,
                vibSpeed: 0, vibDepth: 0, vibPos: 0, tremSpeed: 0, tremDepth: 0, tremPos: 0, wave: 0, gliss: false,
                retrigSpeed: 0, retrigVol: 0, retrigCount: 0, tremorParam: 0, tremorPos: 0,
                offset: 0, loopRow: 0, loopCount: 0,
                released: false, fade: 32768, fadeSpeed: 0,
                volTick: 0, volPos: 0, volVal: 64, volDelta: 0,
                panTick: 0, panPos: 0, panVal: 32, panDelta: 0,
                avPos: 0, avAmp: 0, avSweep: 0
            };
        }

        function periodOf(key, finetune) {
            if (linear) return 7680 - key * 64 - ((finetune / 2) | 0);
            return 1712 * Math.pow(2, (48 - key) / 12 - finetune / 1536);
        }

        const frequency = (period) => linear ? 8363 * Math.pow(2, (4608 - period) / 768) : 8363 * 1712 / period;

        function retrigVolume(c) {
            c.realVol = c.outVol = c.oldVol;
            c.pan = c.oldPan;
        }

        function retrigEnvelopes(c) {
            if (!(c.wave & 0x04)) c.vibPos = 0;
            if (!(c.wave & 0x40)) c.tremPos = 0;
            c.retrigCount = 0;
            c.tremorPos = 0;
            c.released = false;
            c.volTick = -1; c.volPos = 0; c.volDelta = 0;
            c.panTick = -1; c.panPos = 0; c.panDelta = 0;
            const ins = c.instrument;
            c.fadeSpeed = ins ? ins.fadeout : 0;
            c.fade = 32768;
            if (ins && ins.vibDepth) {
                c.avPos = 0;
                if (ins.vibSweep) { c.avAmp = 0; c.avSweep = (ins.vibDepth << 8) / ins.vibSweep; }
                else { c.avAmp = ins.vibDepth << 8; c.avSweep = 0; }
            }
        }

        function keyOff(c) {
            c.released = true;
            const ins = c.instrument, v = ins && ins.volume, q = ins && ins.panning;
            if (v && v.on) {
                if (c.volPos < v.points.length && c.volTick >= v.points[c.volPos].x) c.volTick = v.points[c.volPos].x - 1;
            } else {
                c.realVol = 0;
                c.outVol = 0;
            }
            // FT2 moves the panning envelope back only when it's off: kept as it is
            if (q && !q.on && q.points.length && c.panPos < q.points.length && c.panTick >= q.points[c.panPos].x) c.panTick = q.points[c.panPos].x - 1;
        }

        // Starts the sample of a note (0: the last one again)
        function startTone(c, note, fx, param) {
            if (!note) { note = c.lastNote; if (!note) return; }
            c.lastNote = note;
            const ins = c.instrument;
            const s = ins && ins.samples.length ? ins.samples[Math.min(ins.samples.length - 1, ins.map[note - 1])] : null;
            if (!s || ins.map[note - 1] >= ins.samples.length) {
                core.trigger(c.index, null, 0);
                c.sample = null;
                return;
            }
            const key = note - 1 + s.relNote;
            if (key < 0 || key >= 120) return;
            c.sample = s;
            c.relNote = s.relNote;
            c.oldVol = s.volume;
            c.oldPan = s.pan;
            c.finetune = fx === 0xE && (param & 0xF0) === 0x50 ? (param & 15) * 16 - 128 : s.finetune;
            c.period = c.out = periodOf(key, c.finetune);
            let offset = 0;
            if (fx === 9) {
                if (param) c.offset = param;
                offset = c.offset * 256;
                if (offset >= s.length) { core.trigger(c.index, null, 0); return; }
            }
            core.trigger(c.index, s, offset);
        }

        function preparePorta(c, note) {
            if (!c.sample) return;
            const key = note - 1 + c.relNote;
            if (key < 0 || key >= 120) return;
            c.wanted = periodOf(key, c.finetune);
            c.portaDir = c.wanted === c.period ? 0 : c.period > c.wanted ? 1 : 2;
        }

        function tonePorta(c) {
            if (!c.portaDir) return;
            if (c.portaDir === 1) {
                c.period -= c.portaSpeed;
                if (c.period <= c.wanted) { c.period = c.wanted; c.portaDir = 0; }
            } else {
                c.period += c.portaSpeed;
                if (c.period >= c.wanted) { c.period = c.wanted; c.portaDir = 0; }
            }
            // glissando: the nearest semitone
            c.out = c.gliss ? (linear ? Math.round(c.period / 64) * 64 : 1712 * Math.pow(2, -Math.round(12 * Math.log2(1712 / c.period)) / 12)) : c.period;
        }

        function wave(type, pos, signPos) {
            const i = (pos >> 2) & 0x1F;
            if (type === 0) return SINE[i];
            if (type === 1) return signPos & 0x80 ? 255 - (i << 3) : i << 3;
            return 255;
        }

        function vibrato(c) {
            const d = (wave(c.wave & 3, c.vibPos, c.vibPos) * c.vibDepth) >> 5;
            c.out = c.vibPos & 0x80 ? c.period - d : c.period + d;
            c.vibPos = (c.vibPos + c.vibSpeed) & 0xFF;
        }

        function tremolo(c) {
            const d = (wave((c.wave >> 4) & 3, c.tremPos, c.vibPos) * c.tremDepth) >> 6;
            const v = c.tremPos & 0x80 ? c.realVol - d : c.realVol + d;
            c.outVol = v < 0 ? 0 : v > 64 ? 64 : v;
            c.tremPos = (c.tremPos + c.tremSpeed) & 0xFF;
        }

        function volumeSlide(c, param) {
            if (!param) param = c.volSlide;
            c.volSlide = param;
            if (param & 0xF0) c.realVol = Math.min(64, c.realVol + (param >> 4));
            else c.realVol = Math.max(0, c.realVol - (param & 15));
            c.outVol = c.realVol;
        }

        function multiRetrig(c) {
            if (++c.retrigCount < c.retrigSpeed) return;
            c.retrigCount = 0;
            let v = c.realVol;
            switch (c.retrigVol) {
                case 1: v -= 1; break; case 2: v -= 2; break; case 3: v -= 4; break; case 4: v -= 8; break; case 5: v -= 16; break;
                case 6: v = (v >> 1) + (v >> 3) + (v >> 4); break; case 7: v >>= 1; break;
                case 9: v += 1; break; case 10: v += 2; break; case 11: v += 4; break; case 12: v += 8; break; case 13: v += 16; break;
                case 14: v = (v >> 1) + v; break; case 15: v += v; break;
            }
            c.realVol = c.outVol = v < 0 ? 0 : v > 64 ? 64 : v;
            if (c.vol >= 0x10 && c.vol <= 0x50) c.realVol = c.outVol = c.vol - 0x10;
            else if (c.vol >= 0xC0 && c.vol <= 0xCF) c.pan = (c.vol & 15) << 4;
            startTone(c, 0, 0, 0);
        }

        function tremor(c) {
            if (c.param) c.tremorParam = c.param;
            let on = c.tremorPos & 0x80, left = (c.tremorPos & 0x7F) - 1;
            if (left < 0) {
                if (on) { on = 0; left = c.tremorParam & 15; }
                else { on = 0x80; left = c.tremorParam >> 4; }
            }
            c.tremorPos = on | left;
            c.outVol = on ? c.realVol : 0;
        }

        function setEnvelopePosition(c, env, tick, isVol) {
            if (!env || !env.on) return;
            const pts = env.points;
            let pos = 0;
            while (pos < pts.length - 1 && tick >= pts[pos + 1].x) pos++;
            const a = pts[pos], b = pos + 1 < pts.length ? pts[pos + 1] : a;
            const span = b.x - a.x, delta = span > 0 && tick < b.x ? (b.y - a.y) / span : 0;
            const val = a.y + delta * Math.max(0, Math.min(tick, b.x) - a.x);
            if (isVol) { c.volTick = tick - 1 < 0 ? 0 : tick - 1; c.volPos = Math.min(pts.length - 1, pos + 1); c.volVal = val; c.volDelta = delta; }
            else { c.panTick = tick - 1 < 0 ? 0 : tick - 1; c.panPos = Math.min(pts.length - 1, pos + 1); c.panVal = val; c.panDelta = delta; }
        }

        // What the volume column does at the first tick
        function volumeColumnFirst(c) {
            const v = c.vol;
            if (v >= 0x10 && v <= 0x50) { c.realVol = c.outVol = v - 0x10; return; }
            const x = v & 15;
            switch (v >> 4) {
                case 0x8: c.realVol = c.outVol = Math.max(0, c.realVol - x); break;
                case 0x9: c.realVol = c.outVol = Math.min(64, c.realVol + x); break;
                case 0xA: if (x) c.vibSpeed = x << 2; break;
                case 0xC: c.pan = x << 4; break;
            }
        }

        // ... and at the others
        function volumeColumnOther(c) {
            const x = c.vol & 15;
            switch (c.vol >> 4) {
                case 0x6: c.realVol = c.outVol = Math.max(0, c.realVol - x); break;
                case 0x7: c.realVol = c.outVol = Math.min(64, c.realVol + x); break;
                case 0xB: if (x) c.vibDepth = x; vibrato(c); break;
                case 0xD: c.pan = Math.max(0, c.pan - x); break;
                case 0xE: c.pan = Math.min(255, c.pan + x); break;
                case 0xF: tonePorta(c); break;
            }
        }

        function effectFirst(c) {
            const param = c.param, x = param & 15;
            switch (c.fx) {
                case 0x08: c.pan = param; break;
                case 0x0B: p.pos = param - 1; breakPos = 0; jumpFlag = true; break;
                case 0x0C: c.realVol = c.outVol = Math.min(64, param); break;
                case 0x0D:
                    breakPos = (param >> 4) * 10 + x;
                    if (breakPos > 63) breakPos = 0;
                    jumpFlag = true;
                    break;
                case 0x0E:
                    switch (param >> 4) {
                        case 0x1: if (x) c.finePortaUp = x; c.period = Math.max(1, c.period - c.finePortaUp * 4); c.out = c.period; break;
                        case 0x2: if (x) c.finePortaDown = x; c.period = Math.min(31999, c.period + c.finePortaDown * 4); c.out = c.period; break;
                        case 0x3: c.gliss = !!x; break;
                        case 0x4: c.wave = (c.wave & 0xF0) | x; break;
                        case 0x6:
                            if (!x) { c.loopRow = p.row; break; }
                            if (!c.loopCount) c.loopCount = x;
                            else if (!--c.loopCount) break;
                            breakPos = c.loopRow;
                            breakFlag = true;
                            visited.unmark(p.pos, c.loopRow, p.row);
                            break;
                        case 0x7: c.wave = (c.wave & 0x0F) | (x << 4); break;
                        case 0xA: if (x) c.fineVolUp = x; c.realVol = c.outVol = Math.min(64, c.realVol + c.fineVolUp); break;
                        case 0xB: if (x) c.fineVolDown = x; c.realVol = c.outVol = Math.max(0, c.realVol - c.fineVolDown); break;
                        case 0xC: if (!x) c.realVol = c.outVol = 0; break;
                        case 0xE: if (!delay2) delay = x + 1; break;
                    }
                    break;
                case 0x0F:
                    if (!param) { p.looped = true; if (!core.loop) p.ended = true; else { p.pos = song.restart - 1; breakPos = 0; jumpFlag = true; } }
                    else if (param < 32) p.speed = param;
                    else p.bpm = param;
                    break;
                case 0x10: p.globalVolume = Math.min(64, param); break;
                case 0x15: {
                    const ins = c.instrument;
                    if (!ins) break;
                    setEnvelopePosition(c, ins.volume, param, true);
                    // FT2 moves the panning envelope too when the volume one has a sustain point
                    if (ins.volume && ins.volume.sustain >= 0) setEnvelopePosition(c, ins.panning, param, false);
                    break;
                }
                case 0x1B:
                    if (x) c.retrigSpeed = x;
                    if (param >> 4) c.retrigVol = param >> 4;
                    if (!c.vol) multiRetrig(c);
                    break;
                case 0x21:
                    if ((param >> 4) === 1) { if (x) c.xFinePortaUp = x; c.period = Math.max(1, c.period - c.xFinePortaUp); c.out = c.period; }
                    else if ((param >> 4) === 2) { if (x) c.xFinePortaDown = x; c.period = Math.min(31999, c.period + c.xFinePortaDown); c.out = c.period; }
                    break;
            }
        }

        function effectOther(c) {
            const param = c.param, x = param & 15;
            switch (c.fx) {
                case 0x00: {
                    if (!param) break;
                    // FT2 counts the ticks of a row from the speed down to 1: the order of the three notes follows
                    const t = (p.speed - p.count) % 3;
                    const n = t === 0 ? 0 : t === 1 ? param >> 4 : x;
                    c.out = linear ? c.period - n * 64 : c.period * Math.pow(2, -n / 12);
                    break;
                }
                case 0x01: if (param) c.portaUp = param; c.period = Math.max(1, c.period - c.portaUp * 4); c.out = c.period; break;
                case 0x02: if (param) c.portaDown = param; c.period = Math.min(31999, c.period + c.portaDown * 4); c.out = c.period; break;
                case 0x03: tonePorta(c); break;
                case 0x04:
                    if (x) c.vibDepth = x;
                    if (param >> 4) c.vibSpeed = (param >> 4) << 2;
                    vibrato(c);
                    break;
                case 0x05: tonePorta(c); volumeSlide(c, param); break;
                case 0x06: vibrato(c); volumeSlide(c, param); break;
                case 0x07:
                    if (x) c.tremDepth = x;
                    if (param >> 4) c.tremSpeed = (param >> 4) << 2;
                    tremolo(c);
                    break;
                case 0x0A: volumeSlide(c, param); break;
                case 0x0E:
                    switch (param >> 4) {
                        case 0x9: if (x && p.count % x === 0) { startTone(c, 0, 0, 0); retrigEnvelopes(c); } break;
                        case 0xC: if (p.count === x) c.realVol = c.outVol = 0; break;
                        case 0xD:
                            if (p.count !== x) break;
                            startTone(c, c.note === 97 ? 0 : c.note, 0, 0);
                            if (c.ins) retrigVolume(c);
                            retrigEnvelopes(c);
                            if (c.vol >= 0x10 && c.vol <= 0x50) c.realVol = c.outVol = c.vol - 0x10;
                            else if (c.vol >= 0xC0 && c.vol <= 0xCF) c.pan = (c.vol & 15) << 4;
                            break;
                    }
                    break;
                case 0x11: {
                    const v = param || c.globalSlide;
                    c.globalSlide = v;
                    if (v & 0xF0) p.globalVolume = Math.min(64, p.globalVolume + (v >> 4));
                    else p.globalVolume = Math.max(0, p.globalVolume - (v & 15));
                    break;
                }
                case 0x14: if (p.count === (param & 31)) keyOff(c); break;
                case 0x19: {
                    const v = param || c.panSlide;
                    c.panSlide = v;
                    if (v & 0xF0) c.pan = Math.min(255, c.pan + (v >> 4));
                    else c.pan = Math.max(0, c.pan - (v & 15));
                    break;
                }
                case 0x1B: multiRetrig(c); break;
                case 0x1D: tremor(c); break;
            }
        }

        // The cell of a channel, at the first tick of its row
        function newNote(c, d, o) {
            c.note = d[o]; c.ins = d[o + 1]; c.vol = d[o + 2]; c.fx = d[o + 3]; c.param = d[o + 4];
            const note = c.note, ins = c.ins;
            // without vibrato or arpeggio the channel is back to its own period
            if (c.fx !== 4 && c.fx !== 6 && (c.vol & 0xF0) !== 0xB0) c.out = c.period;
            if (ins && ins < song.instruments.length) c.instrument = song.instruments[ins];
            else if (ins) c.instrument = null;

            let check = true;
            if (c.fx === 0x0E) {
                // a delayed note is played at its tick
                if (c.param >= 0xD1 && c.param <= 0xDF) return;
                if (c.param === 0x90) check = false;
            }
            if (check) {
                if ((c.vol & 0xF0) === 0xF0) {
                    if (c.vol & 0x0F) c.portaSpeed = (c.vol & 0x0F) << 6;
                    return portaNote(c);
                }
                if (c.fx === 3 || c.fx === 5) {
                    if (c.fx === 3 && c.param) c.portaSpeed = c.param << 2;
                    return portaNote(c);
                }
                if (c.fx === 0x14 && !c.param) {
                    keyOff(c);
                    if (ins) retrigVolume(c);
                    return first(c);
                }
                if (!note) {
                    if (ins) { retrigVolume(c); retrigEnvelopes(c); }
                    return first(c);
                }
            }
            if (note === 97) keyOff(c);
            else startTone(c, note, c.fx, c.param);
            if (ins) {
                retrigVolume(c);
                if (note !== 97) retrigEnvelopes(c);
            }
            first(c);
        }

        // A note with a tone portamento: where it goes, and nothing starts
        function portaNote(c) {
            if (c.note === 97) keyOff(c);
            else if (c.note) preparePorta(c, c.note);
            if (c.ins) {
                retrigVolume(c);
                if (c.note !== 97) retrigEnvelopes(c);
            }
            first(c);
        }

        function first(c) {
            if (c.vol) volumeColumnFirst(c);
            if (c.fx || c.param) effectFirst(c);
        }

        function other(c) {
            if (c.vol) volumeColumnOther(c);
            if (c.fx || c.param) effectOther(c);
        }

        // One tick of an envelope, as FT2 walks its points. Returns its value (0..64)
        function walk(c, env, isVol) {
            const pts = env.points;
            let tick = isVol ? c.volTick : c.panTick, pos = isVol ? c.volPos : c.panPos;
            let val = isVol ? c.volVal : c.panVal, delta = isVol ? c.volDelta : c.panDelta;
            let interpolated = false;
            tick++;
            if (pos < pts.length && tick === pts[pos].x) {
                val = pts[pos].y;
                pos++;
                if (env.loopEnd >= 0) {
                    pos--;
                    if (pos === env.loopEnd && (env.sustain < 0 || pos !== env.sustain || !c.released)) {
                        pos = env.loopStart;
                        tick = pts[pos].x;
                        val = pts[pos].y;
                    }
                    pos++;
                }
                if (pos < pts.length) {
                    let go = true;
                    if (env.sustain >= 0 && !c.released && pos - 1 === env.sustain) { pos--; delta = 0; go = false; }
                    if (go) {
                        const span = pts[pos].x - pts[pos - 1].x;
                        delta = span > 0 ? (pts[pos].y - pts[pos - 1].y) / span : 0;
                        interpolated = span > 0;
                    }
                } else delta = 0;
            }
            if (!interpolated) {
                val += delta;
                if (val < 0) { val = 0; delta = 0; }
                if (val > 64) { val = 64; delta = 0; }
            }
            if (isVol) { c.volTick = tick; c.volPos = pos; c.volVal = val; c.volDelta = delta; }
            else { c.panTick = tick; c.panPos = pos; c.panVal = val; c.panDelta = delta; }
            return val;
        }

        // The envelopes, the fadeout and the auto-vibrato of a channel, then what its voice gets
        function output(c) {
            const ins = c.instrument;
            if (c.released && c.fadeSpeed > 0) {
                c.fade -= c.fadeSpeed;
                if (c.fade <= 0) { c.fade = 0; c.fadeSpeed = 0; }
            }
            let vol = c.outVol / 64 * (c.fade / 32768) * (p.globalVolume / 64);
            if (ins && ins.volume && ins.volume.on) vol *= walk(c, ins.volume, true) / 64;
            let pan = c.pan;
            if (ins && ins.panning && ins.panning.on) {
                const e = walk(c, ins.panning, false);
                pan += (e - 32) * (128 - Math.abs(pan - 128)) / 32;
            }
            let period = c.out;
            if (ins && ins.vibDepth) {
                if (!c.released && c.avSweep) {
                    c.avAmp += c.avSweep;
                    if ((c.avAmp >> 8) > ins.vibDepth) { c.avAmp = ins.vibDepth << 8; c.avSweep = 0; }
                }
                c.avPos = (c.avPos + ins.vibRate) & 0xFF;
                let w;
                switch (ins.vibType) {
                    case 1: w = c.avPos > 127 ? 64 : -64; break;
                    case 2: w = (((c.avPos >> 1) + 64) & 127) - 64; break;
                    case 3: w = (((-(c.avPos >> 1)) + 64) & 127) - 64; break;
                    default: w = -64 * Math.sin(2 * Math.PI * c.avPos / 256);
                }
                period += w * c.avAmp / 16384;
            }
            if (period < 1) period = 1;
            core.setFrequency(c.index, c.sample && c.period > 0 ? frequency(period) : 0);
            // FT2: sqrt((256 - pan) / 256) on the left, sqrt(pan / 256) on the right
            core.setVolume(c.index, vol, pan < 0 ? -1 : pan > 256 ? 1 : pan / 128 - 1, true);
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
            const d = pat.data;
            for (let i = 0, o = p.row * N * 5; i < N; i++, o += 5) newNote(p.channels[i], d, o);
        }

        // The row after this one. FT2 keeps the row of a pattern loop: the next pattern starts there (E60).
        function advance() {
            p.row++;
            if (delay) { delay2 = delay; delay = 0; }
            if (delay2 && --delay2) p.row--;
            if (breakFlag) { breakFlag = false; p.row = breakPos; }
            const rows = song.patterns[song.orders[p.pos]].rows;
            if (p.row >= rows || jumpFlag) {
                p.row = breakPos;
                breakPos = 0;
                jumpFlag = false;
                if (core.mode !== "pattern") {
                    p.pos++;
                    if (p.pos >= song.orders.length || p.pos < 0) {
                        p.pos = song.restart;
                        if (!core.loop) { p.looped = true; p.ended = true; }
                    }
                }
                if (p.row >= song.patterns[song.orders[p.pos]].rows) p.row = 0;
            }
        }

        p.reset = function(pos, row) {
            p.channels = [];
            for (let i = 0; i < N; i++) p.channels.push(Channel(i));
            p.pos = Math.max(0, Math.min(song.orders.length - 1, pos));
            p.row = Math.max(0, Math.min(song.patterns[song.orders[p.pos]].rows - 1, row));
            p.speed = song.speed;
            p.bpm = song.bpm;
            p.globalVolume = 64;
            p.count = 0;
            p.ended = false;
            p.looped = false;
            breakPos = 0; breakFlag = false; jumpFlag = false; delay = 0; delay2 = 0; rowsPlayed = 0; started = false;
            visited.clear();
        };

        p.tick = function(playing) {
            if (playing && !p.ended) {
                let read = false;
                if (!started) { started = true; p.count = 0; read = true; }
                else if (++p.count >= p.speed) {
                    p.count = 0;
                    if (core.mode === "row" && rowsPlayed) { core.playing = false; playing = false; }
                    else { advance(); read = true; }
                }
                if (playing) {
                    if (p.ended) { core.playing = false; return; }
                    if (read && !delay2) newRow();
                    else for (let i = 0; i < N; i++) other(p.channels[i]);
                    if (p.ended) { core.playing = false; return; }
                }
            }
            // the envelopes go on when nothing plays: the notes of the keyboard have them too
            for (let i = 0; i < N; i++) output(p.channels[i]);
        };

        p.jam = function(ch, ins, key, volume) {
            const c = p.channels[ch];
            if (!c || !song.instruments[ins]) return;
            c.instrument = song.instruments[ins];
            c.fx = 0; c.param = 0; c.vol = 0;
            startTone(c, Math.max(1, Math.min(96, key + 1)), 0, 0);
            retrigVolume(c);
            retrigEnvelopes(c);
            if (volume !== undefined) c.realVol = c.outVol = volume;
            output(c);
        };

        p.release = function(ch) {
            const c = p.channels[ch];
            if (c) keyOff(c);
        };

        p.state = function(ch) {
            const c = p.channels[ch];
            return c ? { period: c.out, volume: c.outVol / 64, envelope: c.volTick, panEnvelope: c.panTick, fade: c.fade / 32768 } : null;
        };

        p.reset(0, 0);
        return p;
    }

    core.formats.push({ name: "xm", detect: detect, load: load, create: create });
}

if (typeof module !== "undefined") module.exports = TrackerXM;
