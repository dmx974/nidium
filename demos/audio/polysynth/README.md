# Polysynth: an eight voice analog polysynth with a ladder that sings

A black panel with wood cheeks, red LED buttons and a keyboard, in front of a synthesizer written for this repository: no samples, no images, every pixel drawn with the 2D context (`../lib/plugin-ui.js`).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## The sound

- Eight voices, each with two oscillators (saw, pulse with PWM, triangle), hard sync, a sub oscillator and noise.
- The oscillators and the filter run at twice the sample rate with a 63 tap half band filter, and the edges are corrected by a 4 point polyBLEP (a cubic B-spline residual), also at a hard sync reset. The measured alias floor is -86 dB for a saw at 2.6 kHz and -84 dB at 5 kHz.
- A 4 pole zero delay feedback ladder with a saturation in the loop and between the poles. It self oscillates, within 0.1 % of its cutoff over 7 octaves.
- Two ADSR (filter and amplifier), one LFO (sine, triangle, saw, square, sample and hold; to pitch, filter, PWM and amplitude), poly-mod (the filter envelope and oscillator B to the frequency, the PWM and the filter), unison up to 4 with detune and spread, glide, velocity.
- Slop: each voice drifts slowly in pitch and cutoff and has its own tolerances, like an analog one.
- An arpeggiator (up, down, up and down, random, as played, 1 to 4 octaves, swing, latch) and a 16 step sequencer (note, gate, accent, tie) on the audio thread: the tempo is sample accurate.
- A stereo chorus with a switch on the panel: "classic" (the synth's own, in JS on the audio thread) or "Ensemble" (the native `ensemble` node after the synth). 16 presets.

## Playing it

The keyboard answers the mouse (the velocity grows toward the front of a key) and the computer keys `A W S E D F T G Y H U J K O L P`. The knobs: drag, `Shift` for fine, double click for the default, wheel. `Prev` / `Next` change the preset. `Arp` and `Run` start the arpeggiator and the sequencer from the keys held, and `Latch` holds them.

MIDI: every input of the system is opened (and a virtual one for tests, `Poly.virtual.inject([0x90, 60, 100])`). Notes with their velocity, the pitch bend (range set by `Bend range`, 2 semitones by default), the mod wheel (CC 1: vibrato and filter wobble from the LFO) and all notes off (CC 123) reach the synth at their sample; the keys, the `Bend` and `Mod` faders and the MIDI LED show what arrives.

The panel shows the voices in use, the level, and the load of the audio thread per block (the CPU LED and its readout).

## Files

- `synth-core.js`: `PolySynth(sampleRate)`, the whole DSP in one function with no dependency. Its text is sent to a custom source node, and the same code renders with node or `nidium-server`.
- `app.js`: the panel, the audio thread around the core, and the `--selftest` of the application.
- `index.nml`: the layout (resizable).
- `selftest.js`: the numbers behind the DSP, no window: `node selftest.js`.

## Tests

`node selftest.js` checks the 16 presets (no NaN, a sane level), the alias floor of a saw and of a pulse up to 5 kHz and with a sweeping PWM, hard sync with a saw and a pulse slave up to one octave, the self oscillation on 7 octaves, the clock of the arpeggiator and of the sequencer, and the time per block with 8 voices.

`selftest.js` also checks MIDI: the velocity, a bend of +2.001 semitones for the top of the wheel, the mod wheel widening the vibrato, and all notes off.

`nidium index.nml --selftest` drives the panel with the simulated mouse and reads what the audio thread reports: the controls, the chorus switch, MIDI through the virtual input, the preset buttons, a knob, 8 voices (level, CPU per block, underruns) and the sequencer.
