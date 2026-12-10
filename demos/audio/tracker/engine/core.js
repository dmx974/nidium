/*
 * The replayer of the tracker: what is common to the formats. The samples, the voices and their resampling, the
 * clock of the ticks, the master.
 *
 * It runs on the audio thread: TrackerCore and the format functions (TrackerMOD, TrackerXM, TrackerS3M) are sent as
 * text to a custom-source node, so each one is self-contained and uses nothing outside its arguments. The same
 * functions run on the main thread to read a file for the interface, and in node for the offline checks
 * (tools/render.js).
 *
 * A block is mixed in pieces cut at the sample where each tick falls: what a tick changes (a note, a volume, a
 * period) is heard at its sample, whatever the size of the block.
 *
 *     const core = TrackerCore(44100);
 *     TrackerMOD(core); TrackerXM(core); TrackerS3M(core);
 *     core.load(bytes);                // a Uint8Array: core.song
 *     core.play(0, 0);
 *     core.process(left, right, n);    // n frames
 */
function TrackerCore(sampleRate) {
    "use strict";

    const PAD = 16;             // samples kept before and after the data of a sample, for the interpolators
    const SCOPE = 2048;         // the last samples of each channel, for its oscilloscope
    const MAX_BLOCK = 8192;

    const core = {
        sampleRate: sampleRate,
        formats: [],            // { name, detect(bytes), load(bytes), create(song) }
        song: null,
        player: null,
        voices: [],
        playing: false,
        mode: "song",           // "song", "pattern" (loops the pattern) or "row" (one row, then stops)
        clock: 0,               // frames since the start of the engine
        // What the user chooses
        interpolation: 1,       // 0 none, 1 linear, 2 cubic, 3 sinc
        ramp: true,             // volumes move in 2 ms, and a cut note fades instead of clicking
        separation: 1,          // 1: the panning of the module, 0: mono
        amiga: 0,               // 0: no filter, 1: A500 (low-pass at 4.4 kHz), 2: A1200
        led: -1,                // the "LED" filter: -1 as the module asks (E0x), 0 off, 1 on
        ledByModule: false,
        gain: 1,
        clip: true,             // a soft knee under full scale; off for the null tests
        loop: true,             // the song starts again at its end
        pal: true,              // the clock of the Amiga: PAL or NTSC
        // What is measured
        peakL: 0, peakR: 0,
        logRows: null,          // an array: every row played is pushed, { frame, pos, row, pattern, speed, bpm }
        events: [],             // the rows since the last report, for the interface
        PAD: PAD, SCOPE: SCOPE
    };

    /* {{{ Samples */

    /*
     * A sample is played from an array where its loop is unrolled: the attack (up to the end of the loop, or the
     * whole sample when there is no loop), then copies of the loop. A voice that reaches the end of the last copy
     * goes back by one loop, so it never reads near the start of the first one again: the samples before and after
     * any position are then the ones that are heard there, and every interpolator can read its neighbours without
     * a test. A ping-pong loop is unrolled forward and backward.
     *
     * s: { pcm (Float32Array, mono), length, loopStart, loopLength, loopType (0 none, 1 forward, 2 ping-pong),
     *      fullAttack (ProTracker: a loop that starts at 0 plays the whole sample once before it loops) }
     */
    core.buildSample = function(s) {
        const pcm = s.pcm, len = Math.min(s.length, pcm.length);
        let ls = s.loopStart | 0, ll = s.loopLength | 0;
        if (ls < 0) ls = 0;
        if (ls >= len) ll = 0;
        if (ls + ll > len) ll = len - ls;
        if (!s.loopType || ll < 1) ll = 0;
        s.loopStart = ls;
        s.loopLength = ll;
        s.length = len;

        if (!ll) {
            const d = new Float32Array(len + 2 * PAD);
            d.set(pcm.subarray(0, len), PAD);
            s.data = d;
            s.attack = len;
            s.unit = 0;
            s.wrapAt = len;
            return s;
        }
        const pp = s.loopType === 2;
        const unit = pp ? 2 * ll : ll;
        const attack = s.fullAttack && ls === 0 && ll < len ? len : ls + ll;
        const copies = 1 + Math.ceil(PAD / unit);
        const total = attack + copies * unit;
        const d = new Float32Array(total + 2 * PAD);
        d.set(pcm.subarray(0, attack), PAD);
        // what follows the attack: the loop backward first when it's a ping-pong one, the loop itself otherwise
        const at = (k) => {
            k %= unit;
            if (!pp) return pcm[ls + k];
            return k < ll ? pcm[ls + ll - 1 - k] : pcm[ls + k - ll];
        };
        // a full attack ends anywhere in the sample: the loop then starts from its beginning
        for (let i = attack + PAD, k = 0; i < d.length; i++, k++) d[i] = at(k);
        s.data = d;
        s.attack = attack;
        s.unit = unit;
        s.wrapAt = total;
        return s;
    };

    // The position in the sample (for its editor) of a position in the unrolled array
    core.samplePosition = function(s, pos) {
        if (!s || !s.unit || pos < s.attack) return pos;
        const k = (pos - s.attack) % s.unit, ll = s.loopLength;
        if (s.loopType !== 2) return s.loopStart + k;
        return k < ll ? s.loopStart + ll - 1 - k : s.loopStart + k - ll;
    };

    // ProTracker "invert loop" (EFx): one byte of the loop is inverted, in every copy of it
    core.invertLoopSample = function(s, offset) {
        if (!s.unit || s.loopType === 2 || offset < 0 || offset >= s.loopLength) return;
        // read from the array that is played (the loop is in its attack): a player that got the song from
        // another thread has no other copy of the sample
        const d = s.data, v = -d[PAD + s.loopStart + offset] - 1 / 128;
        if (s.pcm) s.pcm[s.loopStart + offset] = v;
        d[PAD + s.loopStart + offset] = v;
        for (let i = PAD + s.attack + offset; i < d.length; i += s.unit) d[i] = v;
        s.dirty = true;
    };

    /* }}} */

    /* {{{ Interpolation */

    /*
     * The sinc table: 16 taps, 1024 positions between two samples (read with a linear interpolation between two
     * positions), a Kaiser window. Four cutoffs: the full band, and lower ones for a sample that is played above
     * its rate, where the top of its spectrum would fold back.
     */
    const TAPS = 16, PHASES = 1024;
    const CUTOFFS = [1, 0.66, 0.5, 0.33];
    let sinc = null;
    function buildSinc() {
        const bessel = (x) => {
            let sum = 1, term = 1;
            for (let k = 1; k < 32; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; }
            return sum;
        };
        const beta = 9.0, norm = bessel(beta);
        sinc = [];
        for (let c = 0; c < CUTOFFS.length; c++) {
            const t = new Float32Array((PHASES + 1) * TAPS), fc = CUTOFFS[c];
            for (let p = 0; p <= PHASES; p++) {
                let sum = 0;
                for (let k = 0; k < TAPS; k++) {
                    // the tap k is the sample at ip - 7 + k, the position is ip + p / PHASES
                    const x = k - 7 - p / PHASES;
                    const w = Math.abs(x) >= TAPS / 2 ? 0 : bessel(beta * Math.sqrt(1 - (x / (TAPS / 2)) * (x / (TAPS / 2)))) / norm;
                    const v = (x === 0 ? fc : Math.sin(Math.PI * fc * x) / (Math.PI * x)) * w;
                    t[p * TAPS + k] = v;
                    sum += v;
                }
                // a constant signal comes out as it is
                for (let k = 0; k < TAPS; k++) t[p * TAPS + k] /= sum;
            }
            sinc.push(t);
        }
    }

    const tmp = new Float32Array(MAX_BLOCK);

    /*
     * The next n samples of a voice in tmp, without its volume. Advances the voice; it stops at the end of a sample
     * without loop.
     */
    function resample(v, n) {
        const mode = core.interpolation;
        let d = v.data, pos = v.pos, i = 0;
        const step = v.step;
        if (mode === 3 && !sinc) buildSinc();
        const table = mode === 3 ? sinc[step <= 1.02 ? 0 : step <= 1.5 ? 1 : step <= 2.05 ? 2 : 3] : null;

        while (i < n) {
            if (!v.on) { tmp.fill(0, i, n); break; }
            const lim = v.wrapAt;
            let count = Math.ceil((lim - pos) / step);
            if (count > n - i) count = n - i;
            const e = i + count;
            if (mode === 0) {
                for (; i < e; i++) { tmp[i] = d[(pos | 0) + PAD]; pos += step; }
            } else if (mode === 1) {
                for (; i < e; i++) {
                    const ip = pos | 0, a = d[ip + PAD];
                    tmp[i] = a + (d[ip + PAD + 1] - a) * (pos - ip);
                    pos += step;
                }
            } else if (mode === 2) {
                // a cubic through 4 points (Catmull-Rom)
                for (; i < e; i++) {
                    const ip = pos | 0, f = pos - ip, o = ip + PAD;
                    const a = d[o - 1], b = d[o], c = d[o + 1], g = d[o + 2];
                    tmp[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - g + f * (3 * (b - c) + g - a)));
                    pos += step;
                }
            } else {
                for (; i < e; i++) {
                    const ip = pos | 0, f = (pos - ip) * PHASES, p = f | 0, w = f - p;
                    let t = p * TAPS, o = ip + PAD - 7, a = 0, b = 0;
                    for (let k = 0; k < TAPS; k++, t++, o++) { const x = d[o]; a += x * table[t]; b += x * table[t + TAPS]; }
                    tmp[i] = a + (b - a) * w;
                    pos += step;
                }
            }
            if (pos >= lim) {
                // the end of the sample or of its loop. ProTracker: the sample chosen meanwhile takes over there
                const q = v.queued;
                if (q) {
                    v.queued = null;
                    v.sample = q;
                    if (q.unit) {
                        d = v.data = q.data;
                        v.wrapAt = q.wrapAt;
                        v.unit = q.unit;
                        pos = q.wrapAt - q.unit + (pos - lim) % q.unit;
                    } else {
                        v.on = false;
                        v.ended = true;
                    }
                } else if (v.unit) {
                    pos = lim - v.unit + (pos - lim) % v.unit;
                } else {
                    v.on = false;
                    v.ended = true;
                }
            }
        }
        v.pos = pos;
    }

    /* }}} */

    /* {{{ Voices */

    /*
     * One per channel, and its ghost: when a note replaces another, what was playing goes to the ghost, which
     * fades in 2 ms instead of stopping at once (when core.ramp is set).
     */
    function Voice(index) {
        return {
            index: index,
            sample: null, data: null, pos: 0, step: 0, wrapAt: 0, unit: 0,
            on: false,              // it gives samples
            ended: false,           // it reached the end of a sample without loop (ProTracker goes on from there)
            queued: null,           // the sample that takes over at the end of this one
            vol: 0,                 // 0..1, for the meters
            gl: 0, gr: 0,           // the gains it goes to
            cl: 0, cr: 0,           // the gains it has
            dl: 0, dr: 0, rampLeft: 0,      // the way between them: 2 ms, counted in frames whatever the blocks
            mute: false, stopping: false,
            scope: null, scopeAt: 0,
            ghost: null
        };
    }

    core.setChannels = function(n) {
        core.voices = [];
        for (let i = 0; i < n; i++) {
            const v = Voice(i);
            v.scope = new Float32Array(SCOPE);
            v.ghost = Voice(i);
            core.voices.push(v);
        }
        core.mixGain = 1 / Math.sqrt(Math.max(4, n));
    };

    // Starts a sample on a channel, at a position (in frames).
    core.trigger = function(ch, sample, offset) {
        const v = core.voices[ch];
        if (core.ramp && v.on && (v.cl > 0 || v.cr > 0)) {
            const g = v.ghost;
            g.sample = v.sample; g.data = v.data; g.pos = v.pos; g.step = v.step; g.wrapAt = v.wrapAt; g.unit = v.unit;
            g.cl = v.cl; g.cr = v.cr; g.on = true; g.queued = null; g.mute = v.mute; g.stopping = true;
            aim(g, 0, 0);
            // the new note comes in as fast as the old one leaves
            v.cl = 0; v.cr = 0;
            aim(v, v.gl, v.gr);
        } else if (!core.ramp) {
            v.cl = v.gl; v.cr = v.gr; v.rampLeft = 0;
        }
        v.queued = null;
        v.ended = false;
        v.stopping = false;
        if (!sample || !sample.data || !sample.length) { v.on = false; v.sample = sample || null; v.ended = true; return; }
        v.sample = sample;
        v.data = sample.data;
        v.wrapAt = sample.wrapAt;
        v.unit = sample.unit;
        offset = offset || 0;
        if (offset >= sample.wrapAt) {
            if (!sample.unit) { v.on = false; v.ended = true; return; }
            offset = sample.wrapAt - sample.unit + (offset - sample.wrapAt) % sample.unit;
        }
        v.pos = offset;
        v.on = true;
    };

    core.stopVoice = function(ch) {
        const v = core.voices[ch];
        if (core.ramp && v.on) { aim(v, 0, 0); v.stopping = true; }
        else v.on = false;
    };

    const RAMP = Math.max(1, Math.round(sampleRate * 0.002));

    // The gains a voice goes to. It gets there in 2 ms, or at once when the ramps are off or nothing plays.
    function aim(v, gl, gr) {
        v.gl = gl;
        v.gr = gr;
        if (!core.ramp || !v.on) { v.cl = gl; v.cr = gr; v.rampLeft = 0; return; }
        if (v.cl === gl && v.cr === gr) { v.rampLeft = 0; return; }
        v.rampLeft = RAMP;
        v.dl = (gl - v.cl) / RAMP;
        v.dr = (gr - v.cr) / RAMP;
    }

    // The frequency a sample is read at, in Hz (frames of the sample per second)
    core.setFrequency = function(ch, hz) {
        core.voices[ch].step = hz > 0 ? hz / sampleRate : 0;
    };

    // The volume (0..1) and the place (-1 left .. 1 right) of a channel. sqrt: the power stays the same across.
    core.setVolume = function(ch, vol, pan, law) {
        const v = core.voices[ch];
        // a note that was cut stays so until the next one
        if (v.stopping) { v.vol = 0; return; }
        v.vol = vol;
        let gl, gr;
        if (law) {
            const p = (pan + 1) / 2;
            gl = vol * Math.sqrt(1 - p);
            gr = vol * Math.sqrt(p);
        } else {
            // the hard left and right of the Amiga, linear between
            gl = vol * (1 - pan) / 2;
            gr = vol * (1 + pan) / 2;
        }
        if (gl !== v.gl || gr !== v.gr || (!v.rampLeft && (v.cl !== gl || v.cr !== gr))) aim(v, gl, gr);
    };

    function mixVoice(v, L, R, o, n, scope) {
        if (!v.on || v.step <= 0) {
            if (scope) { for (let i = 0; i < n; i++) scope[(v.scopeAt + i) & (SCOPE - 1)] = 0; v.scopeAt = (v.scopeAt + n) & (SCOPE - 1); }
            v.cl = v.gl; v.cr = v.gr; v.rampLeft = 0;
            return;
        }
        resample(v, n);
        let cl = v.cl, cr = v.cr, i = 0;
        const m = v.rampLeft < n ? v.rampLeft : n, mute = v.mute;
        if (m > 0) {
            const dl = v.dl, dr = v.dr;
            if (mute) { cl += dl * m; cr += dr * m; i = m; }
            else for (; i < m; i++) { const s = tmp[i]; L[o + i] += s * cl; R[o + i] += s * cr; cl += dl; cr += dr; }
            v.rampLeft -= m;
            if (!v.rampLeft) { cl = v.gl; cr = v.gr; }
        }
        if (!mute) for (; i < n; i++) { const s = tmp[i]; L[o + i] += s * cl; R[o + i] += s * cr; }
        v.cl = cl; v.cr = cr;
        if (v.stopping && !v.rampLeft && cl === 0 && cr === 0) { v.on = false; v.stopping = false; }
        if (scope) {
            const g = v.mute ? 0 : v.vol;
            let w = v.scopeAt;
            for (let k = 0; k < n; k++) { scope[w] = tmp[k] * g; w = (w + 1) & (SCOPE - 1); }
            v.scopeAt = w;
        }
    }

    /* }}} */

    /* {{{ Master */

    // The filters of the Amiga: a low-pass of one pole on the A500, the "LED" filter (2 poles, 3.1 kHz) on both
    const amigaLP = 1 - Math.exp(-2 * Math.PI * 4421 / sampleRate);
    const led = (function() {
        const w = 2 * Math.PI * 3091 / sampleRate, q = 0.66, a = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + a;
        return { b0: (1 - c) / 2 / a0, b1: (1 - c) / a0, b2: (1 - c) / 2 / a0, a1: -2 * c / a0, a2: (1 - a) / a0 };
    })();
    const fs = { l1: 0, r1: 0, lx1: 0, lx2: 0, ly1: 0, ly2: 0, rx1: 0, rx2: 0, ry1: 0, ry2: 0 };

    function master(L, R, o, n) {
        const sep = core.separation, g = core.gain * core.mixGain;
        const a = g * (1 + sep) / 2, b = g * (1 - sep) / 2;
        for (let i = o; i < o + n; i++) {
            const l = L[i], r = R[i];
            L[i] = l * a + r * b;
            R[i] = r * a + l * b;
        }
        if (core.amiga === 1) {
            let l1 = fs.l1, r1 = fs.r1;
            for (let i = o; i < o + n; i++) {
                l1 += (L[i] - l1) * amigaLP; L[i] = l1;
                r1 += (R[i] - r1) * amigaLP; R[i] = r1;
            }
            fs.l1 = l1; fs.r1 = r1;
        }
        if (core.led === 1 || (core.led === -1 && core.ledByModule)) {
            let x1 = fs.lx1, x2 = fs.lx2, y1 = fs.ly1, y2 = fs.ly2;
            for (let i = o; i < o + n; i++) {
                const x = L[i], y = led.b0 * x + led.b1 * x1 + led.b2 * x2 - led.a1 * y1 - led.a2 * y2;
                x2 = x1; x1 = x; y2 = y1; y1 = y; L[i] = y;
            }
            fs.lx1 = x1; fs.lx2 = x2; fs.ly1 = y1; fs.ly2 = y2;
            x1 = fs.rx1; x2 = fs.rx2; y1 = fs.ry1; y2 = fs.ry2;
            for (let i = o; i < o + n; i++) {
                const x = R[i], y = led.b0 * x + led.b1 * x1 + led.b2 * x2 - led.a1 * y1 - led.a2 * y2;
                x2 = x1; x1 = x; y2 = y1; y1 = y; R[i] = y;
            }
            fs.rx1 = x1; fs.rx2 = x2; fs.ry1 = y1; fs.ry2 = y2;
        }
        let pl = core.peakL, pr = core.peakR;
        if (core.clip) {
            // linear up to 0.8, then a curve that ends at 1: a module that is too loud saturates, it never wraps
            for (let i = o; i < o + n; i++) {
                let l = L[i], r = R[i];
                const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
                if (al > 0.8) { const t = 0.8 + 0.2 * (1 - Math.exp(-(al - 0.8) * 5)); l = l < 0 ? -t : t; L[i] = l; }
                if (ar > 0.8) { const t = 0.8 + 0.2 * (1 - Math.exp(-(ar - 0.8) * 5)); r = r < 0 ? -t : t; R[i] = r; }
                if (al > pl) pl = al;
                if (ar > pr) pr = ar;
            }
        } else {
            for (let i = o; i < o + n; i++) {
                const al = L[i] < 0 ? -L[i] : L[i], ar = R[i] < 0 ? -R[i] : R[i];
                if (al > pl) pl = al;
                if (ar > pr) pr = ar;
            }
        }
        core.peakL = pl; core.peakR = pr;
    }

    /* }}} */

    /* {{{ The clock */

    let toTick = 0, tickFraction = 0;

    // The length of a tick in frames: 2.5 / bpm seconds. The fraction is carried, so the tempo doesn't drift.
    function nextTick() {
        const p = core.player;
        const len = sampleRate * 2.5 / (p.bpm > 0 ? p.bpm : 125) + tickFraction;
        const whole = Math.floor(len);
        tickFraction = len - whole;
        return whole;
    }

    function mix(L, R, o, n) {
        const vs = core.voices;
        for (let c = 0; c < vs.length; c++) {
            const v = vs[c];
            mixVoice(v, L, R, o, n, v.scope);
            if (v.ghost.on) mixVoice(v.ghost, L, R, o, n, null);
        }
        master(L, R, o, n);
    }

    /*
     * n frames in L and R (Float32Array). The ticks are run where they fall. Also when nothing plays: the notes
     * of the keyboard have envelopes too.
     */
    core.process = function(L, R, n) {
        let o = 0;
        L.fill(0, 0, n);
        R.fill(0, 0, n);
        const p = core.player;
        if (!p) { core.clock += n; return; }
        while (o < n) {
            if (toTick <= 0) {
                core.tickFrame = core.clock + o;
                p.tick(core.playing);
                rowDone();
                toTick = nextTick();
            }
            let m = n - o;
            if (m > toTick) m = toTick;
            if (m > MAX_BLOCK) m = MAX_BLOCK;
            mix(L, R, o, m);
            o += m;
            toTick -= m;
        }
        core.clock += n;
    };

    // A row starts: the players call it at its first tick
    core.rowStarts = function(pos, row, pattern) {
        const p = core.player;
        const e = { frame: core.tickFrame, pos: pos, row: row, pattern: pattern, speed: p.speed, bpm: p.bpm };
        if (core.logRows) core.logRows.push(e);
        if (core.events.length < 256) core.events.push(e);
        rowEvent = e;
    };

    // The speed and the tempo of a row are the ones its own effects set
    let rowEvent = null;
    function rowDone() {
        if (!rowEvent) return;
        rowEvent.speed = core.player.speed;
        rowEvent.bpm = core.player.bpm;
        rowEvent = null;
    }

    /* }}} */

    /* {{{ Transport */

    core.detect = function(bytes) {
        for (const f of core.formats) if (f.detect(bytes)) return f;
        return null;
    };

    // Reads a module (a Uint8Array). Returns the song, or throws.
    core.load = function(bytes) {
        const f = core.detect(bytes);
        if (!f) throw new Error("Not a module this player reads (MOD, XM, S3M)");
        core.stop();
        const song = f.load(bytes);
        song.format = f;
        for (const s of song.samples) if (s && s.pcm) core.buildSample(s);
        core.use(song);
        return song;
    };

    // Takes a song that was read by another core (on another thread: a copy, its samples already built and
    // without its format, which doesn't cross). Nothing is read nor built here.
    core.adopt = function(song) {
        const f = core.formats.find((x) => x.name === song.type);
        if (!f) throw new Error("No player for a song of type " + song.type);
        core.stop();
        song.format = f;
        core.use(song);
        return song;
    };

    // Plays a song built or read elsewhere (the interface edits the one it gives)
    core.use = function(song) {
        core.song = song;
        core.setChannels(song.channels);
        core.player = song.format.create(song);
        core.ledByModule = false;
        core.playing = false;
        toTick = 0;
        tickFraction = 0;
        core.player.reset(0, 0);
    };

    core.play = function(pos, row, mode) {
        if (!core.player) return;
        core.mode = mode || "song";
        core.silence();
        core.player.reset(pos | 0, row | 0);
        core.playing = true;
        toTick = 0;
        tickFraction = 0;
    };

    core.stop = function() {
        core.playing = false;
        core.silence();
    };

    core.silence = function() {
        for (const v of core.voices) {
            if (core.ramp && v.on) { aim(v, 0, 0); v.stopping = true; } else v.on = false;
            v.queued = null;
            v.ghost.on = false;
        }
    };

    /*
     * The length of the song: the player runs without sound until it comes back to a row it already played (or
     * stops). Returns { frames, seconds, rows: [{ frame, pos, row, pattern, speed, bpm }], loops (true when it ends
     * by going back) }. The song is ready to play from the start after.
     */
    core.scan = function(maxSeconds) {
        const p = core.player;
        if (!p) return null;
        const keep = { log: core.logRows, events: core.events, playing: core.playing, clock: core.clock, mode: core.mode, loop: core.loop };
        const rows = [];
        core.logRows = rows;
        core.events = [];
        core.mode = "song";
        core.loop = false;
        core.scanning = true;
        p.reset(0, 0);
        let frame = 0, fraction = 0;
        const limit = (maxSeconds || 3600) * sampleRate;
        while (!p.ended && frame < limit) {
            core.tickFrame = frame;
            p.tick(true);
            rowDone();
            if (p.ended) break;
            const len = sampleRate * 2.5 / (p.bpm > 0 ? p.bpm : 125) + fraction, whole = Math.floor(len);
            fraction = len - whole;
            frame += whole;
        }
        core.scanning = false;
        core.logRows = keep.log;
        core.events = keep.events;
        core.clock = keep.clock;
        core.mode = keep.mode;
        core.loop = keep.loop;
        core.silence();
        for (const v of core.voices) { v.on = false; v.ghost.on = false; }
        p.reset(0, 0);
        core.playing = false;
        return { frames: frame, seconds: frame / sampleRate, rows: rows, loops: !!p.looped };
    };

    /* }}} */

    /* {{{ Helpers of the formats */

    core.text = function(b, o, n) {
        let s = "";
        for (let i = 0; i < n; i++) {
            const c = b[o + i];
            if (!c) break;
            s += String.fromCharCode(c >= 32 && c < 127 ? c : 32);
        }
        return s.replace(/\s+$/, "");
    };

    /*
     * The rows that were played, to know when a song comes back on itself. A row repeated by a loop of the
     * pattern (E6x, SBx) or by a delay isn't a way back.
     */
    core.Visited = function(orders) {
        const seen = new Uint8Array(orders * 256);
        return {
            clear: () => seen.fill(0),
            // true when the row was already played
            mark: (pos, row) => {
                const k = (pos << 8) | (row & 255);
                if (seen[k]) return true;
                seen[k] = 1;
                return false;
            },
            // a loop of the pattern goes back: its rows will be played again
            unmark: (pos, from, to) => { for (let r = from; r <= to; r++) seen[(pos << 8) | (r & 255)] = 0; }
        };
    };

    /* }}} */

    return core;
}

if (typeof module !== "undefined") module.exports = TrackerCore;
