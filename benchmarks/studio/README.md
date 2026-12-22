# The studio: all of it at once

An instrument that looks like a photograph of one, on nidium and in Chrome: the same places, the same materials, the same sound, the same shaders (`shared/`). Nothing on it is a picture: each key, knob and fader is an element, and its relief is a list of shadows worked out from the place of the lamp.

| | What it is made of |
|---|---|
| The sound | the 256 tracks of [`audio`](../audio/README.md): an EQ, a flanger and a spectrum each, 16 compressors and convolution reverbs, a limiter |
| The bank | 256 channels with two knobs, two keys, a fader and a meter each |
| The panels | four sheets of glass that slide over the bank and blur it: 24 knobs, 4 touchpads and 16 keys that set the effects that are heard |
| The screen | WebGPU: a million particles in a constellation, the 256 spectra one behind the other, an eye diagram |
| The lamp | goes across the instrument, up and down, warmer and colder: every shadow follows |

## Run

[Install the benchmarks](../README.md#installation) once. Then, from the `benchmarks` folder:

```sh
node run.js --bench=studio
node run.js --bench=studio --particles=262144    # less work for the GPU
node picture.js --bench=studio --live=5000       # what both show after 5 seconds (Windows)
```

nidium alone: double-click `studio/nidium/index.nml`, or run `nidium index.nml` from its folder.

## With the mouse

The show runs by itself. What a hand takes stays where the hand left it, until **Auto** gives everything back.

- **Light**, **Height** and **Warmth** move the lamp.
- **Equalizer**, **Flanger**, **Compressor** and **Reverb** open and close their panel. On a panel, a knob turns when it's dragged up and down, and the touchpad moves two of them.
- A fader of the bank follows the mouse, and a drag sideways sets the ones it goes over.
- The big knob chooses the track the screen reads: drag it around, or use the wheel or the arrows.

## What its table has

The columns of [`audio`](../audio/README.md#what-its-table-has-more), then the frames. The time of the show is counted in frames, so a version that is slower shows the same pictures, later.

After a change of `shared/styles.js`, `shared/materials.js` or `shared/layout.js`, `node studio/shared/make-styles.js` writes the two stylesheets again.
