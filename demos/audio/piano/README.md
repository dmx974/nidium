# Piano: a concert grand computed string by string, no samples

A black lacquered panel over the open instrument: the iron plate, the soundboard, 224 strings that light up when they move, the dampers that lift with the pedal, 88 keys and three brass pedals. Behind it there is no recording of a piano: every sample is computed from strings, a felt hammer, a bridge and a soundboard, in JavaScript on the audio thread. No images either, every pixel is drawn with the 2D context (`../lib/plugin-ui.js` for the knobs, the displays and the keyboard).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --perform` — plays its piece at once
- `nidium index.nml --preset=2 --size=1100x700`
- `nidium index.nml --selftest --full`
- `node tools/analyze.js` — the model alone, measured offline

## The model

- **Strings.** Each string is a wave going round a loop (a digital waveguide): a delay, a loss filter, and a chain of allpass filters that makes the high partials arrive early, as the stiffness of steel does. The chain is designed for each key from its inharmonicity (1 to 12 second order sections, 1305 in all, built in 0.12 s at start), then the length of the loop is searched until the first partial is where the tuning puts it.
- **Unisons.** A0 to G#1 have one string (and its sideways motion), up to A#2 two, above three: 224 loops when everything sounds. The strings of a key are a few tenths of a cent apart and end on the same bridge. Moving together they give their energy to the soundboard fast; once they have drifted apart the bridge hardly moves and the rest lasts. The two slopes of a piano note and its slow beating come out of that junction, there is no envelope anywhere.
- **Hammer.** A mass and a felt that hardens as it is squeezed, `F = K x^p (1 + mu dx/dt)` (Hunt and Crossley), thrown at the strings at the speed of the key and solved at each sample against the waves that come back from the agraffe. It meets the impedance of all the strings it strikes. A harder blow is a shorter contact and a brighter note; a second blow meets a string that already moves.
- **Dampers and pedals.** A damper is a loss in the loop that follows the pedal: between a quarter and three quarters of its travel it only brushes the string (half pedal). The top 20 keys have none. The sostenuto keeps up the dampers of the keys held when it goes down. Una corda moves the hammers aside: one string of three is not struck, and still rings with the others.
- **Sympathetic strings.** With the pedal down the 88 strings nobody plays are free, the bridge shakes them and the lift of the dampers makes them whisper. A key held down rings when another is struck. Keys are computed one after the other, so what a bridge gives the others reaches them a block later: the coupling is built from ports, delays and one junction that can only give back the energy they get, so it stays stable with every key down and every knob at its maximum.
- **Soundboard and body.** The bridge drives a plate of 96 modes at three places (bass bridge, long bridge, treble), read at two microphones; a direct path with the radiation of a board (6 dB per octave up to 1.5 kHz); and a sparse 45 ms echo (velvet noise) for the dense modes nobody can tell apart. This is the "modal plus a short convolution" way, not commuted synthesis: the hammer stays a real nonlinear contact.
- **Duplex scale.** Above D#4 the lengths of string behind the bridge ring 2 to 3 octaves over their note, slightly off: 30 resonators.
- **Noises.** The knock of the key on its bed, the hammer, the dampers falling back on the strings, the pedal.
- **Stereo.** Each key has its place on the bridge and between the microphones. `Distance` moves them from the hammers to the tail and out, `Width` spreads them, `Audience` turns the instrument round, `Lid` closes it.
- **Tuning.** A4 from 415 to 466 Hz, the stretch a tuner gives a grand (from none to 1.5 times: -13 cents at A0, +22 at C8 at 1), and 7 temperaments (equal, Werckmeister III, Kirnberger III, Vallotti, quarter comma meantone, Pythagorean, just). A change designs the 88 keys again in half a millisecond.
- A lookahead limiter of 1 ms ends the chain, then the native `fdn-reverb` node is the room.

## Playing it

- **Mouse**: the keys (the nearer the front edge, the harder), the pedals (click to latch, drag the right one for a half pedal), the knobs (drag, `Shift` for fine, double click for the default, wheel).
- **Computer keys**: `Z S X D C V G B H N J M , L . ; /` and `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` are two rows of piano keys an octave apart. `[` and `]` change the octave, `-` and `=` how hard they strike. `Space` is the sustain pedal, `Shift` una corda, `Ctrl` sostenuto, `Enter` starts or stops the performance, `Esc` lifts everything.
- **MIDI**: every input of the system is opened and wired to the audio thread (notes 21 to 108 with their velocity, controller 64 as a continuous pedal, 66, 67, 120 and 123). A virtual input exists for tests: `PianoApp.virtual.inject([0x90, 60, 100])`.
- **Velocity curve**: click the small graph in `Hammers` (linear, light touch, firm touch, fixed); it shows the last note played.
- **Presets**: Concert hall, Close and dry, Felt, Bright studio, Half lid late, Saloon, Meantone chapel, From the audience.
- **Perform**: "Study for 88 strings", 73 seconds written for this demo in `performance.js`: una corda pianissimo, a crescendo in octaves with half changes of the pedal, fortissimo chords and a run over six octaves, staccato over a sostenuto bass, and a last chord left to ring for 14 seconds before the dampers come down slowly. It is played by the audio thread, sample accurate; the panel only follows.

The header shows the keys that sound, the load of the audio thread (the whole graph, as a part of a block) and the latency.

## Measured

On the audio thread of nidium (Windows 10, 48 kHz, blocks of 256 samples = 5.33 ms, while three or four other nidium ran on the machine), by `--selftest --full`:

| | model, average | model, worst block | whole graph | underruns |
|---|---|---|---|---|
| 64 keys sounding (176 loops) | 1.0 ms | 1.6 to 1.8 ms | 19 % of a block, 38 % at its peak | 0 |
| 88 keys sounding (224 loops) | 1.2 to 1.7 ms | 1.9 to 4.8 ms | 23 to 34 %, 45 to 93 % at its peak | 0 |
| the performance (49 keys at most) | 0.5 ms | 1.6 to 2.0 ms | | 0 |

The ranges are three runs. The first use of each code path used to cost several blocks (the JIT): the model plays every kind of key and pedal into nothing when it starts (`warm()`, 0.2 s, then `reset()`), and a test checks that it then gives the very samples of an instrument never played.

Latency: 31.3 ms from a key to the loudspeaker (30.3 ms of output buffers as the context reports them, 1 ms of limiter); a MIDI note adds one block and 10 ms, the delay that makes its timing exact.

By `tools/analyze.js`, from the rendered sound (48 kHz):

- Tuning: the first partial within 0.2 cent of its target on the ten keys measured, the first ten partials within 2 cents (A0 0.9, C4 0.3, C5 1.8, C7 0.9).
- Hammer, C4 from pianissimo to fortissimo: contact 2.50 to 1.58 ms, force 2.3 to 34 N, level -46 to -21 dB, spectral centroid 471 to 732 Hz (C2: 278 to 649 Hz).
- Two slopes: C3 -10.3 then -4.2 dB/s, C4 -11.8 then -4.3, C5 -15.1 then -8.1; with the strings tuned exactly alike a single slope (ratios 1.02, 0.99, 0.99).
- Pedal: 0.7 s after a staccato note, -80.6 dB with the pedal up, -30.4 dB down, -80.0 / -70.2 / -36.1 dB at 0.4 / 0.5 / 0.6 of its travel. 87 other strings ring, 22 dB under the note.
- A held C3 rings at 261.4 Hz after a staccato C4, 29 dB over what is left without it.
- Una corda: 4 dB softer and a centroid 100 Hz lower. Sostenuto: the held key keeps ringing, the next one stops.
- Duplex: 62 dB more ring in the 0.2 s that follow a staccato G5 and C6, less than 1 dB on the notes.
- Meantone: C to E at 386.31 cents (pure), the wolf fifth at 737.6.
- Balance: one note at a time, the 88 keys within 9 dB and never more than 7 dB between neighbours (`tools/voice.js` computes the gain of each key, as a voicer would).
- Extremes: every control at an end of its travel and 43 keys fortissimo with the pedal down decay as they do without any coupling.
- The same commands give the same samples.

The selftest of the demo (17 checks, `[piano] selftest ...` lines, exit when done) drives the window as a user would: keys, pedals and knobs with the mouse, the computer keys, a virtual MIDI input, presets, a resize, and reads the pitch (440.0, 466.0, 415.0 Hz for the three positions of A4), the levels and the cost back from the audio output.

## Files

- `core.js`: `PianoCore(sampleRate)`, the whole model in one function with no dependency. Its text is sent to a `custom-source` node; the same file runs in node for the tests. `process()` allocates nothing, events are sample accurate.
- `engine.js`: the graph (`custom-source` to `fdn-reverb` to `analyser` to the output), the boot of the model on the audio thread, MIDI, the reports.
- `ui.js`: the elements of the panel (`<pn-case>`, `<pn-harp>`, `<pn-strings>`, `<pn-pedals>`, `<pn-select>`, `<pn-curve>`...), on top of the plugin kit.
- `app.js`: the controls, the presets, the keys, the layout that follows the window.
- `performance.js`: the piece, as rows of time and command.
- `tools/analyze.js`: 13 tests of the model offline (`--wav <dir>` writes what it renders); `tools/voice.js --write`: the voicing table.

## Limits

- Voiced at 48 kHz, the rate the demo asks for. At 44.1 kHz it plays in tune but the balance between keys is less even (the table is not computed for it).
- The strings only move in one plane (plus a sideways motion for the single ones): no longitudinal waves, so no phantom partials in the bass.
- The lid is a filter and a level, not a reflector, and the room is the reverb node: the microphones are two points on the board, not in the air.
- Between keys the bridge is one junction reached after a delay of 256 samples, and what a key gets is divided by the number of keys that sound: big chords exchange less than on the instrument. The strings freed by the pedal are 88 single loops that listen without answering.
- No hardware MIDI input was available on the machine it was written on: that path was tested with the virtual input only.
