# Plugin kit: the vector knobs, meters and keys of every audio demo, wired to a synth

Every piece of `../lib/plugin-ui.js` in its four themes, drawn with the 2D context only (no image), and
wired to a small polyphonic synthesizer so the meters show real levels.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest`

- **Knobs** in four styles: cream with a scale and a blue value arc (`cream`), black and knurled in a ring of dots
  (`dot`), skirted with a white scale (`skirt`), glassy with the value inside (`glass`). Drag up or right, Shift for
  fine moves, a double click goes back to the default, the wheel and the arrows work too. A second arc shows a
  modulation (`mod`) and a dot where it is now (`live`).
- **Faders** (console or glass caps), **LED buttons** (square, round, LED and label, lit key), **LEDs**.
- **Meters**: LED segments with peak hold and their own release, a **VU** whose needle has the ballistics of one
  (300 ms, a slight overshoot), a **scope**, a **spectrum** on a log axis with held peaks, an **XY pad**.
- **Displays**: 7 segments with their unlit ghosts, dots and colons, or an LCD line.
- **Keyboard**: the mouse glides from key to key (the velocity grows toward the front of a key), and the keys
  A W S E D F T G Y H U J K O L P of the computer play two octaves (Z and X: octave down and up).
- **Console** (theme `daw`, the colors of the DAW): a selector with arrows, lever switches of 2 or 3 positions, long
  throw faders with the law of a console (0 dB at 3/4) whose cap is its own canvas moved by a transformation (a new
  value repaints only the readout), and a meter bridge: N stereo meters (peak, RMS, held peak, clip) in one canvas,
  fed with one typed array per frame.
- **Panels**: a brushed rack with screws, tinted modules, wood cheeks; a **tube** behind its mesh that glows with the
  level; **preset bar** with A/B; patch **jacks** and **cables** that sag and swing (see `demos/audio/studio`).

## Using the kit in a demo

    <meta> ... <access>../lib</access> </meta>
    <assets> <script src="../lib/plugin-ui.js"></script> </assets>

Without the `<access>` the script is refused silently (and `<pk-knob>` "is not implemented"). The elements are
`<pk-knob>`, `<pk-fader>`, `<pk-button>`, `<pk-led>`, `<pk-meter>`, `<pk-vu>`, `<pk-display>`, `<pk-keyboard>`,
`<pk-selector>`, `<pk-switch>`, `<pk-long-fader>`, `<pk-meter-bridge>`, `<pk-panel>`, `<pk-tube>`, `<pk-scope>`, `<pk-spectrum>`, `<pk-xy>`, `<pk-preset-bar>`; their attributes are listed
at the top of `plugin-ui.js`. Each one takes `theme` (`cream`, `black`, `studio`, `glass`, `daw`, or its panel's) and
`accent`. The same pieces can be drawn on any canvas with `PluginUI.draw.*` (a node graph, a texture of a 3D scene).

The selftest uses each piece as a user would (simulated mouse and keys) and measures the synthesizer by numbers:
the levels it reports, the meters, the VU.
