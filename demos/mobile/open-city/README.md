# Santa Coralina

An open island city to walk, drive, sail and fly in, drawn with WebGPU: a story of nine missions, eight jobs, shops, a phone, a radio, and a Coast Watch that doesn't like any of it.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

It needs a build of Nidium with WebGPU (macOS, iOS and Windows).

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

`nidium index.nml --free` starts without the first scene, and `nidium index.nml --selftest` plays the game by itself, prints what it checked and quits.

## Things to try

- Take the coral Mistral that waits at the curb, turn the radio on and follow Ocean Row at sunset.
- Open the phone and tap the map: the way there is drawn on the minimap too.
- Take a motorbike, a boat at the piers, or the helicopter on its pad.
- Do something illegal in front of the Coast Watch, then have the car painted while nobody looks.
- Open the camera of the phone, choose a look and take a picture.
- Change the hour and the weather in the settings.
- Find the twenty letters in bottles.

## Controls

| | Fingers | Keys |
|---|---|---|
| Walk, steer | The left thumb: a stick on foot, two pads at the wheel | W A S D, Z Q S D or the arrows |
| Look around | Drag anywhere else | Drag |
| Get in, get out | The door button | E |
| Shops, services | The button that appears at a door | U |
| Run, jump, crouch | Push the stick to its end, then the round buttons | Shift, Space, C |
| Strike or fire, lock on, change weapon | The round buttons | F, V, X |
| Hand brake, horn, radio | The round buttons, the phone | Space, H, R |
| Phone | The button at the top right | M or Esc |

## How it works

The application is laid out as `demos/boilerplate`: TypeScript, a typed store, one role per file, and `.nts` components over it.

- `src/main.ts` starts, `src/session.ts` ties the game, the picture, the sound and the store together, `src/store.ts` is what the interface reads.
- `src/game`: what is played. The player, the drivers and the passers-by, the police, fights, jobs, shops, and the story with its scenes (`story/missions`: one file per chapter).
- `src/physics`: a tire model for the cars, a bike that turns by leaning, a boat and a helicopter.
- `src/world`: the island, made from a seed when it starts.
- `src/gpu`: the renderer. The vehicles and the people are drawn from records the game writes (`vehicle-record.ts`, `person-record.ts`), so each can change without the other. The scene is drawn with fewer pixels than are shown, and the picture is made from several frames.
- `src/animation`: captured motion, blended on the GPU.
- `src/audio`: the engines, the sea, the rain and the songs of the radio are computed on the audio thread. No sound file is read.
- `src/components`: the interface, with the controls of `pk-*` and of the UI kit.
- `tests`: what `--selftest` plays.

The people and their motion come from free libraries: [ASSETS.md](ASSETS.md) names their authors, their licenses and what was changed.

## On a phone

Everything is reached by two thumbs, held upright or turned, and the layout follows the window while it turns. Nothing is drawn while a page of the phone covers the city. "Auto" in the settings gives and takes pixels to keep the frame rate; "Phone", "High" and "Cinema" are fixed.

There is no sound before the first touch, and the settings have a mute switch.
