/*
 * --selftest: the tracker used as a user would (simulated mouse and keys, nothing touches the real ones), and
 * checked by numbers: the rows against the tempo, the levels the audio thread reports, what an edit leaves in the
 * song of the interface and in the one of the audio thread, every module of the folder. Prints a line per check
 * and quits.
 */
"use strict";

globalThis.TrackerSelftest = async function(app) {
    const audio = app.audio, pat = app.pattern;
    let failed = 0, count = 0;
    const check = (what, ok, text) => {
        count++;
        if (!ok) failed++;
        console.log("[tracker] selftest " + what + (ok ? " ok: " : " FAILED: ") + text);
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, ms) => { const end = performance.now() + ms; while (performance.now() < end) { if (fn()) return true; await sleep(16); } return !!fn(); };
    // a key, with its modifiers released after it as a hand would
    const key = async (code, o) => {
        window.simulateKey("down", code, o || {});
        await sleep(40);
        window.simulateKey("up", code, o || {});
        if (o && o.ctrl) window.simulateKey("up", 17, {});
        if (o && o.shift) window.simulateKey("up", 16, {});
        await sleep(40);
    };
    const click = async (x, y, button) => { window.simulateMouse("move", x, y); await sleep(30); window.simulateMouse("click", x, y, button || 0); await sleep(60); };
    const cellAt = (row, ch) => { const p = pat.pattern, o = (row * app.song.channels + ch) * 5; return Array.from(p.data.subarray(o, o + 5)); };
    const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => v === b[i]);
    const peak = () => { const r = audio.report; let m = 0; if (r) for (const v of r.scope) m = Math.max(m, Math.abs(v)); return m; };

    try {
        /* The built-in song, from its first row */
        const builtin = app.browser.entries[0];
        app.open(builtin, true);
        check("load", await until(() => audio.ready === audio.serial && audio.playing, 3000), `"${app.song.title}" ${app.song.type} ${app.song.channels} ch, read and scanned in ${app.song.scanMs.toFixed(1)} ms, ${app.song.seconds.toFixed(2)} s`);

        /* The rows against the tempo: 125 bpm, speed 6: 120 ms each */
        const times = [];
        audio.onrow = () => times.push(performance.now());
        await sleep(3200);
        audio.onrow = null;
        const gaps = times.slice(1).map((t, i) => t - times[i]);
        const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length, sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) * (b - mean), 0) / gaps.length);
        check("rows", gaps.length >= 20 && Math.abs(mean - 120) < 1.5 && sd < 8, `${gaps.length} rows every ${mean.toFixed(2)} ms (120.00 expected), sd ${sd.toFixed(2)} ms (a frame is ${(1000 / app.frameStats().fps).toFixed(1)} ms)`);

        /* The clock of the song follows the wall clock */
        const t0 = audio.time(), w0 = performance.now();
        await sleep(2000);
        const rate = (audio.time() - t0) / ((performance.now() - w0) / 1000);
        check("clock", Math.abs(rate - 1) < 0.03, `the song advanced ${rate.toFixed(4)} s per second`);

        /* What is reported: the scopes, the meter, the spectrum */
        let loud = 0;
        for (let c = 0; c < app.song.channels; c++) if (app.levels[c] > 0.01) loud++;
        const bins = app.spectrum.bins;
        let top = -200;
        for (const v of bins) if (v > top) top = v;
        check("levels", loud >= 2 && app.spectrum.meter[0] > 0.01 && (!audio.analyser || top > -60), `${loud} channels sound, master ${(20 * Math.log10(app.spectrum.meter[0])).toFixed(1)} dBFS, loudest bin ${top.toFixed(1)} dB`);

        /* Stop with its button: silence */
        const stop = app.transport.stop;
        await click(app.info.x + stop.x + 10, app.info.y + stop.y + 10);
        const stopped = await until(() => !audio.playing, 800);
        await sleep(500);
        check("stop", stopped && peak() < 1e-3, `playing ${audio.playing}, channel peak ${peak().toFixed(5)}`);

        /* A click in the pattern puts the cursor there */
        const cx = pat.x + pat.gutter + 2 * pat.chanW + 4, cy = pat.y + 30 + (pat.half + 3) * pat.rowH + 4, row0 = pat.row;
        await click(cx, cy);
        check("cursor", pat.ch === 2 && pat.row === row0 + 3 && pat.field === 0, `channel ${pat.ch + 1}, row ${pat.row} (asked channel 3, row ${row0 + 3})`);

        /* A note typed in edit mode: heard, written on both sides, undone */
        const row = pat.row, before = cellAt(row, 2);
        await key(32);
        const editing = pat.edit;
        app.selectInstrument(1);
        window.simulateKey("down", 90);
        await sleep(250);
        const heard = app.levels[2];
        window.simulateKey("up", 90);
        await sleep(120);
        const typed = cellAt(row, 2), expected = (pat.octave + 2) * 12 + 1;
        const there = await audio.peek(pat.patternIndex, (row * app.song.channels + 2) * 5);
        check("note", editing && typed[0] === expected && typed[1] === 1 && same(there.peek, typed) && heard > 0.01 && pat.row === row + 1,
            `Z wrote ${TK.noteName(typed[0], app.song.type)} instrument ${typed[1]} (audio thread: ${there.peek}), level ${heard.toFixed(3)}, cursor on row ${pat.row}`);
        await key(90, { ctrl: true });
        const undone = await audio.peek(pat.patternIndex, (row * app.song.channels + 2) * 5);
        check("undo", same(cellAt(row, 2), before) && same(undone.peek, before), `the cell is back to ${before} on both sides`);

        /* An effect typed in hex: C20 */
        pat.setRow(row);
        pat.setChannel(2, 5);
        await key(67);
        pat.setRow(row);
        pat.setChannel(2, 6);
        await key(50);
        await key(48);
        const fx = cellAt(row, 2);
        check("effect", fx[3] === 0xC && fx[4] === 0x20 && pat.row === row + 1, `the cell is ${fx} (effect C, parameter 20), cursor on row ${pat.row}`);

        /* A block: three rows of channel 1 copied two channels to the right */
        pat.setChannel(0, 0);
        pat.setRow(0);
        await key(40, { shift: true });
        await key(40, { shift: true });
        const block = pat.selection ? `${pat.selection.r0}-${pat.selection.r1}` : "none";
        await key(67, { ctrl: true });
        pat.dropSelection();
        pat.setChannel(2, 0);
        pat.setRow(8);
        await key(86, { ctrl: true });
        const copied = [0, 1, 2].every((i) => same(cellAt(i, 0), cellAt(8 + i, 2)));
        // a row of the block that isn't empty, read back from the audio thread
        let full = 0;
        for (let i = 0; i < 3; i++) if (cellAt(i, 0).some((v) => v)) { full = i; break; }
        const far = await audio.peek(pat.patternIndex, ((8 + full) * app.song.channels + 2) * 5);
        check("block", block === "0-2" && copied && same(far.peek, cellAt(full, 0)), `rows ${block} of channel 1 pasted at row 8 of channel 3; row ${8 + full} on the audio thread: ${far.peek} (copied from ${cellAt(full, 0)})`);
        for (let i = 0; i < 4; i++) await key(90, { ctrl: true });
        await key(32);

        /* One row alone: Shift+Space plays it and goes down */
        pat.setRow(0);
        await key(32, { shift: true });
        const rowPlayed = await until(() => audio.playing, 500);
        const rowEnded = await until(() => !audio.playing, 1000);
        check("row", rowPlayed && rowEnded && pat.row === 1 && !pat.edit, `played ${rowPlayed}, stopped by itself ${rowEnded}, cursor on row ${pat.row}`);

        /* The pattern in a loop, and a channel muted from its scope */
        await key(13, { ctrl: true });
        await until(() => audio.playing, 600);
        await sleep(900);
        const cell = app.scopes.cells[2];
        const before2 = app.levels[2];
        await click(app.scopes.x + cell.x + cell.w / 2, app.scopes.y + cell.y + cell.h / 2);
        await sleep(1200);
        const r = audio.report, P = r.scope.length / app.song.channels;
        let muted = 0;
        for (let i = 2 * P; i < 3 * P; i++) muted = Math.max(muted, Math.abs(r.scope[i]));
        check("mute", audio.playing && app.mode === "pattern" && before2 > 0.01 && audio.mutes[2] && !audio.mutes[0] && muted === 0 && app.levels[2] < 0.01,
            `playing ${audio.playing} in mode ${app.mode}; channel 3 was at ${before2.toFixed(3)}, muted ${audio.mutes[2]}: its scope peaks at ${muted}, its meter at ${app.levels[2].toFixed(4)}`);
        await click(app.scopes.x + cell.x + cell.w / 2, app.scopes.y + cell.y + cell.h / 2);

        /* The interpolation knob, by the wheel: sinc */
        const knob = app.master.items.find((it) => it.label === "INTERPOLATION");
        // (rolled away from the user: the value goes up)
        window.simulateMouse("wheel", app.master.x + knob.x, app.master.y + knob.y, 0, 120);
        await sleep(300);
        const o1 = await audio.peek(0, 0);
        check("interpolation", audio.options.interpolation === 3 && o1.options[0] === 3 && !audio.error, `the knob says ${audio.options.interpolation}, the audio thread ${o1.options[0]} (sinc), load ${(audio.dsp.cpuLoad * 100).toFixed(1)} % of a block`);

        /* The loop of a sample, dragged by its end */
        app.selectInstrument(7);
        await sleep(100);
        const sv = app.sampleView, smp = sv.sample, end0 = smp.loopStart + smp.loopLength;
        const hx = sv.x + sv.toX(end0), hy = sv.y + sv.box.y + sv.box.h / 2, tx = sv.x + sv.toX(1024);
        window.simulateMouse("move", hx - 2, hy); await sleep(30);
        window.simulateMouse("down", hx - 2, hy); await sleep(30);
        window.simulateMouse("move", (hx + tx) / 2, hy); await sleep(30);
        window.simulateMouse("move", tx, hy); await sleep(30);
        window.simulateMouse("up", tx, hy); await sleep(150);
        const l1 = await audio.peek(0, 0, smp.id);
        check("loop", Math.abs(smp.loopLength - 1024) <= 4 && l1.loop[2] === smp.loopLength && l1.loop[4] > 0 && !audio.error, `the loop went from ${end0} to ${smp.loopLength} frames, the audio thread has ${l1.loop[2]} (unrolled in ${l1.loop[4]})`);
        app.stop();

        /* The song: a new pattern after the first position, then removed */
        const n0 = app.song.orders.length, len0 = app.song.seconds;
        pat.setPos(0);
        const ob = app.orders, bw = (ob.w - 12) / ob.buttons.length, oy = ob.y + ob.h - ob.footer + 8;
        await click(ob.x + 6 + 4 * bw + bw / 2, oy);
        const o2 = await audio.peek(0, 0);
        const grown = app.song.orders.length === n0 + 1 && o2.orders === n0 + 1 && app.song.seconds > len0 + 7;
        const lenNew = app.song.seconds;
        await click(ob.x + 6 + 1 * bw + bw / 2, oy);
        const o3 = await audio.peek(0, 0);
        check("orders", grown && app.song.orders.length === n0 && o3.orders === n0 && Math.abs(app.song.seconds - len0) < 0.01, `${n0} positions, ${n0 + 1} with a new pattern (${lenNew.toFixed(2)} s), ${o3.orders} again (${app.song.seconds.toFixed(2)} s)`);

        /* A smaller window: everything is laid out again inside it */
        const size0 = [window.innerWidth, window.innerHeight];
        window.setSize(1180, 700);
        const resized = await until(() => window.innerWidth === 1180 && app.demo.w === 1180, 1500);
        await sleep(300);
        const views = [app.orders, app.browser, app.scopes, app.pattern, app.spectrum, app.instruments, app.master, app.sampleView, app.envelope];
        const fits = views.every((v) => v.x >= 0 && v.y >= 0 && v.w > 60 && v.h > 40 && v.x + v.w <= 1180 && v.y + v.h <= 700);
        const out = views.filter((v) => !(v.x >= 0 && v.y >= 0 && v.w > 60 && v.h > 40 && v.x + v.w <= 1180 && v.y + v.h <= 700)).map((v) => `${v.constructor.name} ${v.x},${v.y} ${v.w}x${v.h}`);
        check("resize", resized && fits && pat.shown === 4, `${window.innerWidth}x${window.innerHeight} (laid out for ${app.demo.w}): ${views.length - out.length} of ${views.length} views inside${out.length ? " (not " + out.join("; ") + ")" : ""}, the pattern shows ${pat.shown} channels at ${pat.size} px`);
        window.setSize(size0[0], size0[1]);
        await until(() => window.innerWidth === size0[0] && app.demo.w === size0[0], 1500);

        const stats0 = app.frameStats();
        check("frames", stats0.fps > 50, `${stats0.fps.toFixed(1)} fps, median ${stats0.median.toFixed(2)} ms, 99 % under ${stats0.p99.toFixed(2)} ms, worst ${stats0.worst.toFixed(1)} ms`);

        /* An XM: a point of a volume envelope dragged down, on both threads */
        const files = app.browser.entries.filter((e) => !e.builtin);
        const xm = files.find((e) => /\.xm$/i.test(e.name));
        if (xm && app.open(xm, false)) {
            await until(() => audio.ready === audio.serial, 3000);
            const list = app.song.instruments;
            let id = 0;
            for (let i = 1; i < list.length && !id; i++) if (list[i] && list[i].volume.on && list[i].volume.points.length >= 3 && list[i].volume.points[1].y >= 16) id = i;
            if (id) {
                app.selectInstrument(id);
                await sleep(200);
                const ev = app.envelope, b = ev.box, pt = list[id].volume.points[1], y0 = pt.y, x0 = pt.x;
                const ex = ev.x + b.x + pt.x / ev.span * b.w, ey = ev.y + b.y + b.h - pt.y / 64 * b.h, down = b.h * 8 / 64;
                window.simulateMouse("move", ex, ey); await sleep(30);
                window.simulateMouse("down", ex, ey); await sleep(30);
                window.simulateMouse("move", ex, ey + down / 2); await sleep(30);
                window.simulateMouse("move", ex, ey + down); await sleep(30);
                window.simulateMouse("up", ex, ey + down); await sleep(150);
                const e1 = await audio.peek(0, 0, 0, id), now = list[id].volume.points[1];
                check("envelope", Math.abs(now.y - (y0 - 8)) <= 1 && Math.abs(now.x - x0) <= 1 && e1.envelope && e1.envelope[1][1] === now.y && !audio.error,
                    `${xm.name}, instrument ${TK.hex2(id)}: the second point of its volume envelope went from ${y0} to ${now.y}, the audio thread has ${e1.envelope && e1.envelope[1][1]}`);
            } else console.log("[tracker] selftest envelope skipped: no instrument of " + xm.name + " has a volume envelope");
        }

        /* Every module of the folder: read, played, heard */
        let bad = 0, silent = [], worstLoad = 0, worstCpu = 0, seconds = 0;
        for (const e of files) {
            const t = performance.now();
            const ok = app.open(e, true);
            const loadMs = performance.now() - t;
            worstLoad = Math.max(worstLoad, loadMs);
            if (!ok) { bad++; console.log("[tracker] selftest   " + e.name + ": not read"); continue; }
            const ready = await until(() => audio.ready === audio.serial && audio.playing, 3000);
            // some songs start with silence: up to four seconds for a first sound
            const sound = await until(() => app.spectrum.meter[0] > 0.003 || app.spectrum.meter[1] > 0.003, 4000);
            await sleep(250);
            if (!ready || audio.error) { bad++; console.log("[tracker] selftest   " + e.name + ": " + (audio.error || "the audio thread didn't load it")); continue; }
            if (!sound) silent.push(e.name);
            worstCpu = Math.max(worstCpu, audio.dsp.cpuLoad);
            seconds += app.song.seconds;
        }
        app.stop();
        if (files.length) check("modules", !bad && !silent.length, `${files.length} modules, ${(seconds / 60).toFixed(1)} minutes of music: ${bad} failed, ${silent.length} silent${silent.length ? " (" + silent.join(", ") + ")" : ""}; slowest to read ${worstLoad.toFixed(0)} ms, heaviest ${(worstCpu * 100).toFixed(1)} % of a block`);
        else console.log("[tracker] selftest modules skipped: none in " + "nidium-assets/mods (node tools/fetch-assets.js mods)");

        const dsp = audio.dsp, s = app.frameStats();
        console.log(`[tracker] selftest audio: ${dsp.sampleRate} Hz, blocks of ${dsp.bufferSize}, latency ${(dsp.latency * 1000).toFixed(1)} ms, load peak ${(dsp.cpuPeak * 100).toFixed(1)} % of a block, ${dsp.underruns} underruns; ${s.fps.toFixed(1)} fps`);
    } catch (e) {
        failed++;
        console.log("[tracker] selftest threw: " + e + "\n" + e.stack);
    }
    console.log(failed ? `[tracker] selftest ${failed} of ${count} FAILED` : `[tracker] selftest all ${count} passed`);
    window.quit();
};
