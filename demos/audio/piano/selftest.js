/*
 * Piano: --selftest. The instrument is played as a user plays it (simulated mouse and keys, a virtual MIDI input; the
 * window stays in the background and is silent) and checked by numbers: what the model reports from the audio thread,
 * and what the analyser of nidium measures at the output. --full also plays the whole performance.
 *
 * The model itself is tested offline, without a window: node demos/audio/piano/tools/analyze.js
 */
(function() {
    "use strict";
    window.on("ready", () => {
        if (process.argv.indexOf("--selftest") === -1) return;
        const full = process.argv.indexOf("--full") !== -1;
        const $ = (id) => document.getElementById(id);
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        const mouse = (...a) => window.simulateMouse(...a);
        const key = (code, down) => window._systemEvent(down ? "keydown" : "keyup", code);
        const App = globalThis.PianoApp;
        let failed = 0, count = 0;
        const say = (what, ok, text) => {
            count++;
            if (!ok) failed++;
            console.log("[piano] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
        };
        const dB = (x) => 20 * Math.log10(Math.max(1e-9, x));

        /* What the reports said since clear() */
        const seen = { peak: 0, voices: 0, others: 0, lit: 0, reports: 0, rows: 0 };
        const clear = () => { seen.peak = 0; seen.voices = 0; seen.others = 0; seen.lit = 0; seen.reports = 0; };
        const hook = () => {
            const onreport = Piano.onreport;
            Piano.onreport = (m) => {
                onreport(m);
                seen.peak = Math.max(seen.peak, m.peakL, m.peakR); seen.voices = Math.max(seen.voices, m.voices);
                seen.others = Math.max(seen.others, m.resonators); seen.lit = Math.max(seen.lit, App.ui.keys.held.length);
                seen.reports++; seen.rows = m.row;
            };
        };
        const level = (k) => Piano.report ? Piano.report.levels[k] : 0;
        const rect = (el) => UI.windowRect(el);
        const center = (el) => {
            const r = rect(el), g = el.geometry ? el.geometry() : null;
            return [Math.round(r.left + (g && g.cx !== undefined ? g.cx : r.width / 2)), Math.round(r.top + (g && g.cy !== undefined ? g.cy : r.height / 2))];
        };
        const press = async (x, y, ms) => { mouse("move", x, y); mouse("down", x, y, 1); await wait(ms || 60); mouse("up", x, y, 1); await wait(60); };
        const drag = async (x, y, dx, dy, steps = 6) => {
            mouse("move", x, y); mouse("down", x, y, 1); await wait(40);
            for (let i = 1; i <= steps; i++) { mouse("move", x + Math.round(dx * i / steps), y + Math.round(dy * i / steps), 1); await wait(25); }
            mouse("up", x + dx, y + dy, 1); await wait(60);
        };
        // Where a key of the keyboard on screen is: |depth| 0 at its top, 1 at its front edge
        const keyPoint = (note, depth) => {
            const kb = App.ui.keys, r = rect(kb), k = kb.keyLayout.keys.find((q) => q.note === note);
            return [Math.round(r.left + k.x + k.w * 0.25), Math.round(r.top + k.h * depth)];
        };
        // The output, from the analyser: the spectrum (dB per bin of 48000 / 4096 Hz) and the last samples
        const spec = new Float32Array(2048), scope = new Float32Array(2048);
        const spectrum = () => { Piano.analyser.getSpectrum(spec, -1, 0); return spec; };
        const binHz = () => Piano.dsp.sampleRate / 4096;
        const centroid = () => {
            const s = spectrum(), hz = binHz();
            let a = 0, b = 0;
            for (let i = 3; i * hz < 10000; i++) { const p = Math.pow(10, s[i] / 10); a += p * i * hz; b += p; }
            return a / b;
        };
        const peakNear = (f) => {
            const s = spectrum(), hz = binHz();
            let best = Math.round(f * 0.9 / hz);
            for (let i = best; i <= Math.round(f * 1.1 / hz); i++) if (s[i] > s[best]) best = i;
            const d = 0.5 * (s[best - 1] - s[best + 1]) / (s[best - 1] - 2 * s[best] + s[best + 1]);
            return (best + d) * hz;
        };
        const outRms = () => {
            Piano.analyser.getScope(scope, 0, false);
            let e = 0;
            for (let i = 0; i < scope.length; i++) e += scope[i] * scope[i];
            return Math.sqrt(e / scope.length);
        };
        const quiet = async (ms) => {
            Piano.panic();
            for (const p of ["sustain", "sostenuto", "soft"]) App.setPedal(p, 0, true);
            await wait(ms || 700);
        };

        (async () => {
            // The interpreter alone (iOS) takes some 10 s to warm the model up
            for (let i = 0; i < 300 && !App.ready; i++) await wait(100);
            if (!App.ready) { say("boot", false, Piano.error || "the model never answered"); console.log("[piano] selftest: 1 FAILED"); return window.quit(); }
            hook();
            const dsp = Piano.dsp, info = Piano.info, block = dsp.bufferSize / dsp.sampleRate * 1000;
            say("boot", dsp.sampleRate === 48000 && dsp.bufferSize === 256 && info.warmed > 0, dsp.sampleRate + " Hz, blocks of " + dsp.bufferSize + " (" + block.toFixed(2) + " ms); the model was built in " +
                info.design.toFixed(0) + " ms and warmed up in " + info.warm.toFixed(0) + " ms on the audio thread; latency " + (Piano.latency * 1000).toFixed(1) + " ms (output " + (dsp.latency * 1000).toFixed(1) + " + limiter 1.0)");
            await wait(500);

            // Every piece has a size, the strings stand over the keyboard
            const ids = ["case", "preset", "perform", "lcd", "voices", "cpu", "latency", "meter", "volume", "hardness", "action", "curve", "detune", "sympathy", "duplex", "sustain",
                         "a4", "stretch", "temperament", "lid", "distance", "width", "audience", "reverb", "time", "size", "harp", "strings", "keybed", "keys", "pedals"];
            const empty = ids.filter((id) => { const d = $(id).getDimensions(); return !(d.width > 4 && d.height > 4); });
            // The panel is shown smaller in a window that is too small for it (its title bar counts): the rectangles are in the window, the geometry in the panel
            const k = App.layout.scale, kr = rect(App.ui.keys), hr = rect(App.ui.harp), geo = PianoUI.harpGeometry(hr.width / k, hr.height / k, App.ui.harp.keysLeft, App.ui.harp.keysWidth);
            const off = Math.abs(hr.left + geo.left * k - kr.left), span = (geo.right - geo.left) * k;
            say("layout", empty.length === 0 && App.ui.keys.keyLayout.keys.length === 88 && off < 1.5 && Math.abs(span - kr.width) < 1.5,
                empty.length ? "no size: " + empty.join(", ") : ids.length + " pieces laid out, 88 keys of " + App.ui.keys.keyWidth + " px, the strings start " + off.toFixed(1) + " px from the first key and span " + span.toFixed(1) + " px (the keyboard: " + kr.width.toFixed(1) + ", the panel at " + k.toFixed(3) + ")");

            // At rest: nothing sounds, and the audio thread stops reporting 30 times per second
            clear(); await wait(1000);
            const restReports = seen.reports;
            say("rest", outRms() < 1e-5 && seen.voices === 0 && restReports <= 8, "output " + dB(outRms()).toFixed(0) + " dB, 0 keys, " + restReports + " reports in 1 s");

            // A key of the keyboard on screen, held with the mouse
            $("reverb").setValue(0, true);
            let [x, y] = keyPoint(60, 0.9);
            clear();
            mouse("move", x, y); mouse("down", x, y, 1);
            await wait(350);
            const heldLevel = level(39), lit = App.ui.keys.held.indexOf(60) !== -1, damper = App.ui.strings.held[39], loud = dB(outRms());
            mouse("up", x, y, 1);
            await wait(900);
            say("mouse key", heldLevel > 0.02 && lit && damper === 1 && loud > -50 && level(39) < heldLevel * 0.01 && App.ui.keys.held.length === 0,
                "C4 held: its strings move by " + heldLevel.toFixed(3) + ", output " + loud.toFixed(1) + " dB, key lit: " + lit + ", damper up: " + (damper === 1) + "; 0.9 s after the release: " + level(39).toFixed(5) + ", " + Piano.report.voices + " keys sound");

            // The velocity grows toward the front of the key
            const peaks = [];
            for (const depth of [0.12, 0.5, 0.95]) {
                [x, y] = keyPoint(65, depth);
                clear(); await press(x, y, 120); await wait(250);
                peaks.push(dB(seen.peak));
                await wait(500);
            }
            say("velocity", peaks[1] > peaks[0] + 3 && peaks[2] > peaks[1] + 3, "F4 struck at its top, its middle, its front: peaks of " + peaks.map((p) => p.toFixed(1)).join(", ") + " dB (the last note fell at " + App.ui.curve.last.toFixed(2) + " on the curve)");

            // The keys of the computer: Z is C, ] an octave up, = strikes harder; Space holds the dampers up
            // (a key of the system is ignored for 1 s after a simulated mouse event)
            await wait(700);
            key(122, true); await wait(150);
            const zNote = App.ui.keys.held.slice();
            key(122, false); await wait(100);
            key(93, true); key(93, false); key(61, true); key(61, false);
            const typing = App.typing();
            key(91, true); key(91, false); key(45, true); key(45, false);
            say("computer keys", zNote.length === 1 && zNote[0] === 48 && App.ui.keys.held.length === 0 && typing.octave === 60 && Math.abs(typing.strike - 0.8) < 1e-9 && App.typing().octave === 48,
                "Z plays note " + zNote.join(",") + " (C3 is 48) and stops it; ] gives the octave of note " + typing.octave + ", = a strike of " + typing.strike + "; [ and - bring them back");
            await wait(600);

            key(32, true); await wait(120);
            const pedalDown = App.ui.pedals.sustain, liftShown = App.ui.strings.pedal;
            clear();
            key(113, true); await wait(90); key(113, false);            // Q: C4, staccato
            await wait(1000);
            const ringing = level(39), others = seen.others, keysOn = Piano.report.voices;
            key(32, false); await wait(900);
            say("sustain pedal", pedalDown === 1 && liftShown === 1 && ringing > 0.02 && others > 60 && Piano.report.voices === 0 && App.ui.pedals.sustain === 0,
                "Space down: the pedal shows " + pedalDown + "; a staccato C4 still moves by " + ringing.toFixed(3) + " 1 s later (" + keysOn + " key), " + others + " other strings ring with it; Space up: " + Piano.report.voices + " keys 0.9 s later");

            // The pedals with the mouse: a click latches the left one, a drag takes the right one half way
            const pr = rect(App.ui.pedals), slot = (i) => { const s = App.ui.pedals._slot(i); return [Math.round(pr.left + s.x + s.w / 2), Math.round(pr.top + App.ui.pedals.size * 0.5)]; };
            [x, y] = slot(0); await press(x, y);
            const softOn = App.ui.pedals.soft;
            await press(x, y);
            const softOff = App.ui.pedals.soft;
            [x, y] = slot(2); await drag(x, y, 0, 16);
            const half = App.ui.pedals.sustain;
            await press(x, y); await press(x, y);
            if (App.ui.pedals.sustain > 0) await press(x, y);
            say("pedals by mouse", softOn === 1 && softOff === 0 && half > 0.3 && half < 0.7 && App.ui.pedals.sustain === 0, "una corda: " + softOn + " then " + softOff + " (two clicks); the right pedal dragged 16 px: " + half.toFixed(2) + "; clicked back to " + App.ui.pedals.sustain);

            await wait(300);
            // A knob moved with the mouse reaches the model: a harder felt is a brighter note
            const hk = $("hardness"), [hx, hy] = center(hk), h0 = hk.value;
            await drag(hx, hy, 0, -60);
            const h1 = hk.value;
            const bright = [];
            for (const h of [0.1, 0.9]) {
                hk.setValue(h, true); await wait(80);
                Piano.noteOn(39, 0.8); await wait(140);
                bright.push(centroid());
                Piano.noteOff(39); await wait(700);
            }
            hk.setValue(0.5, true);
            say("hardness", h1 > h0 + 0.1 && bright[1] > bright[0] * 1.25, "dragged up 60 px: " + h0.toFixed(2) + " to " + h1.toFixed(2) + "; the centroid of C4 at the output: " + bright[0].toFixed(0) + " Hz with a felt of 0.1, " + bright[1].toFixed(0) + " Hz with 0.9");

            // The tuning: A4 follows its knob; a click on the arrow of the screen changes the temperament
            const heard = [];
            for (const a4 of [440, 466, 415]) {
                $("a4").setValue(a4, true); await wait(120);
                Piano.noteOn(48, 0.7); await wait(260);
                heard.push(peakNear(a4));
                Piano.noteOff(48); await wait(600);
            }
            $("a4").setValue(440, true);
            const tr = rect(App.ui.temperament);
            await press(Math.round(tr.left + tr.width - 10), Math.round(tr.top + 11));
            const temp = App.ui.temperament.index, tempName = App.ui.temperament.value;
            await press(Math.round(tr.left + 10), Math.round(tr.top + 11));
            say("tuning", Math.abs(heard[0] - 440) < 4 && Math.abs(heard[1] - 466) < 4 && Math.abs(heard[2] - 415) < 4 && temp === 1 && App.ui.temperament.index === 0,
                "A4 heard at " + heard.map((f) => f.toFixed(1)).join(", ") + " Hz for 440, 466 and 415; the right arrow gives \"" + tempName + "\", the left one \"" + App.ui.temperament.value + "\"");

            // MIDI: a virtual input, its messages reach the model on the audio thread
            if (App.virtual) {
                const before = App.midiMessages;
                clear();
                App.virtual.inject([0x90, 64, 100]); App.virtual.inject([0xb0, 64, 127]); App.virtual.inject([0xb0, 67, 127]);
                await wait(300);
                const lv = level(43), shown = App.ui.keys.held.indexOf(64) !== -1, ped = App.ui.pedals.sustain, soft = App.ui.pedals.soft, softModel = Piano.report.soft;
                App.virtual.inject([0x80, 64, 0]); await wait(400);
                const kept = level(43);
                App.virtual.inject([0xb0, 64, 50]); await wait(120);
                const halfPedal = App.ui.pedals.sustain;
                App.virtual.inject([0xb0, 64, 0]); App.virtual.inject([0xb0, 67, 0]); await wait(800);
                say("MIDI", lv > 0.02 && shown && ped === 1 && soft === 1 && softModel === 1 && kept > 0.01 && Math.abs(halfPedal - 50 / 127) < 0.01 && Piano.report.voices === 0 && App.midiMessages - before === 7,
                    "note 64 at 100: E4 moves by " + lv.toFixed(3) + " and is lit: " + shown + "; controllers 64 and 67 at 127: the pedals show " + ped + " and " + soft + " (the model: una corda " + softModel + "); after the note off the pedal keeps it (" +
                    kept.toFixed(3) + "); controller 64 at 50: " + halfPedal.toFixed(2) + "; all released: " + Piano.report.voices + " keys; " + (App.midiMessages - before) + " messages seen" + (App.midiNames.length ? "; inputs: " + App.midiNames.join(", ") : "; no hardware input on this machine"));
            } else say("MIDI", false, "no virtual input");

            // The reverb of nidium after the model: what is left half a second after a staccato chord
            const tails = [];
            for (const mix of [0, 0.5]) {
                $("reverb").setValue(mix, true); await wait(150);
                for (const k of [39, 43, 46]) Piano.noteOn(k, 0.8);
                await wait(150);
                for (const k of [39, 43, 46]) Piano.noteOff(k);
                await wait(650);
                tails.push(dB(outRms()));
                await wait(mix ? 3000 : 300);
            }
            $("reverb").setValue(0.2, true);
            say("reverb", tails[1] > tails[0] + 15, "0.65 s after a staccato chord: " + tails[0].toFixed(1) + " dB dry, " + tails[1].toFixed(1) + " dB with the reverb at 0.5");

            // 64 keys at once, then all 88, the pedal down: what a block costs on the audio thread
            const cost = [];
            for (const [from, to] of [[3, 67], [0, 88]]) {
                await quiet(900);
                App.setPedal("sustain", 1, true);
                for (let k = from; k < to; k++) Piano.noteOn(k, 0.5 + 0.4 * ((k * 7) % 5) / 5);
                await wait(700);
                const under = dsp.underruns;
                App.cost.sum = 0; App.cost.n = 0; App.cost.max = 0; clear();
                let load = 0, peak = 0, n = 0;
                for (let i = 0; i < 30; i++) { await wait(100); load += dsp.cpuLoad; peak = Math.max(peak, dsp.cpuPeak); n++; }
                cost.push({ keys: to - from, voices: seen.voices, avg: App.cost.sum / Math.max(1, App.cost.n), max: App.cost.max, load: load / n, peak, under: dsp.underruns - under, out: seen.peak });
            }
            await quiet(900);
            for (const c of cost)
                say(c.keys + " keys", c.voices === c.keys && c.avg < block * 0.5 && c.under === 0,
                    c.voices + " keys sound for 3 s: the model takes " + c.avg.toFixed(2) + " ms a block on average, " + c.max.toFixed(2) + " at worst (a block lasts " + block.toFixed(2) + " ms); the whole graph: " +
                    (c.load * 100).toFixed(1) + " % of a block on average, " + (c.peak * 100).toFixed(1) + " % at its peak; " + c.under + " underruns; output peak " + c.out.toFixed(2));

            // The performance: started with its button, followed on the keys, stopped with Enter (or played to its end)
            const [bx, by] = center(App.ui.perform), underBefore = dsp.underruns;
            App.cost.sum = 0; App.cost.n = 0; App.cost.max = 0; clear();
            await press(bx, by);
            await wait(full ? 6000 : 7000);
            const playing = App.playing && Piano.report.playing, rows = seen.rows, litKeys = seen.lit, lcd = App.ui.lcd.value, softShown = App.ui.pedals.soft;
            if (full) {
                for (let i = 0; i < 900 && App.playing; i++) await wait(100);
                await wait(500);
                say("performance", playing && rows > 20 && litKeys >= 3 && !App.playing && !App.ui.perform.checked && dsp.underruns === underBefore,
                    "played to its end (" + PianoPerformance.duration.toFixed(0) + " s, " + PianoPerformance.notes + " notes): " + seen.voices + " keys at once at most, the model took " + (App.cost.sum / Math.max(1, App.cost.n)).toFixed(2) +
                    " ms a block on average and " + App.cost.max.toFixed(2) + " at worst, " + (dsp.underruns - underBefore) + " underruns, output peak " + seen.peak.toFixed(2) + "; the button is off: " + !App.ui.perform.checked);
            } else {
                key(13, true); key(13, false);
                await wait(1500);
                say("performance", playing && rows > 20 && litKeys >= 3 && softShown === 1 && !App.playing && !App.ui.perform.checked && Piano.report.voices === 0 && App.ui.keys.held.length === 0,
                    "7 s after a click on Perform: row " + rows + " of " + PianoPerformance.count + ", up to " + litKeys + " keys lit, the left pedal shown down: " + (softShown === 1) + ", the screen says \"" + lcd + "\"; Enter stops it: " +
                    Piano.report.voices + " keys sound, " + App.ui.keys.held.length + " lit");
            }

            // A preset from the list, then Escape
            const sr = rect(App.ui.preset);
            await press(Math.round(sr.left + sr.width - 10), Math.round(sr.top + 12));
            const presetName = App.ui.preset.value, lidThen = $("lid").value, micThen = $("distance").value;
            await press(Math.round(sr.left + 10), Math.round(sr.top + 12));
            await wait(1100);
            key(122, true); await wait(150);
            const before = Piano.report.voices;
            key(27, true); key(27, false); key(122, false);
            await wait(700);
            say("preset and all off", App.preset === 0 && presetName === App.presets[1].name && micThen === App.presets[1].distance && $("distance").value === App.presets[0].distance && before === 1 && Piano.report.voices === 0,
                "the right arrow loads \"" + presetName + "\" (distance " + micThen + ", lid " + lidThen + "), the left one \"" + App.ui.preset.value + "\" (distance " + $("distance").value + "); Escape while a key is down (" + before + " key): " + Piano.report.voices + " keys sound");

            // The window: smaller, the whole panel is shown smaller; larger, the keyboard takes the width
            const sizes = [];
            for (const [w, h] of [[1100, 700], [1800, 1000], [1440, 900]]) {
                window.setSize(w, h);
                await wait(700);
                const r = rect(App.ui.keybed), l = App.layout;
                sizes.push(w + "x" + h + ": scale " + l.scale.toFixed(2) + ", keys of " + l.keyWidth + " px");
                sizes.ok = (sizes.ok === undefined ? true : sizes.ok) && l.keyWidth * 52 + 60 <= l.width && l.width * l.scale <= window.innerWidth + 1 && l.height * l.scale <= window.innerHeight + 1 && r.width > 0;
            }
            say("resize", sizes.ok && App.layout.scale === 1, sizes.join("; "));

            const under = Piano.underruns();
            console.log("[piano] selftest: " + (failed ? failed + " FAILED" : "all " + count + " ok") + "; " + under + " underruns since the model was ready");
            window.quit();
        })().catch((e) => { console.log("[piano] selftest FAILED: " + e + "\n" + (e && e.stack)); window.quit(); });
    });
})();
