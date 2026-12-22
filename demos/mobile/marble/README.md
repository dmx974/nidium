# Aerie

A glass marble rolls through floating architecture above the clouds. A 3D arcade game for one thumb, drawn with
WebGPU: twelve levels in three worlds (dawn marble temples, neon night, aurora ice), a level select that is a
3D map, and an endless way made from a seed.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.
It needs a build of Nidium with WebGPU (macOS, iOS and Windows).

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a
Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- `--level=N` starts in level N (1 to 12, 13 is the endless way).
- `--bot` lets a computed player play.
- `--selftest` checks the physics, finishes every level with the computed player at 60 and at 20 frames a second,
  drives the application with simulated fingers through its screens and sizes, then quits
  (`SELFTEST PASS` or `SELFTEST FAIL`).

## Things to try

- Drag anywhere to tilt the world: a stick appears under your thumb. Tap (or tap with a second finger) to jump.
- Take every crystal and beat the par for three stars, then race the ghost of your best time.
- Lean into the wind of the ice world, ride the rails, let a magnet carry you, go through a gate at full speed.
- Pause: the knobs set how far the world tilts and how loud it is, the switch how sharp the picture is.
- On a desktop: arrows roll, Space jumps, R restarts, Escape pauses.

## How it works

```text
index.nml          the application and its screens
src/main.ts        starts it: the window, the keys
src/store.ts       what the interface shows (a reactive store)
src/session.ts     the screens and what the buttons and the thumb do
src/components/    HUD, level card, settings, the picture and the stick
src/pages/         title, map, pause, result, loading
src/game/          physics at a fixed 120 Hz step, levels, endless way, saved progress
src/render/        WebGPU: pipelines, targets, camera, scenery, shaders
src/audio/         the sound, computed while it plays
tests/             the computed player and the self test
```

- **Physics** runs in fixed steps of 1/120 s whatever the frame rate, so a level behaves the same at 20 and at
  120 frames a second. A marble rolls and spins with friction that depends on the material (stone, ice, metal).
- **The picture**: a shadow map, a sky with volumetric clouds computed at a quarter of the size, one instanced draw for all
  the solids with four samples a pixel, a marble that ray traces the boxes around it to reflect and refract them
  with dispersion, then ambient occlusion, light shafts, bloom, depth of field and a grade per world.
- **Sound** is made by `require("Sound")`: the rolling follows speed and material, crystals play the scale of the
  world's score, which gains instruments as you collect them. Nothing starts before the first touch.
- **Progress** (stars, best times, ghosts, settings) is kept in `private://marble`; the self test writes
  elsewhere.

## On a phone

Held upright or on its side, the layout follows. The picture reaches the edges, the controls stay inside the safe
area, and the top left corner is left to the back button of the home screen. Haptics mark hard landings,
crystals, gates and falls. A quality setting (and an automatic one) draws fewer pixels when frames take too long.
