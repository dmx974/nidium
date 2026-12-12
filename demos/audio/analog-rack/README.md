# Analog Rack: a tube M/S saturator, a lo-fi colour unit and a mastering chain, modelled in JS on the audio thread

Three rack units applied to a file or to a built-in loop, with A/B and bypass at matched loudness. Everything you
hear is computed by one function (`dsp.js`) run on the audio thread; the same function runs on the main thread to
draw the transfer curves, the harmonics and the EQ, and in `selftest.js` to measure it. The panels are drawn with the
plugin kit (`../lib/plugin-ui.js`) and `views.js`: vectors only, no image.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --preset=tape-dream --size=1366x860`
- `nidium index.nml --file=sample.wav` — use a local recording
- `node selftest.js` — the offline numbers (also nidium-server)
- `nidium index.nml --selftest --hold`

## Tube M/S

Mid and side (or left and right) each go through a pentode and a triode stage, 8x oversampled.

- The stages are not curves drawn by hand: the plate current of each tube comes from Koren's equations (an EL84 or
  EF86 pentode, a 12AX7 or 12AU7 triode: `ALT`), solved on its load line into a table of plate voltage by grid
  voltage. The asymmetry, the soft knee towards cut-off and the hard one at grid conduction come from there.
- Bias moves the operating point (hot: more even harmonics, cold: earlier clipping on one side).
- Memory: above 0 V the grid conducts and charges the coupling capacitor, which pushes the bias down until it
  discharges (blocking distortion after a loud hit); the pentode's supply sags with its current.
- Oversampling: three half-band FIR stages up and down (71, 23 and 19 taps, Kaiser), 43 samples of latency at every
  factor, so switching 1x to 8x doesn't move the sound.
- Focus: a bell before the stages and its inverse after (saturate a band, not the whole sound). Air: a high shelf.
  Density: a soft-knee compressor (or expander, turned left). Calibration: dark, flat or bright emphasis around the
  stages. Mono maker (side high-passed), width, parallel mix, output.
- The tube windows glow with the swing of each grid; VU (0 VU at -10 dBFS) and PPM meters, in and out.

## Colour

Six modules, each with its amount, an on switch and a flux (a slow random walk of its amount), under a magnitude
that scales them all. Every sound is generated, nothing is sampled.

| module | what it does |
|---|---|
| noise | vinyl (clicks, pops, the surface, the rumble of a turntable at 33 rpm), tape hiss modulated by the signal, white hiss, mains hum; tone, duck |
| wobble | wow and flutter: a delay line read at a time moved by two LFOs and a random drift, cubic interpolation; stereo spread |
| distort | a push-pull pair of triodes (the same tube tables) or tape (a magnetization with hysteresis), 4x oversampled, with a focus band |
| digital | sample and hold at a lower rate and fewer bits, with or without anti-aliasing filters around it |
| space | an 8-line feedback delay network with damping and predelay |
| magnetic | wear (the highs lost), level flutter, dropouts (dips of 30 to 250 ms) |

Then a tone EQ: low cut, high cut, tilt, width, gain.

## Master

- EQ: low cut, low shelf, three bells, high shelf. Minimum phase (biquads), or linear phase: a 4096-tap FIR designed
  from the same curve, run by a uniformly partitioned FFT convolution (partitions of 256), faded when it changes.
  The display draws the curve over the live spectrum of the output; drag a band, the wheel sets its Q, a double click
  turns it on or off.
- Three bands: Linkwitz-Riley crossovers (they sum flat) and a compressor per band (threshold, ratio, attack,
  release, gain, solo), stereo linked.
- Limiter: the gain each sample needs from its 4x true peak, the minimum over the lookahead, a release, then an
  average over the lookahead (an average of values that are all under a peak's need is under it too), so the true
  peak stays under the ceiling.
- Loudness (ITU-R BS.1770: K weighting, gated): momentary, short term, integrated, the history of the short term
  against a target of -14 LUFS. The gain reduction of the bands and of the limiter over the last 8 seconds.

## A/B at matched loudness

`A / B` crossfades (30 ms) between the processed sound and the dry input delayed by the latency of the rack. With
`MATCH`, the short-term loudness of both is measured and the louder one is turned down (slowly), so the comparison
isn't won by the louder side and the processed sound never goes over what its limiter allows. Settings that change
the latency (linear phase, lookahead, a section on or off) wait for a 10 ms fade out, then fade in.

## Numbers

Measured by `--selftest` on Windows, blocks of 512 at 48 kHz:

- time per block on the audio thread: about 1.0 ms (warm bus) to 1.3 ms (everything on) of 10.7 ms
- latency: 142 samples in the rack (3 ms; 2446 with the linear phase EQ), plus about 43 ms for the output
- THD at 1 kHz, -12 dBFS: 0.13 % (drive 0), 2.2 % (3, mostly H2), 12.7 % (10, mostly H3); aliases of a 7.1 kHz
  sine driven hard: -68 dB at 8x, -21 dB at 1x
- the oversampler alone nulls at -78 dB; the bypass is the input delayed by the latency, to the bit; the 3 bands sum
  flat within 0.006 dB; the linear phase EQ matches its curve within 0.013 dB; the limiter holds -1.04 dBTP with
  12 dB into it
- the short-term loudness of the JS meter is the one of the native `analyser` placed after the rack (within 0.01 LU)

## Files

`--file=<path>` or `OPEN`. nidium only lets an application read the files of its directories: put a file in
`media/` (not committed). The built-in loop is a 90 BPM groove generated by the DSP itself
(kick, snare, hats, a saw bass, an FM electric piano).

Presets: `init`, `warm bus`, `tape dream`, `crushed`, `loud master`. `--volume=0..1` and `--mute` scale the output.
