# Spectral: an additive instrument of 16 384 partials, with a spectrogram landscape you can grab

A synthesizer that has no oscillator, no filter and no sample: only partials, up to 2048 per voice and 8 voices, each with its own frequency, level, decay and place between the loudspeakers. A sung vowel, a bell, a spectrum drawn with the mouse or a sound that was analysed are four ways to say what the partials are, and the morph knob goes from one to another, partial by partial.

The engine runs on the audio thread, in JS. The view is WebGL 2: the last four seconds of what was played, as a landscape that scrolls away, and in front of it the partials of the last key as beams of light that the mouse picks and drags. The panel is drawn with the 2D context by `../lib/plugin-ui.js`: no image anywhere.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

It starts with a performance of 46 seconds (the Perform button plays it again, any key or knob stops it): a chord is sung, becomes a bell and is struck, becomes a choir again whose singers change size, then one singer whose phrase is slowed down, frozen and blurred, and a last bell.

## Playing it

- The keyboard: the mouse, or the keys of the computer (A W S E D F T G Y H U J K O L P, Z and X change the octave). **Hold** keeps the keys down.
- **A**, **B** and **Morph**: the two sources and where the sound is between them. Voice (harmonics under the formants of a vowel), Bell (the modes of a church bell, each one a pair that beats, each with its decay), Drawn, Sound.
- **Draw**: draw a level for each frequency on the plane in front of the landscape. The harmonics of every key follow it at once.
- In the view: the head of a partial lights up under the mouse. Pull it up or down for its level, sideways for its pitch; a double click undoes it. The copies of a unison move together. **Clear** undoes everything. Dragging anything else turns the scene, the wheel zooms.
- **Resynthesis**: the sound that source "Sound" reads (a sung phrase, a bell, two bars of drums, all computed), where it is read, how fast (from -2 to 2, 0 stops), Freeze, Blur (each partial takes the mean power of its neighbours: the harmonics melt) and Smear (the levels follow slowly: attacks disappear). Formant, in the Voice group, also moves the formants of a sound without moving its pitch, and the keys move its pitch without moving its formants.
- **Partials**: how many per voice (16 to 2048), how many copies of each (unison), their detune and width, Stretch (the harmonics further apart or closer, as on a stiff string), Tilt, and Ring (how long the modes of a bell last).
- `--file=name.wav` adds a WAV file of this directory as a fourth sound (8 to 32 bits, its first 20 seconds).

## How the sound is made

**Inverse FFT, not oscillators.** In a frame of 512 samples a partial is a sine under a Blackman-Harris window, and the spectrum of that is 9 numbers around its frequency. So each partial adds 9 complex numbers to one spectrum that all the voices share, and one inverse transform makes the frame; left and right are its real and imaginary parts. Frames overlap by three quarters (a new one every 128 samples, 2.7 ms), which is what cross-fades a partial that changes. Measured before choosing, 2048 partials for 256 samples: 795 us with a bank of recursive sines, 90 us this way.

**It is exact enough to subtract.** The selftest renders 180 harmonics and subtracts 180 sines of the same levels: what is left is 62 dB under the sound (one partial alone: 93 dB, level 0.49999 for 0.5 asked).

**Resynthesis.** A sound is analysed once, on the main thread: a transform of 2048 samples every 256, and for each bin its level, its phase and its true frequency (from how far the phase went since the frame before). The engine then has a partial per bin, 1023 of them, and reads the frames at any speed. At the speed of the sound it gives back the wave itself, not only its spectrum: the phrase comes back 37 dB under the original, the bell 23 dB. Drums don't: noise and attacks keep their spectrum (1.1 dB away on average) but not their wave, and an attack is spread over the 43 ms of a frame. Frozen, the level moves by 0.01 dB in two seconds.

**The morph** is per partial: the frequency on a log scale, the level between a plain mix and dB. Half way between a voice and a bell the third partial is at 1.884 times the note (the third harmonic is at 3, the third mode at 1.183). The partials of a bell die and those of a voice don't: between the two they die partly, and a "strike" command makes them ring again.

After the voices: a room (eight delay lines feeding each other, 60 dB lost in the time the Size knob says) and a limiter at -3 dBFS. A parameter that moves is ramped by the audio thread, and a command can carry the time it's due: the performance is sent 120 ms ahead and executed on the clock of the audio thread, to the frame.

## What the GPU does, and what it doesn't

The view is all GPU. The landscape is one texture of 1024 by 512 levels used as a ring: a report of the audio thread uploads one row of it, 94 times a second, and nothing else. One strip of 2048 vertices is drawn 383 times, instanced, and the vertex shader reads the heights (784 000 triangles). The partials are 2048 instanced quads. 165 fps on the 165 Hz display, also with 16 384 partials playing.

**The sound itself stays on the audio thread.** A GPU would have to answer every 5 ms through a queue shared with the display: it can't promise that.

**The analysis is a sound place for it, half of it.** `gpu.js` computes the transforms of a whole sound at once: the sound is a texture, 13 passes, one read back. Measured by the selftest on an RTX 4090 (it varies by a few ms from run to run):

| | JS | GPU |
|---|---|---|
| the 836 transforms of 4.5 s | 73 ms | 11 to 15 ms (5 to 10 of them waiting for the pixels, 4 splitting them) |
| the 5618 transforms of 30 s | 489 ms | 112 to 169 ms |
| the first call ever | | up to 52 ms more, to compile three shaders (the driver then keeps them) |
| the rest of the analysis (peaks, envelope, logarithms), for 4.5 s | 38 ms | stays in JS |

The two results differ by 4.5e-8 of the full scale, 0.004 degrees and 0.003 Hz. So the transforms are 3 to 6 times faster, and a sound is ready about twice sooner (phrase: 62 ms instead of 126), because half of the work isn't arithmetic and reading 14 MB back costs as much as computing them. The demo uses it (`--js-analysis` doesn't). It is a gain, not a reason to have a GPU.

## Numbers

Measured by `--selftest` on an RTX 4090, Windows 10, 256 frames at 48 kHz (a block is 5333 us).

| | |
|---|---|
| one sung voice of 512 partials | 81 us per block (1.5 %) |
| eight of them | 382 us (7.2 %) |
| one voice whose 2048 partials are all loud enough to be computed | 320 us (6.0 %) |
| eight of them: 16 384 partials | 2340 us (44 %) on the main thread; 2202 us (41 %) on the audio thread, 0 underruns, the view at 165 fps |
| the performance, 48 s | rendered in 3.4 s without a device; peak -4.9 dBFS, the limiter never acts |
| latency | 37 ms: 32 for the output of nidium and Windows (WASAPI, shared mode), 5.3 for the engine (half a frame) |
| at rest | 5 s after the last sound the audio thread stops reporting, and no frame is run |

A partial under 1e-6 or above 22.5 kHz isn't computed: a sung voice of 512 has about 310 that are.

## Limits

- The audio thread has no `performance.now()`: its clock counts milliseconds, so its load is a mean over a second. The exact costs above come from the same engine run on the main thread.
- The morph pairs the partials by their number, not by what they sound like: between a voice and an analysed sound it is a cross of two spectra more than a transformation.
- The analysis blocks the main thread while it runs (40 to 60 ms for the sounds of the demo), and an analysed sound is 26 bytes per partial and per frame for the audio thread: 20 MB for 4 seconds, which is why a file is cut at 20 seconds.
- The limiter has no look-ahead: the first peak of an attack that is too loud is held at the limit, not anticipated.
- No MIDI input yet, and the room is part of the engine: both wait for the native nodes of nidium.

## Files

- `core.js`: the engine, one function sent as text to a custom source node. Voices, sources, morph, room, limiter, commands.
- `analysis.js`: the analysis of a sound, the three sounds of the demo, the WAV reader. `gpu.js`: its transforms on the GPU.
- `engine.js`: `Spectral`, what the application calls (`noteOn()`, `param()`, `cmd()`), and the events it listens to.
- `view.js`: the landscape and the partials. `app.js`: the panel, the mouse, the frames. `perform.js`: the performance.
- `selftest.js`: `--selftest`. 30 checks, 52 s; the sound is checked by numbers (`NIDIUM_BACKGROUND=1` is silent).

Other options: `--no-perform`, `--preset=<0..7>`, `--notes=45,52,57` (keys held from the start), `--draw`, `--edit=5:8:150` (partial 5 at +8 dB and +150 cents), `--file=<wav>`, `--js-analysis`, `--view=yaw,pitch,distance`, `--stats`, `--offline` (the engine on the main thread, as without an audio device).
