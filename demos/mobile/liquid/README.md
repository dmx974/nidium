# Liquid

Matter that is computed by the GPU and played with the fingers: water in a tray, ink on paper, a million stars, a mold that grows. It also makes music.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required. The demo needs WebGPU, which Nidium has on macOS, iOS and Windows.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

Options go after the name of the file: `--world=ink` (`liquid`, `ink`, `galaxy`, `growth`), `--preset=2`, `--level=0` (fixes the quality, 0 to 3) and `--selftest`, which plays with everything for about 40 seconds, reads back what the GPU made of it and prints `SELFTEST PASS` or `SELFTEST FAIL`.

## Things to try

- Leave it alone: invisible fingers play until you do, and come back 14 seconds after you stopped.
- Use several fingers, up to four. Each one is felt by the matter and heard: higher on the window is a higher note, the side is where it comes from, and a finger that goes on plays on the beat.
- Swipe from the left or the right edge, slowly: the finger holds the wave between two worlds. A quick flick across the window does it too.
- Turn the phone in **Liquid**: the water stays where it is in your hand, then falls. Change water into honey while it moves.
- Hold a finger in **Galaxy**: it's a black hole. Two of them share the stars.
- Draw slowly in **Ink**, then stir. The four looks are the same water with another light.
- Sow in **Growth** and wait: the agents find the shortest ways between what they eat.
- The button with the sliders shows a pad and three knobs that belong to the world, and what it computes.

The sound starts with the first touch, the first button mutes it.

## How it works

JavaScript never goes through particles nor pixels. At each frame it writes a few hundred bytes and asks for the passes, which is why it runs without a JIT.

| World | What the GPU computes | From the lowest quality to the highest |
|---|---|---|
| Liquid | MLS-MPM in a 3D grid with atomics, then the surface of the particles, refraction, caustics | 60,000 to 260,000 particles |
| Ink | A 2D fluid: advection, vorticity confinement, pressure, and a finer grid for the dye | up to 1080 pixels of ink across |
| Galaxy | Springs, orbits and wells, then each star is added to a pixel inside the disc its lens makes of it | 262,144 to 2,097,152 stars |
| Growth | A physarum: agents that smell a trail and leave one, lit as a relief | 262,144 to 1,048,576 agents |

- `src/session.ts` links the interface to the matter: the store changes, the stage follows; fingers come down, the stage and the sound get them.
- `src/store.ts`, `src/layout.ts`, `src/components/`: the interface, reactive. The store hears of the matter twice a second.
- `src/engine/`: what runs at each frame. `stage.ts` owns the canvas and the worlds, `quality.ts` follows what a frame costs the GPU, `turn.ts` tells a phone that turns from a window that is resized.
- `src/worlds/`: one directory each, with its presets, its class and its shaders (`*.wgsl.ts`). A world implements `World` (`world.ts`): add one there and to `index.ts`, and the interface has it.
- `src/gpu/`: the device, the light every world shares (bloom, tone mapping, grain, the wave), and `transfer.ts`, which keeps a texture when its size changes or the phone turns.
- `src/audio/`: a compute shader works out the 15 notes and the pad of each world, the processor on the audio thread only mixes them, and native effects do the rest. The speed of the matter opens the filter, the loudness lights the picture.
- `tests/`: the self test, and the tests of the modules that only compute.

The time step doesn't depend on the display, the speeds are bounded, and a particle that isn't a number anymore is caught and counted: the self test runs a minute of violence and wants none. When the device of the GPU is lost, another one is asked and the worlds start again as they were set.

## On a phone

The interface keeps out of what the system covers (`safearea="manual"`), leaves as soon as a finger is on the matter, and goes to the right side when the phone lies. The quality starts lower there, and moves up or down with what a frame really takes. This was run in a window of the size of a phone, with and without `NIDIUM_NO_JIT=1`, not on a device.

On a Mac with an M3 Max, a window of 402 by 874 points at 120 frames per second takes about 0.5 ms of JavaScript per frame, and about 1 ms without a JIT.
