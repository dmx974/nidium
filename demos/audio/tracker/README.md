# Tracker: a sound tracker that plays and edits MOD, XM and S3M, with a replayer written for the audio thread

Open a module of the nineties and it plays as its tracker played it, while its patterns scroll pixel by pixel under a starfield, copper bars and a sine scroller. Then press Space and write in it.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. Optional assets require Node.js 20 or later. Run `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Files stay in `assets/`.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

Without the downloaded modules it starts on "copper dreams", a four channel tune that `chip.js` writes when the demo starts: seven waveforms computed in JS and nine positions, as a plain ProTracker file.

## The replayer

`engine/core.js` and one file per format, each a single function with no dependency. Their text is sent to a `custom-source` node: the module is mixed on the audio thread, and the same code reads the file on the main thread and renders offline with node.

- **MOD** as ProTracker 2.3 does it: its 16 finetune tables, the order of its replay routine (the pattern delay, the loop per channel, the position jump and pattern break in the same row), the sample that is swapped without a note and heard when the playing one ends, the sample offset applied twice with a note, the tremolo that takes its ramp from the vibrato, `EFx` (invert loop), `E0x` (the LED filter), a speed of 0 that stops the song. 4 to 32 channels (`M.K.`, `xCHN`, `xxCH`, `FLT4`, `CD81`...), PAL or NTSC clock, tempo by CIA or by VBlank.
- **XM** as FastTracker 2 does it: linear or Amiga periods, instruments with the sample of each key, volume and panning envelopes with sustain and loop, fadeout, auto-vibrato with its sweep, the volume column and its effects, every effect with its memory, and the habits of FT2 (the arpeggio that counts its ticks backward, the row a loop goes back to kept for the next pattern, `K00`, `Rxy` without volume column).
- **S3M** as Scream Tracker 3 does it: one effect memory shared by the effects of a channel, fine and extra fine slides, the Amiga limits, one pattern loop for all the channels, the order markers that cut a module in parts (the Second Reality files).
- A block is mixed in pieces cut at the sample where each tick falls: what a tick changes is heard at its sample, whatever the size of the block. The tempo keeps its fraction of a sample, so it never drifts.
- Interpolation: none, linear, cubic (Catmull-Rom) or sinc (16 taps, 1024 phases, a Kaiser window, and narrower kernels when a sample is played above its rate). The loops are unrolled in the array a voice reads, so no interpolator tests the end of a loop.
- A note that is cut or replaced fades in 2 ms instead of clicking (`DECLICK`), the stereo separation is a knob, and the Amiga 500 low-pass and the LED filter can be put back.

## Checked by numbers

`node tools/check.js` (1252 checks):

- **Pitch**: 27 notes in modules the test writes with a sine sample, measured from the phase of the rendered sound: the worst is 0.0001 cent from the formula of its format (the Paula clock and the ProTracker tables, FT2's linear and Amiga periods with finetune and relative note, a portamento, the C2SPD of Scream Tracker).
- **Row timing**: 18 rows with speed, tempo, pattern delay, loop, break and jump on the exact frame written by hand, in the three formats, also when rendered in blocks of 333 frames. At 130 bpm (848.077 frames per tick) 512 rows are never more than 0.92 frame from the exact time.
- **The 26 downloaded modules**: 64 940 rows, 103.5 minutes; every row is a whole number of ticks, within 1 frame of the exact time.
- **Sample accuracy**: 30 s of four modules rendered in blocks of 64, 333, 512 and 4096 frames give the same samples, bit for bit.
- **Null tests**: a sample played at its own rate comes out bit for bit with each interpolator; a ping-pong loop is in the order of FT2; the channels rendered one by one cancel the mix at -144 dB (MOD), -137 dB (S3M, 8 channels) and -135 dB (XM, 24 channels).
- **Interpolators**, signal to noise on a sine across its loop: at 8 samples per cycle, none 13 dB, linear 32, cubic 44, sinc 97.

Not compared with another player yet: the references are the formulas and the documents of each tracker.

`nidium index.nml --selftest` uses the window as a user would, with simulated mouse and keys: the rows against the tempo, a note typed and undone on both threads, a block, a muted channel, the loop of a sample dragged, the song made longer, the window resized, then every module of the folder.

## The window

- **Pattern editor**: the row that plays stays on the bar and the pattern glides under it (`SMOOTH`), with the end of the previous pattern and the start of the next. The text is as big as the channels allow.
- **Channels**: an oscilloscope per channel, from the samples the audio thread sends with each block. Click mutes, Ctrl+click plays it alone.
- **Spectrum**: the native `analyser` node after the replayer, as 52 bars of LEDs, and the peak meter of the master.
- **Song**: the positions; click to go there, the buttons insert, remove, change the pattern or add an empty one.
- **Modules**: the files of `assets/mods` (put your own there).
- **Samples** or **instruments**: a light on the ones that play.
- **Sample**: the waveform (wheel to zoom, drag to move), the loop with two handles to drag while it plays, where each channel is reading. For XM, the volume and panning envelopes: drag a point, click the curve to add one, right click to remove it.
- **Master**: volume, stereo separation, interpolation, Amiga filter, the LED filter (as the song asks, off, on), the load of the audio graph and its latency.

What is shown is what is heard: the audio thread is ahead of the loudspeaker by the latency of the output, and the cursor, the scopes and the meters are delayed by that much.

## Keys

| | |
|---|---|
| `Enter` | play the song from the position of the cursor |
| `Ctrl+Enter` | play the pattern in a loop |
| `Shift+Enter` | play from the row of the cursor |
| `Shift+Space` | play the row alone and go down |
| `Space` | stop; when stopped, edit mode on and off |
| `Z S X D C V G B H N J M` `,` `L` `.` | the lower octave, as in FastTracker 2 |
| `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` | the octave above |
| `F1`..`F7` | the octave |
| `1` or `Caps Lock` on a note | key off |
| `0`..`9` `A`..`F` | instrument, volume, parameter; any letter on the effect |
| arrows, `Tab`, `Page Up`/`Down`, `Home`, `End` | the cursor; `Alt+Up`/`Down` by 16 rows |
| `Delete`, `Backspace`, `Insert` | clear the field, remove the row above, insert a row (`Shift`: all channels) |
| `Shift`+arrows, `Ctrl+A` | a block; `Ctrl+C`, `Ctrl+X`, `Ctrl+V`; `Alt+Q`/`Alt+A` transpose it (`Shift`: an octave) |
| `Ctrl+Z`, `Ctrl+Y` | undo, redo |
| `Ctrl+Left`/`Right` | previous and next position |
| `Ctrl+Up`/`Down` | previous and next instrument |
| `Ctrl+0`..`9` | the step of the cursor after a note |
| `Ctrl+M`, `Ctrl+S`, `Ctrl+F` | mute the channel, play it alone, follow the song |

The note keys are placed for a QWERTY keyboard: the `KEYS` button of the master changes to AZERTY or QWERTZ (`--keys=azerty`). nidium doesn't give the position of a key yet, only its character.

## Files

- `engine/core.js`, `mod.js`, `xm.js`, `s3m.js`: the replayer.
- `player.js`: the audio thread around it, and the queue of what it reports.
- `chip.js`: the built-in module.
- `theme.js`, `demo.js`, `pattern.js`, `views.js`, `sample.js`, `app.js`: the interface. The knobs and the 7 segment displays are the ones of `../lib/plugin-ui.js`.
- `tools/check.js`, `render.js` (a module to a WAV file), `scan.js` (the length of each module).

## Limits

- No Impulse Tracker files, and a module can't be saved yet: the edits live until another one is opened.
- nidium translates only a few keys to their DOM code: `F1`..`F12`, `Home`, `End`, `Page Up`/`Down` and `Insert` of a real keyboard arrive with the codes of other keys (`Home` is `J`, a note). Until `src/Interface/SDL_keycode_translate.h` knows them, use `Alt+Up`/`Down`, the mouse wheel and the `OCTAVE` stepper. The self test sends DOM codes, so it doesn't see this.
- `--size=1280x800` starts with another size; under 1100x640 the panels overlap.
- The choices of the master, the keys and the last module are remembered (`private://tracker`).
- One sample per XM instrument is shown in the sample editor (the first).
- The spectrum reads the analyser node, which is ahead of the sound by the latency of the output (about 50 ms).
