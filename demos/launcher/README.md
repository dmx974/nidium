# Launcher

The front door of the demos: `../index.nml` (the scripts are in this folder).

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or open Windows Command Prompt, macOS Terminal or a Linux shell in the parent folder containing [index.nml](../index.nml) and run the following command.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it does

- Reads the folders `hello`, `basics`, `kit`, `perf`, `audio`, `showcase`, `mobile` and `starters` at run time (`File.listFiles()`), so a new demo shows up without editing anything. A folder with an `index.nml` is a demo, and so is a loose `.nml` file. `.js` and `.mjs` files of `hello` are server scripts (tagged "server").
- The title and the description come from the `README.md` of the folder (its heading, then its first paragraph), else from the `<title>` and the leading comment of the `.nml`, else from the `ui-*` components it uses. The line count adds up the `.nml` and `.js` files of the demo.
- A grid of cards, a search box (every word must match the title, description, path or category; Enter runs the first result), a filter per category with counts, and a preview pane with the description, the file, the lines, the files and the run buttons.
- **Run** and double-click open the selected demo in another window where supported. The launcher falls back to the current window on other platforms. Server scripts use `nidium-server` in a terminal.
- Keyboard: arrows move the selection (the grid scrolls to it), Enter runs it, `/` focuses the search, Esc clears it, Down in the search goes back to the grid.
- The category, the search and the selected demo are remembered between runs (`DB` `private://launcher`).
- Open in this window calls `document.run(path)`. It stops the current application and starts the other one in the same window: a demo goes back to the launcher with `document.back()`, which the round button of the mobile demos does (`require("BackButton")`); from the others, start `index.nml` again.
- **Copy command** copies a command to run from the selected entry’s folder, for example `nidium index.nml`.
- An intro plays at start: the nidium mark (`resources/icons/nidium.svg`) and the word "nidium" as 3D metal that assembles itself in 2 s, then fades out over the launcher. Each shape of the SVG and each letter is a mesh made from its `Path2D` by `Extrude` (`src/Embed/lib/Extrude.js`), drawn by WebGL 2 with a studio light computed in the shader. A click or a key skips it; `--no-intro` (given by `tools\windows\demos-smoke.ps1`) and `globalThis.LAUNCHER_DRY` turn it off.

## Files

- `../index.nml`: layout and logic (filters, preview, run).
- `catalog.js`: reads the folders and builds the entries.
- `cards.js`: `ui-launch-card`, `ui-launch-cat`, `ui-launch-hero`.
- `intro.js`: the 3D intro (`LauncherIntro.play()`); it needs `../showcase/vector/paths.js` (SVG to `Path2D`).

## Notes

- A `File` can only reach the folder of the application (and below), not `..` nor absolute paths: that is why the launcher is `../index.nml`.
- Test without running a window: `globalThis.LAUNCHER_DRY = true` before the script makes Run only build the command (`globalThis.LAST_COMMAND`).
