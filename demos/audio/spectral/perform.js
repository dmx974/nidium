/*
 * Spectral: the performance. Forty-six seconds in which one chord is sung, becomes a bell, is struck, becomes a
 * choir again, then the phrase of a singer that is slowed down, frozen and blurred, and a last bell.
 *
 * It is a list of commands of the engine with their times (events()): played live, each one is sent a little
 * ahead with the time it's due (`at`), so the audio thread executes it on its own clock, to the frame, whatever
 * the main thread does meanwhile. The selftest gives the same list to an engine that renders without a device.
 */
"use strict";

const SpectralPerformance = {
    playing: false, timer: null, length: 46,

    // [seconds, command]. { sound: name } stands for the analysed sound of that name
    events() {
        const ev = [], P = (t, name, value, time) => ev.push([t, { op: "param", name, value, time: time || 0 }]);
        const on = (t, note, vel) => ev.push([t, { op: "on", note, vel }]), off = (t, note) => ev.push([t, { op: "off", note }]);
        const Am = [45, 52, 57, 60, 64], F = [41, 48, 53, 57, 60];
        // A chord, sung: A, then O
        for (const [n, v] of [["srcA", 0], ["srcB", 1], ["morph", 0], ["vowel", 0], ["formant", 0], ["partials", 512], ["unison", 2], ["detune", 7], ["spread", 0.8], ["inharm", 0], ["tilt", 0], ["decay", 1.4],
            ["blur", 0], ["smear", 0], ["speed", 1], ["freeze", 0], ["position", 0], ["attack", 0.5], ["release", 1.6], ["vibrato", 14], ["space", 0.4], ["size", 4]]) P(0, n, v);
        Am.forEach((n, i) => on(0.05 + i * 0.12, n, 0.5));
        P(1.5, "vowel", 3, 3);
        // The voices become a bell: the harmonics move to its modes, the vibrato stops, the sound starts to die
        P(5, "morph", 1, 4);
        // ... which is struck, and played
        ev.push([9.2, { op: "strike" }]);
        [[10.2, 69], [10.7, 72], [11.2, 76], [11.7, 81], [12.5, 76], [13.0, 72]].forEach(([t, n]) => { on(t, n, 0.7); off(t + 0.35, n); });
        Am.forEach((n) => off(13.6, n));
        F.forEach((n, i) => on(13.7 + i * 0.03, n, 0.6));
        // The bell becomes a choir again, on E, and the choir changes size
        P(15.2, "morph", 0, 4);
        P(15.2, "vowel", 1, 4);
        P(19.5, "formant", -5, 2.2);
        P(21.7, "formant", 5, 2.6);
        P(24.3, "formant", 0, 1.2);
        // The choir becomes someone who sings: a phrase that was analysed, read at half its speed
        ev.push([24.0, { sound: "phrase" }]);
        P(24.2, "srcB", 3); P(24.2, "speed", 0.5); P(24.2, "position", 0);
        F.forEach((n) => off(25.4, n));
        on(25.5, 60, 0.8); on(25.5, 48, 0.55);
        P(25.5, "morph", 1, 3.5);
        // Frozen where it is, then blurred until the harmonics are gone
        P(31.5, "freeze", 1);
        P(31.6, "smear", 0.8, 0.5);
        P(32, "blur", 14, 2.5);
        P(35.5, "blur", 0, 1.5);
        P(36.5, "freeze", 0); P(36.5, "smear", 0, 0.5); P(36.5, "speed", 1, 1);
        // And back to the bell, struck one last time
        P(38, "morph", 0, 2);
        P(40.05, "srcB", 1);
        P(40.1, "morph", 1, 2.2);
        ev.push([42.4, { op: "strike" }]);
        on(42.4, 72, 0.6); off(42.8, 72);
        off(43, 60); off(43, 48);
        return ev.sort((a, b) => a[0] - b[0]);
    },

    start() {
        const S = this;
        if (S.playing) return;
        S.playing = true;
        const ev = S.events(), t0 = Spectral.time() + 0.15;
        let i = 0;
        Spectral.allOff();
        SpectralApp.emit("perform", { on: true });
        S.timer = setInterval(() => {
            const now = Spectral.time() - t0;
            // What is due in the next 120 ms leaves now, with its time
            for (; i < ev.length && ev[i][0] < now + 0.12; i++) {
                const c = ev[i][1], at = t0 + ev[i][0];
                if (c.sound) SpectralApp.sound(SpectralAnalysis.names.indexOf(c.sound));
                else if (c.op == "param") Spectral.param(c.name, c.value, c.time, at);
                else if (c.op == "on") Spectral.noteOn(c.note, c.vel, at);
                else if (c.op == "off") Spectral.noteOff(c.note, at);
                else Spectral.cmd(Object.assign({ at }, c));
            }
            if (now > S.length) S.stop(true);
        }, 25);
    },
    // ended: it reached its end (the last notes are left to ring)
    stop(ended) {
        const S = this;
        if (!S.playing) return;
        S.playing = false;
        clearInterval(S.timer);
        if (!ended) Spectral.allOff();
        SpectralApp.emit("perform", { on: false, ended: !!ended });
    }
};

SpectralApp.on("boot", () => {
    const button = SpectralApp.ui.perform, P = SpectralPerformance;
    button.on("toggle", (e) => { if (e.on) P.start(); else P.stop(); });
    SpectralApp.on("perform", (e) => { if (button.checked != e.on) button.checked = e.on; });
    // Whoever touches the instrument plays it: the performance leaves the keys and the knobs alone
    SpectralApp.on("touch", (e) => { if (P.playing && e.id != "view") P.stop(); });
    if (process.argv.indexOf("--no-perform") == -1 && process.argv.indexOf("--selftest") == -1) setTimeout(() => P.start(), 600);
});
