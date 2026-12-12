# audio-graph

An audio graph built with the audio API of nidium, and its spectrum drawn live:

    synth (custom-source) -> low-pass (custom) -> analyser (custom) -> gain (0.1) -> target

- The synthesizer is a `custom-source` node: an arpeggio of two detuned saws and a square one octave below,
  computed sample by sample in JS.
- The filter is a `custom` node: a resonant low-pass biquad whose cutoff is swept by an LFO around the
  value set by the mouse (x: cutoff, y: resonance, given with `node.set()`).
- The analyser is a `custom` node too: the sound goes through, and a 1024 point FFT gives 64 bands in dB,
  sent to the main thread with `this.send()` after each buffer. The main thread draws them on a canvas.

The functions given to `assignInit()`, `assignProcessor()` and `assignSetter()` run on the audio thread, in
its own JS context: they can't see the variables of the script. What they need is given with `node.set()`,
what they keep between two buffers goes on `this`.

Click to play and to stop (the volume is low). `--autoplay` plays at once.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.
