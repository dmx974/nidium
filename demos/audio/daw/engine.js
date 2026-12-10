/*
    The engine the views talk to. Today it's an adapter on the audio graph of nidium: one
    custom-source node renders the whole timeline on the audio thread (the clips of each track, the
    notes of the MIDI tracks through a small synthesizer, gain, pan, mute and solo, then the
    master with its meters). When the timeline of the native engine exists, only this file changes.

    What the views use:

        engine.play(pos) stop() locate(pos) setLoop(loop)
        engine.setTrack(track)        after its gain, pan, mute or solo changed
        engine.setClips(track)        after its clips changed
        engine.setAutomation(track)   after the points of its volume automation changed
        engine.position(now)          the sample that is heard at |now| (performance.now())
        engine.meters                 Float32Array: peak of each track since the last report
        engine.master                 { peakL, peakR, momentary, shortTerm, integrated, blocks }
        engine.load, loadPeak         the time of a block over its duration, for the whole graph
        engine.measure() capture()    what the master gives, for the tests

    Nothing clicks: a stop, a jump (locate, the loop), a mute, a solo and a change of the clips of a
    track that sounds are all fades of 4 ms, and so are the ends of a clip cut in its sound.

    core() is sent to the audio thread as text: it can use nothing outside itself.
*/
(function() {

const DAW = window.DAW = window.DAW || {};

// {{{ Audio thread
function core() {
    const S = {
        sr: 48000, length: 0, sources: [], tracks: [], pos: 0, playing: false,
        loop: { start: 0, end: 0, on: false }, anySolo: false, masterGain: 0.25,
        mono: new Float32Array(16384), gainA: new Float64Array(16384), gainB: new Float64Array(16384), blocks: 0, reportEvery: 2,
        peakL: 0, peakR: 0, measure: null, capture: null, quiet: 0, done: 0,
        // Fades, in samples: the length of all of them, where the last jump landed, the fade out before a stop or a jump
        fade: 192, jump: -1, fading: false, fadeLeft: 0, pending: -1, stopAt: -1, serial: 0,
        // The soft ceiling of the master: only when no limiter follows this node
        ceiling: true,
    };

    // {{{ Loudness (ITU-R BS.1770): two filters, then the mean square of 400 ms and 3 s windows
    const K = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585,
               1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621];
    const kz = new Float64Array(8);
    const hops = new Float64Array(30);
    const gated = new Float32Array(1 << 16);
    const L = { hop: 4800, count: 0, sum: 0, index: 0, filled: 0, blocks: 0, momentary: -100, shortTerm: -100, integrated: -100 };
    const lufs = (ms) => ms > 1e-12 ? -0.691 + 10 * Math.log10(ms) : -100;

    function loudnessReset() {
        kz.fill(0);
        hops.fill(0);
        L.count = L.sum = L.index = L.filled = L.blocks = 0;
        L.momentary = L.shortTerm = L.integrated = -100;
    }

    function loudness(left, right, n) {
        let z0 = kz[0], z1 = kz[1], z2 = kz[2], z3 = kz[3], z4 = kz[4], z5 = kz[5], z6 = kz[6], z7 = kz[7];
        let sum = L.sum, count = L.count;

        for (let i = 0; i < n; i++) {
            // Transposed direct form 2, left then right
            let x = left[i], y = K[0] * x + z0;
            z0 = K[1] * x - K[3] * y + z1; z1 = K[2] * x - K[4] * y;
            let w = K[5] * y + z2;
            z2 = K[6] * y - K[8] * w + z3; z3 = K[7] * y - K[9] * w;
            sum += w * w;

            x = right[i]; y = K[0] * x + z4;
            z4 = K[1] * x - K[3] * y + z5; z5 = K[2] * x - K[4] * y;
            w = K[5] * y + z6;
            z6 = K[6] * y - K[8] * w + z7; z7 = K[7] * y - K[9] * w;
            sum += w * w;

            if (++count == L.hop) {
                hops[L.index] = sum / L.hop;
                L.index = (L.index + 1) % 30;
                L.filled = Math.min(30, L.filled + 1);
                sum = 0;
                count = 0;

                // The last 400 ms, the last 3 s
                let m = 0, s = 0;
                for (let k = 1; k <= 4; k++) m += hops[(L.index - k + 30) % 30];
                for (let k = 0; k < 30; k++) s += hops[k];
                m /= 4;
                L.momentary = lufs(m);
                L.shortTerm = lufs(s / Math.max(4, L.filled));

                // Integrated: the 400 ms blocks over -70 LUFS, then the ones within 10 LU of their mean
                if (L.filled >= 4 && L.momentary > -70 && L.blocks < gated.length) {
                    gated[L.blocks++] = m;
                    let mean = 0;
                    for (let k = 0; k < L.blocks; k++) mean += gated[k];
                    const gate = mean / L.blocks * 0.1;
                    let total = 0, kept = 0;
                    for (let k = 0; k < L.blocks; k++) {
                        if (gated[k] >= gate) { total += gated[k]; kept++; }
                    }
                    L.integrated = kept ? lufs(total / kept) : -100;
                }
            }
        }

        kz[0] = z0; kz[1] = z1; kz[2] = z2; kz[3] = z3; kz[4] = z4; kz[5] = z5; kz[6] = z6; kz[7] = z7;
        L.sum = sum;
        L.count = count;
    }
    // }}}

    function seekTrack(t, pos) {
        // First clip that can end after the position (they are sorted by their start and can overlap), and first note from it on
        const c = t.clips, back = pos - t.longest;
        let lo = 0, hi = c.length / 5;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (c[mid * 5] > back) hi = mid; else lo = mid + 1;
        }
        t.cursor = lo;

        const notes = t.notes;
        lo = 0; hi = notes.length / 4;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (notes[mid * 4] >= pos) hi = mid; else lo = mid + 1;
        }
        t.note = lo;
        for (const v of t.voices) v.on = false;
    }

    /*
        The song goes on from |pos|. Nothing clicks: what was playing has faded out before (see
        process()), and a clip entered after its start fades in from here (S.jump, see render()).
        A clip that starts right here keeps its attack.
    */
    function jumpTo(pos) {
        S.pos = pos;
        S.jump = pos;
        for (const t of S.tracks) seekTrack(t, pos);
        mark(1);
    }

    // What plays fades out, then the song stops, or goes on from S.pending
    function fadeOut() {
        if (!S.fading) {
            S.fading = true;
            S.fadeLeft = S.fade;
            mark(0);
        }
    }

    // For the tests: where in the capture something happened (0 a fade out starts, 1 a jump, 2 a track changes)
    function mark(kind) {
        const c = S.capture;
        if (c) c.marks.push(c.at + S.done, kind);
    }

    function makeTrack(d) {
        const voices = [];
        for (let i = 0; i < 12; i++) voices.push({ on: false, phase: 0, inc: 0, env: 0, level: 0, hold: 0, low: 0, cut: 0, wait: 0 });
        return {
            gain: 1, left: 0.7, right: 0.7, mute: false, solo: false, clips: d.clips, notes: d.notes, longest: d.longest, cursor: 0, note: 0, voices, peak: 0,
            // The gains of the two sides now, where they go, and the samples left to get there
            gl: 0, gr: 0, tl: 0, tr: 0, ramp: 0, swap: null,
            // What goes to the two send buses, after the fader: now, and where it goes
            sendA: 0, sendB: 0, sa: 0, sb: 0, tsa: 0, tsb: 0,
            // Its inserts, before the fader: each has a |mix| that goes to |on| in the time of a fade
            filter: { on: 0, mix: 0, amount: 0.3, g: 0, glide: 0, ic1: 0, ic2: 0 },
            comp: { on: 0, mix: 0, amount: 0.5, env: 0 },
            drive: { on: 0, mix: 0, amount: 0.3, d: 1 },
            // For the meters: the sum of the squares and the number of samples since the last report
            square: 0, counted: 0,
            // The automation of its volume: [position, value] each, and the last point before the song
            auto: d.auto, autoAt: -1, autoOld: d.auto, autoFade: 0,
        };
    }

    function setTrack(t, d) {
        const angle = (Math.max(-1, Math.min(1, d.pan)) + 1) * Math.PI / 4;
        t.gain = d.gain;
        t.left = Math.cos(angle);
        t.right = Math.sin(angle);
        t.mute = d.mute;
        t.solo = d.solo;
        // A send level of 1 is the level of the track: the gain is its square
        t.sendA = d.sends[0] * d.sends[0];
        t.sendB = d.sends[1] * d.sends[1];
        for (const fx of d.inserts) {
            const to = t[fx.type];
            to.on = fx.on ? 1 : 0;
            to.amount = fx.amount;
        }
    }

    // Where the gains of the tracks go, after a mute, a solo, a fader: they get there in the time of a fade
    function retarget() {
        S.anySolo = S.tracks.some((t) => t.solo);
        for (const t of S.tracks) {
            const on = !t.mute && (!S.anySolo || t.solo) && !t.swap;
            const tl = on ? t.gain * t.left : 0, tr = on ? t.gain * t.right : 0;
            if (tl == t.tl && tr == t.tr && t.sendA == t.tsa && t.sendB == t.tsb) continue;
            t.tl = tl;
            t.tr = tr;
            t.tsa = t.sendA;
            t.tsb = t.sendB;
            if (S.playing) {
                t.ramp = S.fade;
            } else {
                t.gl = tl;
                t.gr = tr;
                t.sa = t.tsa;
                t.sb = t.tsb;
                t.ramp = 0;
            }
        }
    }

    // The clips of a track changed while it sounds: its gain went down with the old ones, and comes back with the new ones
    function swapClips(t, pos) {
        t.clips = t.swap.clips;
        t.notes = t.swap.notes;
        t.longest = t.swap.longest;
        t.swap = null;
        seekTrack(t, pos);
        retarget();
    }

    /*
        The inserts of a track on its samples, in this order: a low cut (12 dB per octave), a
        compressor (4:1) and a saturation. Each one is mixed with what it gets by its |mix|, which
        goes to 0 or 1 in the time of a fade when it's put off or on.
    */
    function inserts(t, buf, count) {
        const step = 1 / S.fade;

        const f = t.filter;
        if (f.on || f.mix > 0) {
            // From 20 Hz to 2 kHz; the coefficient glides to where the knob is
            const want = Math.tan(Math.PI * 20 * Math.pow(100, f.amount) / S.sr), k = 1.4142;
            let g = f.g || want, ic1 = f.ic1, ic2 = f.ic2, mix = f.mix;
            const on = f.on, dg = (want - g) / count;
            for (let i = 0; i < count; i++) {
                g += dg;
                const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, x = buf[i];
                const v3 = x - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + g * a2 * v3;
                ic1 = 2 * v1 - ic1;
                ic2 = 2 * v2 - ic2;
                if (mix != on) mix = on ? Math.min(1, mix + step) : Math.max(0, mix - step);
                buf[i] = x + (x - k * v1 - v2 - x) * mix;
            }
            f.g = want;
            f.ic1 = Math.abs(ic1) < 1e-20 ? 0 : ic1;
            f.ic2 = Math.abs(ic2) < 1e-20 ? 0 : ic2;
            f.mix = mix;
        }

        const c = t.comp;
        if (c.on || c.mix > 0) {
            // The threshold from -6 to -40 dB; 5 ms to come down, 120 ms to come back
            const threshold = Math.pow(10, (-6 - 34 * c.amount) / 20), attack = 1 - Math.exp(-1 / (0.005 * S.sr)), release = 1 - Math.exp(-1 / (0.12 * S.sr));
            let env = c.env, mix = c.mix;
            const on = c.on;
            for (let i = 0; i < count; i++) {
                const x = buf[i], a = x < 0 ? -x : x;
                env += (a - env) * (a > env ? attack : release);
                if (mix != on) mix = on ? Math.min(1, mix + step) : Math.max(0, mix - step);
                // Over the threshold, 4 dB in give 1 dB out
                if (env > threshold) buf[i] = x + (x * Math.pow(threshold / env, 0.75) - x) * mix;
            }
            c.env = env < 1e-20 ? 0 : env;
            c.mix = mix;
        }

        const d = t.drive;
        if (d.on || d.mix > 0) {
            // Up to 24 dB into the curve, which ends at 1 whatever comes
            const want = Math.pow(10, d.amount * 24 / 20), on = d.on;
            let gain = d.d, mix = d.mix;
            const dg = (want - gain) / count;
            for (let i = 0; i < count; i++) {
                gain += dg;
                const x = buf[i];
                if (mix != on) mix = on ? Math.min(1, mix + step) : Math.max(0, mix - step);
                buf[i] = x + (Math.tanh(x * gain) - x) * mix;
            }
            d.d = want;
            d.mix = mix;
        }
    }

    /*
        The gain an automation of the volume gives to |count| samples from |pos|, written in |out|:
        the value is a line between two points ([position, value] each in |a|), and the gain is
        (value / 0.75) cubed. |k| is the last point before the song, if it's known (else -1);
        the one at the end of these samples is returned.
    */
    function curve(a, k, pos, count, out) {
        const n = a.length / 2;
        if (!n) {
            out.fill(1, 0, count);
            return -1;
        }

        // The last point at or before |pos|
        if (k >= n || (k >= 0 && a[k * 2] > pos)) k = -1;
        while (k + 1 < n && a[k * 2 + 2] <= pos) k++;

        let i = 0;
        while (i < count) {
            let v = a[1], slope = 0, until = count;
            if (k < 0) {
                // Before the first point: its value
                until = Math.min(count, a[0] - pos);
            } else if (k + 1 >= n) {
                v = a[k * 2 + 1];
            } else {
                const p0 = a[k * 2], p1 = a[k * 2 + 2];
                slope = (a[k * 2 + 3] - a[k * 2 + 1]) / (p1 - p0);
                v = a[k * 2 + 1] + (pos + i - p0) * slope;
                until = Math.min(count, p1 - pos);
            }
            for (let j = 0; i < until; i++, j++) {
                const g = (v + j * slope) * (1 / 0.75);
                out[i] = g * g * g;
            }
            if (i < count) k++;
        }
        return k;
    }

    // The automation of a track on its samples. When its points just changed, the gain goes from the old curve to the new one in a fade
    function automate(t, buf, pos, count) {
        const gain = S.gainA;
        t.autoAt = curve(t.auto, t.autoAt, pos, count, gain);

        if (t.autoFade > 0) {
            const old = S.gainB, F = S.fade;
            let left = t.autoFade;
            curve(t.autoOld, -1, pos, count, old);
            for (let i = 0; i < count && left > 0; i++, left--) {
                const m = left / F;
                gain[i] = old[i] * m + gain[i] * (1 - m);
            }
            t.autoFade = left;
        }
        for (let i = 0; i < count; i++) buf[i] *= gain[i];
    }

    // The notes of a MIDI track: a saw and a square through a filter that closes
    function synth(t, buf, pos, count) {
        const notes = t.notes, voices = t.voices, end = pos + count;
        let any = false;

        while (t.note * 4 < notes.length && notes[t.note * 4] < end) {
            const o = t.note++ * 4;
            // A free voice, or the quietest one
            let v = voices[0];
            for (const w of voices) {
                if (!w.on) { v = w; break; }
                if (w.env * w.level < v.env * v.level) v = w;
            }
            v.on = true;
            v.phase = 0;
            v.inc = 440 * Math.pow(2, (notes[o + 2] - 69) / 12) / S.sr;
            v.level = notes[o + 3] / 127 * 0.35;
            v.env = 0;
            v.low = 0;
            v.cut = 0.5;
            // Samples before it starts (in this call), then before it's released
            v.wait = Math.max(0, notes[o] - pos);
            v.hold = notes[o + 1];
        }

        for (const v of voices) {
            if (!v.on) continue;
            any = true;

            let phase = v.phase, env = v.env, low = v.low, cut = v.cut, hold = v.hold;
            const inc = v.inc, level = v.level, start = v.wait;
            v.wait = 0;
            for (let i = start; i < count; i++) {
                phase += inc;
                if (phase >= 1) phase -= 1;
                const x = (2 * phase - 1) * 0.6 + (phase < 0.5 ? 0.4 : -0.4);
                cut += (0.06 - cut) * 0.0004;
                low += (x - low) * cut;
                if (hold-- > 0) env += (1 - env) * 0.02; else env *= 0.9992;
                buf[i] += low * env * level;
            }
            v.phase = phase; v.env = env; v.low = low; v.cut = cut; v.hold = hold;
            if (hold <= 0 && env < 0.0005) v.on = false;
        }

        return any;
    }

    // |count| samples of the song at S.pos, added to the output at |offset|
    function render(left, right, offset, count) {
        const pos = S.pos, end = pos + count, mono = S.mono, sources = S.sources, F = S.fade, jump = S.jump;

        for (const t of S.tracks) {
            const clips = t.clips, total = clips.length / 5;
            let any = false, cleared = false;

            while (t.cursor < total && clips[t.cursor * 5] + t.longest <= pos) t.cursor++;

            const active = t.gl != 0 || t.gr != 0 || t.ramp > 0;

            for (let c = t.cursor; c < total && clips[c * 5] < end; c++) {
                if (!active) break;
                const o = c * 5, cs = clips[o], ce = cs + clips[o + 1], off = clips[o + 2], source = sources[clips[o + 3]], gain = clips[o + 4];
                if (!source || ce <= pos) continue;
                if (!cleared) { mono.fill(0, 0, count); cleared = true; }

                const from = Math.max(cs, pos), to = Math.min(ce, end);
                let at = off + (from - cs), i = from - pos;
                const n = Math.min(to - from, source.length - at);

                /*
                    A clip that doesn't start where its sound starts fades in, and so does one entered
                    after its start by a jump of the song; one that ends before its sound fades out.
                */
                let fin = off > 0 ? cs : -1;
                if (jump > cs && jump < ce) fin = jump;
                const fout = off + (ce - cs) < source.length ? ce : -1;

                if ((fin < 0 || from >= fin + F) && (fout < 0 || to <= fout - F)) {
                    for (let k = 0; k < n; k++, i++, at++) {
                        mono[i] += source[at] * gain;
                    }
                } else {
                    for (let k = 0, p = from; k < n; k++, i++, at++, p++) {
                        let g = gain;
                        if (fin >= 0 && p < fin + F) g *= (p - fin) / F;
                        if (fout >= 0 && p > fout - F) g *= (fout - p) / F;
                        mono[i] += source[at] * g;
                    }
                }
                any = true;
            }

            if (t.notes.length) {
                if (!active) {
                    // The notes go by unheard
                    while (t.note * 4 < t.notes.length && t.notes[t.note * 4] < end) t.note++;
                    for (const v of t.voices) v.on = false;
                } else {
                    if (!cleared) { mono.fill(0, 0, count); cleared = true; }
                    any = synth(t, mono, pos, count) || any;
                }
            }

            if (any) inserts(t, mono, count);
            if (any && (t.auto.length || t.autoFade > 0)) automate(t, mono, pos, count);

            if (!any) {
                // Silence: the gains are where they go at once
                t.autoFade = 0;
                t.gl = t.tl;
                t.gr = t.tr;
                t.sa = t.tsa;
                t.sb = t.tsb;
                t.ramp = 0;
                t.counted += count;
                if (t.swap) swapClips(t, end);
                continue;
            }

            let gl = t.gl, gr = t.gr, peak = 0, square = 0;
            if (t.ramp > 0 || t.sa != 0 || t.sb != 0) {
                // The gains on their way, and the two send buses, which take the track after its fader
                const tl = t.tl, tr = t.tr, tsa = t.tsa, tsb = t.tsb, aL = S.busAL, aR = S.busAR, bL = S.busBL, bR = S.busBR;
                let ramp = t.ramp, sa = t.sa, sb = t.sb;
                for (let i = 0; i < count; i++) {
                    if (ramp > 0) {
                        gl += (tl - gl) / ramp;
                        gr += (tr - gr) / ramp;
                        sa += (tsa - sa) / ramp;
                        sb += (tsb - sb) / ramp;
                        ramp--;
                    }
                    const v = mono[i], l = v * gl, r = v * gr;
                    if (v > peak) peak = v; else if (-v > peak) peak = -v;
                    square += v * v;
                    left[offset + i] += l;
                    right[offset + i] += r;
                    aL[offset + i] += l * sa;
                    aR[offset + i] += r * sa;
                    bL[offset + i] += l * sb;
                    bR[offset + i] += r * sb;
                }
                t.ramp = ramp;
                t.gl = ramp ? gl : tl;
                t.gr = ramp ? gr : tr;
                t.sa = ramp ? sa : tsa;
                t.sb = ramp ? sb : tsb;
                if (!ramp && t.swap) swapClips(t, end);
            } else {
                for (let i = 0; i < count; i++) {
                    const v = mono[i];
                    if (v > peak) peak = v; else if (-v > peak) peak = -v;
                    square += v * v;
                    left[offset + i] += v * gl;
                    right[offset + i] += v * gr;
                }
            }
            // Before the fader: the report applies the gains of the two sides
            if (peak > t.peak) t.peak = peak;
            t.square += square;
            t.counted += count;
        }
    }

    // The fade out before a stop or a jump, and the one that ends at the end of the loop
    function envelope(left, right, offset, count) {
        const F = S.fade, loop = S.loop;
        const toLoop = loop.on && S.pos < loop.end ? loop.end - S.pos : Infinity;
        if (!S.fading && toLoop - count >= F) return;

        for (let i = 0; i < count; i++) {
            let g = S.fading ? (S.fadeLeft - 1 - i) / F : 1;
            const d = toLoop - i;
            if (d <= F) g = Math.min(g, (d - 1) / F);
            if (g < 0) g = 0;
            left[offset + i] *= g;
            right[offset + i] *= g;
        }
    }

    /*
        Three nodes give the graph what the timeline computes: the master (0), the bus of the first
        send (1) and the bus of the second (2), two channels each. The block of a round is computed
        once, for the three: a node that is called and already gave its part starts a new round,
        so the order the graph calls them in doesn't matter.
    */
    function give(frames, node, which) {
        const n = frames.size, bit = 1 << which;
        if (which == 0) S.node = node;
        if (!S.block || S.block.size != n) {
            S.block = { size: n, data: [0, 1, 2, 3, 4, 5].map(() => new Float32Array(n)) };
            S.given = 7;
        }
        if (S.given & bit) {
            // Only the master node sends the reports: nothing is computed before it's known
            if (S.node) process(S.block, S.node);
            S.given = 0;
        }
        S.given |= bit;
        frames.data[0].set(S.block.data[which * 2]);
        frames.data[1].set(S.block.data[which * 2 + 1]);
    }

    // A block of six channels: the master, then the two send buses
    function process(frames, node) {
        const n = frames.size, left = frames.data[0], right = frames.data[1];
        const sends = true;

        S.busAL = frames.data[2];
        S.busAR = frames.data[3];
        S.busBL = frames.data[4];
        S.busBR = frames.data[5];
        for (let c = 0; c < 6; c++) frames.data[c].fill(0);

        const before = S.pos;
        let done = 0;
        while (done < n && S.playing) {
            const loop = S.loop;
            S.done = done;
            if (S.pos == S.stopAt) {
                S.stopAt = -1;
                S.pending = -1;
                fadeOut();
            }

            let count = n - done;
            if (S.fading && count > S.fadeLeft) count = S.fadeLeft;
            if (S.stopAt > S.pos && S.pos + count > S.stopAt) count = S.stopAt - S.pos;
            if (loop.on && S.pos < loop.end && S.pos + count > loop.end) count = loop.end - S.pos;
            if (S.pos + count > S.length) count = S.length - S.pos;
            if (count > 0) {
                render(left, right, done, count);
                envelope(left, right, done, count);
            }
            S.pos += count;
            done += count;
            S.done = done;
            if (S.jump >= 0 && S.pos >= S.jump + S.fade) S.jump = -1;

            if (S.fading && (S.fadeLeft -= count) <= 0) {
                S.fading = false;
                if (S.pending >= 0) {
                    jumpTo(S.pending);
                    S.pending = -1;
                } else {
                    S.playing = false;
                }
            } else if (loop.on && S.pos == loop.end) {
                jumpTo(loop.start);
            } else if (S.pos >= S.length) {
                S.playing = false;
            }
        }
        S.done = 0;

        // The master: its gain, a soft ceiling, the meters
        // The gain of the master glides to where its fader is
        const m = S.measure, ceiling = S.ceiling, dg = (S.masterGain - S.masterNow) / n;
        let peakL = S.peakL, peakR = S.peakR, g = S.masterNow;
        for (let i = 0; i < n; i++) {
            g += dg;
            let l = left[i] * g, r = right[i] * g;
            if (m) {
                const p = before + i;
                if (p >= m.from && p < m.to) {
                    m.left += l * l;
                    m.right += r * r;
                    m.sendA += S.busAL[i] * S.busAL[i];
                    m.sendB += S.busBL[i] * S.busBL[i];
                    m.count++;
                }
            }
            if (ceiling) {
                // Over 0.8 the curve bends, and never reaches 1
                if (l > 0.8) l = 0.8 + 0.2 * Math.tanh((l - 0.8) * 5); else if (l < -0.8) l = -0.8 - 0.2 * Math.tanh((-l - 0.8) * 5);
                if (r > 0.8) r = 0.8 + 0.2 * Math.tanh((r - 0.8) * 5); else if (r < -0.8) r = -0.8 - 0.2 * Math.tanh((-r - 0.8) * 5);
            }
            left[i] = l;
            right[i] = r;
            const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
            if (al > peakL) peakL = al;
            if (ar > peakR) peakR = ar;
        }
        S.peakL = peakL;
        S.peakR = peakR;
        S.masterNow = S.masterGain;
        if (sends) {
            // The buses follow the master fader too
            for (let c = 2; c < 6; c++) {
                const bus = frames.data[c];
                for (let i = 0; i < n; i++) bus[i] *= g;
            }
        }
        loudness(left, right, n);

        if (m && (S.pos >= m.to || !S.playing) && m.count > 0) {
            node.send({ measure: { id: m.id, left: m.left, right: m.right, sendA: m.sendA, sendB: m.sendB, count: m.count } });
            S.measure = null;
        }

        // For the tests: what goes to the output, sample by sample
        const c = S.capture;
        if (c) {
            const k = Math.min(n, c.left.length - c.at);
            c.left.set(left.subarray(0, k), c.at);
            c.right.set(right.subarray(0, k), c.at);
            c.at += k;
            if (c.at >= c.left.length) {
                node.send({ capture: { id: c.id, left: c.left, right: c.right, marks: c.marks } });
                S.capture = null;
            }
        }

        // Nothing is said once it's stopped and the views know it: they draw nothing at rest
        S.blocks++;
        S.quiet = S.playing ? 0 : S.quiet + 1;
        if (S.blocks % S.reportEvery == 0 && S.quiet <= S.reportEvery * 2) {
            // For each track: its peak on the left and on the right, then its RMS on both, after the fader and the pan
            const peaks = new Float32Array(S.tracks.length * 4);
            for (let i = 0; i < S.tracks.length; i++) {
                const t = S.tracks[i], rms = t.counted ? Math.sqrt(t.square / t.counted) : 0, gl = Math.abs(t.gl), gr = Math.abs(t.gr);
                peaks[i * 4] = t.peak * gl;
                peaks[i * 4 + 1] = t.peak * gr;
                peaks[i * 4 + 2] = rms * gl;
                peaks[i * 4 + 3] = rms * gr;
                t.peak = t.square = t.counted = 0;
            }
            node.send({
                pos: S.pos, playing: S.playing, peaks, peakL: S.peakL, peakR: S.peakR,
                momentary: L.momentary, shortTerm: L.shortTerm, integrated: L.integrated, blocks: S.blocks, serial: S.serial,
            });
            S.peakL = S.peakR = 0;
        }
    }

    const clamp = (pos) => Math.max(0, Math.min(S.length, Math.round(pos)));

    function set(key, value) {
        switch (key) {
            case "boot":
                S.sr = value.sr;
                S.length = value.length;
                S.masterGain = S.masterNow = value.masterGain;
                S.ceiling = value.ceiling;
                S.block = null;
                S.node = null;
                S.fade = Math.max(1, Math.round(value.fade * value.sr));
                L.hop = Math.round(value.sr / 10);
                break;
            case "master":
                S.masterGain = value;
                break;
            case "fade":
                S.fade = Math.max(1, Math.round(value * S.sr));
                break;
            case "source":
                S.sources[value.index] = value.data;
                break;
            case "tracks":
                S.tracks = value.map((d) => {
                    const t = makeTrack(d);
                    setTrack(t, d);
                    seekTrack(t, S.pos);
                    return t;
                });
                retarget();
                break;
            case "track":
                setTrack(S.tracks[value.index], value);
                retarget();
                mark(2);
                break;
            case "auto": {
                const t = S.tracks[value.index];
                t.autoOld = t.auto;
                t.autoFade = S.playing ? S.fade : 0;
                t.auto = value.points;
                t.autoAt = -1;
                mark(2);
                break;
            }
            case "clips": {
                const t = S.tracks[value.index];
                t.swap = value;
                mark(2);
                if (S.playing && (t.gl != 0 || t.gr != 0 || t.ramp > 0)) retarget(); else swapClips(t, S.pos);
                break;
            }
            case "play":
                loudnessReset();
                S.stopAt = -1;
                S.serial = value.serial;
                if (S.playing) {
                    S.pending = clamp(value.pos);
                    fadeOut();
                } else {
                    S.playing = true;
                    jumpTo(clamp(value.pos));
                }
                break;
            case "stop":
                if (S.playing) {
                    S.pending = -1;
                    fadeOut();
                }
                break;
            case "stopAt":
                S.stopAt = clamp(value);
                break;
            case "locate":
                if (S.playing) {
                    S.pending = clamp(value);
                    fadeOut();
                } else {
                    S.pos = clamp(value);
                    for (const t of S.tracks) seekTrack(t, S.pos);
                }
                break;
            case "loop":
                S.loop = { start: Math.round(value.start), end: Math.round(value.end), on: value.on && value.end > value.start };
                break;
            case "measure":
                S.measure = { id: value.id, from: value.from, to: value.to, left: 0, right: 0, sendA: 0, sendB: 0, count: 0 };
                break;
            case "capture":
                S.capture = { id: value.id, left: new Float32Array(value.samples), right: new Float32Array(value.samples), at: 0, marks: [] };
                break;
        }
    }

    return { set, give };
}

// These two are sent as text too
function audioSetter(key, value, scope) {
    try {
        // In the global of the audio thread: the nodes of the two buses read it too
        if (key == "boot") globalThis.dawCore = (0, eval)("(" + value.source + ")")();
        if (globalThis.dawCore) globalThis.dawCore.set(key, value);
    } catch (e) {
        this.send({ error: "DAW engine: " + e + "\n" + (e && e.stack) });
    }
}

function audioProcessor(frames, scope) {
    if (!globalThis.dawCore) return;
    try {
        globalThis.dawCore.give(frames, this, 0);
    } catch (e) {
        globalThis.dawCore = null;
        this.send({ error: "DAW engine: " + e + "\n" + (e && e.stack) });
    }
}

// The two send buses: what the timeline computed for them in this round
function audioBusA(frames, scope) {
    if (globalThis.dawCore) globalThis.dawCore.give(frames, this, 1);
}

function audioBusB(frames, scope) {
    if (globalThis.dawCore) globalThis.dawCore.give(frames, this, 2);
}
// }}}

class Engine {
    constructor(project) {
        this.project = project;
        this.ok = false;
        this.playing = false;
        // The peak of each track since the last report, after its fader; and for the meters of the mixer, in dBFS: peak left, peak right, RMS left, RMS right
        this.meters = new Float32Array(project.channels);
        this.levels = new Float32Array(project.channels * 4).fill(-200);
        // What the master gives: from the analyser at the end of the graph when there is one (after the effects), else from the audio thread
        this.master = { peakL: 0, peakR: 0, momentary: -100, shortTerm: -100, integrated: -100, blocks: 0 };
        // The effects of the master and of the two sends: native nodes, null when nidium doesn't have them
        this.fx = null;
        this.masterGain = 0.25;
        // Seconds: a stop, a jump of the song, a mute or a solo take this long, so nothing clicks
        this.fade = 0.004;
        this.reports = 0;
        this.reportedPos = 0;
        // The clock of the playhead: the position |base| was heard at |baseAt|
        this.base = 0;
        this.baseAt = 0;
        this.shown = 0;
        this.latency = 0;
        this.measures = new Map();
        this.asked = 0;
        this.serial = 0;
        this.onreport = null;
        this.error = null;

        try {
            this.start();
            this.ok = true;
        } catch (e) {
            this.error = String(e);
            console.log("DAW engine: no sound (" + e + ")");
        }
    }

    start() {
        const project = this.project;
        const dsp = this.dsp = Audio.getContext(512, 2, project.sampleRate);
        const target = this.target = dsp.createNode("target", 2, 0);
        let node;

        /*
            The graph: the timeline gives the master and two send buses, each through a node of two
            channels (see give(), on the audio thread). The buses go through a reverb and a delay,
            then everything goes through the effects of the master and the analyser that measures it:

                master ──────────────┐
                bus A ── reverb ─────┼── eq ── compressor ── limiter ── analyser ── output
                bus B ── delay ──────┘

            One node with six outputs would do, but a wire from output 2 to input 0 of a node of
            two channels crashes when the nodes are destroyed (AudioNode::updateWiresFrame()
            follows a wire with the channel of its start, not of its end).
        */
        try {
            const make = (type, set) => {
                const n = dsp.createNode(type, 2, 2);
                n.set(set);
                return n;
            };
            const wire = (from, to) => {
                dsp.connect(from.output[0], to.input[0]);
                dsp.connect(from.output[1], to.input[1]);
            };
            const bus = (processor) => {
                const n = dsp.createNode("custom-source", 0, 2);
                n.assignProcessor(processor);
                return n;
            };
            const fx = {
                reverb: make("fdn-reverb", { decay: 2.4, size: 0.7, damping: 6000, predelay: 20, mix: 1 }),
                delay: make("stereo-delay", { time: 60000 / project.tempo * 0.75, feedback: 0.42, pingpong: 1, tone: 5000, lowcut: 250, mix: 1 }),
                eq: make("eq", { "b0.on": 1, "b0.type": "highpass", "b0.freq": 28, "b0.q": 0.7, bypass: 0 }),
                compressor: make("compressor", { threshold: -14, ratio: 2, attack: 20, release: 200, knee: 6, makeup: 1, bypass: 0 }),
                limiter: make("limiter", { threshold: -1, release: 80, lookahead: 5, bypass: 0 }),
                analyser: dsp.createNode("analyser", 2, 2),
            };
            node = dsp.createNode("custom-source", 0, 2);
            this.buses = [bus(audioBusA), bus(audioBusB)];
            wire(node, fx.eq);
            wire(this.buses[0], fx.reverb);
            wire(this.buses[1], fx.delay);
            wire(fx.reverb, fx.eq);
            wire(fx.delay, fx.eq);
            wire(fx.eq, fx.compressor);
            wire(fx.compressor, fx.limiter);
            wire(fx.limiter, fx.analyser);
            wire(fx.analyser, target);
            this.fx = fx;
        } catch (e) {
            console.log("DAW engine: no native effects (" + e + "), the master goes straight to the output");
            this.fx = null;
            this.buses = [];
            node = dsp.createNode("custom-source", 0, 2);
            dsp.connect(node.output[0], target.input[0]);
            dsp.connect(node.output[1], target.input[1]);
        }
        this.node = node;

        node.assignSetter(audioSetter);
        node.assignProcessor(audioProcessor);
        node.addEventListener("message", (ev) => this.report(ev.data));

        // Samples between the one the graph computes and the one that is heard
        this.latency = (typeof dsp.latency == "number" && dsp.latency > 0 ? dsp.latency : 0.043) * project.sampleRate;

        node.set("boot", {
            source: String(core), sr: project.sampleRate, length: project.length, masterGain: this.masterGain, fade: this.fade,
            // The limiter is the ceiling when it's there
            ceiling: !this.fx,
        });
        project.sources.forEach((s, index) => {
            s.index = index;
            node.set("source", { index, data: s.data });
        });
        node.set("tracks", this.channels().map((t) => Object.assign(this.clipsOf(t), this.paramsOf(t), { auto: this.autoOf(t).points })));
        node.set("loop", project.loop);
        node.play();
        for (const b of this.buses) b.play();
    }

    channels() {
        return this.project.tracks.filter((t) => t.kind != "folder");
    }

    paramsOf(track) {
        return {
            index: track.channel, gain: track.gain, pan: track.pan, mute: track.mute, solo: track.solo,
            sends: track.sends, inserts: track.inserts.map((fx) => ({ type: fx.type, on: fx.on, amount: fx.amount })),
        };
    }

    // The clips of a track as numbers: [start, length, offset, source, gain] each, and its notes [start, length, pitch, velocity]
    clipsOf(track) {
        const audio = track.clips.filter((c) => c.source && !c.muted), midi = track.clips.filter((c) => c.notes && !c.muted);
        const clips = new Float64Array(audio.length * 5);
        // Whole samples: the audio thread indexes its buffers with them
        audio.forEach((c, i) => clips.set([Math.round(c.start), Math.round(c.length), Math.round(c.offset), c.source.index, c.gain], i * 5));

        let count = 0;
        midi.forEach((c) => count += c.notes.length);
        const notes = new Float64Array(count);
        let o = 0;
        for (const c of midi) {
            for (let n = 0; n < c.notes.length; n += 4) {
                // Only the notes that start inside the clip are played, and they end with it
                const at = c.notes[n] - c.offset;
                if (at < 0 || at >= c.length) continue;
                notes[o++] = Math.round(c.start + at);
                notes[o++] = Math.round(Math.min(c.notes[n + 1], c.length - at));
                notes[o++] = c.notes[n + 2];
                notes[o++] = c.notes[n + 3];
            }
        }
        // By their start, whatever the order of the clips they come from
        if (midi.length > 1) {
            const order = Array.from({ length: o / 4 }, (v, i) => i).sort((x, y) => notes[x * 4] - notes[y * 4]);
            const sorted = new Float64Array(o);
            order.forEach((from, to) => sorted.set(notes.subarray(from * 4, from * 4 + 4), to * 4));
            notes.set(sorted);
        }
        let longest = 0;
        for (const c of audio) longest = Math.max(longest, Math.round(c.length));
        return { index: track.channel, clips, longest, notes: notes.subarray(0, o) };
    }

    // The automation of the volume of a track as numbers: [position, value] each
    autoOf(track) {
        const from = track.automation ? track.automation.points : [], points = new Float64Array(from.length * 2);
        from.forEach((p, i) => { points[i * 2] = Math.round(p[0]); points[i * 2 + 1] = p[1]; });
        return { index: track.channel, points };
    }

    send(key, value) {
        if (this.ok) this.node.set(key, value);
    }

    play(pos) {
        this.playing = true;
        this.base = pos;
        // What is computed now is heard a latency later
        this.baseAt = performance.now() + this.latency / this.project.sampleRate * 1000;
        // The reports say which play they are about: one of the stop before isn't the end of this one
        this.send("play", { pos, serial: ++this.serial });
    }

    stop() {
        this.playing = false;
        this.send("stop", 0);
    }

    locate(pos) {
        this.base = pos;
        this.baseAt = performance.now() + (this.playing ? this.latency / this.project.sampleRate * 1000 : 0);
        this.send("locate", pos);
    }

    setLoop(loop) { this.send("loop", loop); }
    setTrack(track) { this.send("track", this.paramsOf(track)); }
    setClips(track) { this.send("clips", this.clipsOf(track)); }
    // The fader of the master, as a gain
    setMaster(gain) {
        this.masterGain = gain;
        this.send("master", gain);
    }

    /*
        What the master gives after its effects, from the analyser: { peakL, peakR (dBFS), lufsM,
        lufsS, lufsI, correlation... }, or null without the native nodes.
    */
    get analysis() { return this.fx ? this.fx.analyser.meters : null; }
    setAutomation(track) { this.send("auto", this.autoOf(track)); }

    // The sample heard at |now|: the clock of the system, kept on the reports of the audio thread
    position(now) {
        if (!this.playing) return this.base;

        const project = this.project, loop = project.loop;
        let pos = this.base + Math.max(0, now - this.baseAt) * project.sampleRate / 1000;
        if (loop.on && this.base < loop.end && pos >= loop.end) {
            pos = loop.start + (pos - loop.end) % (loop.end - loop.start);
        }
        // A correction of the clock never takes the playhead back: it waits
        if (pos < this.shown && this.shown - pos < project.sampleRate * 0.02) pos = this.shown;
        this.shown = pos;
        return Math.min(project.length, pos);
    }

    report(data) {
        if (data.error) {
            this.error = data.error;
            console.log(data.error);
            return;
        }
        const answer = data.measure || data.capture;
        if (answer) {
            const fn = this.measures.get(answer.id);
            this.measures.delete(answer.id);
            if (fn) fn(answer);
            return;
        }

        const now = performance.now(), m = this.master, sr = this.project.sampleRate;
        this.reports++;
        this.reportedPos = data.pos;
        // One level for the meters of the arrange, and decibels for those of the mixer
        const peaks = data.peaks, levels = this.levels;
        for (let i = 0, n = this.meters.length; i < n; i++) {
            this.meters[i] = Math.hypot(peaks[i * 4], peaks[i * 4 + 1]);
            for (let k = 0; k < 4; k++) {
                const v = peaks[i * 4 + k];
                levels[i * 4 + k] = v > 1e-10 ? 20 * Math.log10(v) : -200;
            }
        }
        m.peakL = data.peakL;
        m.peakR = data.peakR;
        m.momentary = data.momentary;
        m.shortTerm = data.shortTerm;
        m.integrated = data.integrated;
        m.blocks = data.blocks;

        if (this.playing && now >= this.baseAt) {
            // The audio thread is at data.pos: that sample is heard a latency from now
            const heard = data.pos - this.latency, expected = this.position(now), loop = this.project.loop;
            let error = heard - expected;
            if (loop.on && Math.abs(error) > (loop.end - loop.start) / 2) {
                // One of the two already went around the loop
                error -= Math.sign(error) * (loop.end - loop.start);
            }
            if (Math.abs(error) > sr * 0.12) {
                this.base = Math.max(0, heard);
                this.baseAt = now;
            } else {
                // Blocks are computed in bursts: follow their mean, not each one
                this.base = expected + error * 0.04;
                this.baseAt = now;
            }
            if (!data.playing && data.serial == this.serial) {
                // The end of the song
                this.playing = false;
                this.base = data.pos;
            }
        }

        if (this.onreport) this.onreport(data);
    }

    // The time the graph takes for a block over the duration of a block: its mean and its peak (0 to 1)
    get load() { return this.ok && typeof this.dsp.cpuLoad == "number" ? this.dsp.cpuLoad : 0; }
    get loadPeak() { return this.ok && typeof this.dsp.cpuPeak == "number" ? this.dsp.cpuPeak : 0; }

    // {{{ For the tests
    // The energy of the master between two positions of the song: fn({ left, right, count })
    measure(from, to, fn) {
        const id = ++this.asked;
        this.measures.set(id, fn);
        this.send("measure", { id, from, to });
    }

    // The next |samples| of the output: fn({ left, right, marks }), marks being [index, kind]* (see mark() in core())
    capture(samples, fn) {
        const id = ++this.asked;
        this.measures.set(id, fn);
        this.send("capture", { id, samples });
    }

    // Stops when the song gets to |pos|, to the sample
    stopAt(pos) { this.send("stopAt", pos); }
    setFade(seconds) { this.send("fade", seconds); }
    // }}}
}

DAW.Engine = Engine;

})();
