# Studio: a modular audio studio where a cable back upstream is a feedback loop

Sources and effects wired with cables on a canvas that zooms and pans. Every node is a real node of the audio graph
of nidium and every cable two of its wires, so a cable that goes back to an earlier node closes a loop: the graph
runs it with a delay of one block, as the Web Audio API does.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --preset=shimmer-cathedral`
- `nidium index.nml --selftest`

- **Sources**: a poly synth (anti-aliased oscillators, a trapezoidal state variable filter, an arpeggiator), a drum
  machine synthesized sample by sample, a sampler whose samples are computed when it starts (an FM bell, a choir with
  formants, a plucked string) with cross faded loops, an oscillator, a file player, the microphone when the build has
  an input. The keyboard at the bottom (mouse or computer keys) plays the synth and the sampler.
- **Effects**: the native nodes of nidium (ladder filter, equalizer, compressor with its gain reduction, chorus,
  flanger, phaser, delay, FDN reverb), and JS ones for drive (four curves, oversampled twice by a half band filter),
  pitch shifter and bitcrusher. **Routing**: a mixer and a feedback node (a gain under 1, a tone, a cross of the
  channels, a soft limit so a loop never runs away).
- Each node shows its face: its knobs, a meter and a scope, read 30 times a second from the analyser that ends it
  (peak, RMS, waveform). The master has a limiter, the spectrum, the loudness (momentary, short term, integrated,
  BS.1770), the phase correlation, the CPU per block and the latency.
- Drag a node by its panel, the background to pan, the wheel to zoom. Plug a cable from an output (right) to an input
  (left); grab a plugged input to move or remove its cable. The LED of a node bypasses it, Delete removes the one
  selected.
- The patch is saved by itself (`private://studio-patch.json`) and comes back at the next start. Presets: Dub
  station (an echo through a filter and a drive, fed back with its channels crossed), Shimmer cathedral (a reverb
  whose tail goes through an octave up and back in), Acid line, Block strings (a loop as short as a block: it rings
  at its own pitch), Tape player, Calibration (a 1 kHz sine at -6 dBFS: -6 LUFS).

The selftest loads every patch and measures it (peak under the ceiling, loudness), checks that the calibration reads
-6 LUFS, that each effect bypassed gives back its input (the loudness of the sine within 0.05 LU), that a loop rings
on after its source stops and dies once cut, and uses the canvas with simulated mouse events (a node moved, a cable
plugged, a zoom, a patch through its JSON).
