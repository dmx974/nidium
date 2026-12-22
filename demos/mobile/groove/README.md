# Groove

A pocket groovebox for a phone held upright: eight drums, a bass, a polyphonic synth and a sampler on sixteen steps, with four scenes, effects and a mixer. It ships eight patterns in eight styles. Every sound is synthesized when it starts: there is nothing to download.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

`nidium index.nml --selftest` checks the demo without a sound, with printed numbers, and quits.

## Things to try

- **Play**. The set opens on a house pattern. Change scene (Intro, Groove, Break, Peak) while it plays: it waits for the next bar.
- **Steps**: tap or drag across the grid. Accent, Chance and Roll change what a drum step does, Note, Length, Slide and Type what a bass or chord step does.
- **Pads**: several fingers at once, harder near the top of a pad. With Rec on, what is played is quantized into the pattern. Roll 2 and Roll 4 repeat a held pad.
- **Keys**: two keyboards locked to the scale of the pattern, for the bass, the chords or the sample.
- **FX**: the XY pad plays a filter, the echo and the reverb, and returns when released (Latch keeps it). Hold Stutter.
- **Mix**: faders, meters, mute and solo. **Sound**: the knobs of each track.
- Tap the name of the pattern for the other seven, saving, loading and the export of a WAV file (into the private storage of the application).

## How it works

- `src/audio/engine/` is the sequencer and the instruments. It runs on the audio thread, so a step starts on its sample whatever the interface does. It is plain TypeScript, sent there as text (`source.ts`); the self test runs the same code on the main thread to check where the hits start.
- `src/audio/bridge.ts` wires the graph. The delay, the reverb, the filter, the limiter and the analyser are native nodes of nidium; only the voices are computed in JavaScript. On a machine without a JIT the blocks are twice as long.
- `src/audio/sounds/` computes the drums, the wavetables and the textures of the sampler.
- `src/store.ts` is the state the interface reads and the actions it calls (`defineStore`). `src/pages/` and `src/components/` are the interface, one `.nts` file each. The knobs, faders, meters, keys and XY pad are the ones of `demos/audio/lib/plugin-ui.js`; the step grid and the pads are drawn here.
- `src/visual/` is the sky: one fragment shader that follows the spectrum and the wave of what is heard.

## On a phone

One column upright; turned, or in a large window, the hero and the scenes stand on the left. It follows the safe area, takes several fingers, and gives haptics on the beat and on the pads where the system has them (they can be turned off in the pattern sheet).
