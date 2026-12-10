---
description: What changed in nidium in December 2026, for the developers of applications
---

# What's new (December 2026)

This page lists the changes of December 2026 that matter to someone who writes an application. The sources of
the framework are in `src/Embed`, the demos in `demos/`. Each line names the change and, when there is one, the
page of this guide that explains it.

## Engine

- **`window.openApplication(path)`**: starts another nidium, in its own window, on an NML file (Windows for now).
- **`File.statSync(path)`**: gives `size`, `mtime` (milliseconds since 1970, as `Date`), `isDir` and `isFile`, or `null` when there is no file.
- **`NML.parse(text, error)`**: with a second argument, the error object gets the `line` and the `message` of a markup error.
- **`<access>dir</access>` in the `<meta>` of an NML**: lets the application use a directory besides its own, relative to it or absolute.
- **What the user chooses can be read**: a file given by `window.openFileDialog()` (that file only, not its directory) and a directory given by `window.openDirDialog()`. `window.simulateFileDialog(paths)` gives the next choice without showing the dialog, for tests.
- **`performance.now()` on the audio thread and in `Thread`s**: the clock of the main thread, with the same `timeOrigin`.
- **`cancelAnimationFrame()`**: `requestAnimationFrame()` returns an id, and the callbacks of a frame run in the order they were requested.
- **`document.getElementsByTagName()`**: finds the elements of a tag, as in the web.
- **Canvas programs**: `uniform2f`, `uniform3f`, `uniform4f` and the integer forms (`2i`, `3i`, `4i`) work on the programs of 2D canvases.
- **Transformed elements**: `scale`, `rotate` and `translateX/Y` on any element, applied when the window is composed; canvases with a shader or WebGL are transformed too.
- **Text wrapping**: a line breaks greedily at the last space that fits, and a text rewraps when its width changes.
- **Size 0 elements**: an element of size 0 (`display: none`) paints nothing.
- **Inline styles**: `style="height: 200px"` reads the value as 200; an invalid inline style is reported and the rest of the element is created.
- **Mouse during simulation**: the real mouse is ignored while `window.simulateMouse()` drives the application.
- **Frame timing**: `NIDIUM_FRAME_TIMING=1` prints the time of each step of the frames (JavaScript, layout, painting, composition, drawing, flush).
- **Modules and `require()`**: files of other extensions (such as `.nc` and `.nss`) are loaded through the framework's loader, as default exports of ES modules; `require()` takes absolute Windows paths. See [Modules](../javascript/modules.md).
- **Text files**: a UTF-8 text with a byte order mark (written by Notepad or PowerShell) is read without it.
- **`__dirname` in an inline script**: no longer crashes; it is the directory of the application.
- **Padding and margin shorthands**: `padding` and `margin` take one to four values in NSS, as in CSS.
- **Inherited styles**: a style that changes repaints the children that read it.

## UI kit

The components are described in [The UI kit](../ui/ui-kit.md).

- **New components**: `<ui-input-otp>`, `<ui-drawer>` (a spring with snap points), `<ui-tree>` (virtualized, lazy children, keyboard), `<ui-stepper>`, `<ui-rating>` and `<ui-timeline>`.
- **Advanced components**: sortable lists, a kanban board, a node editor, a code block, markdown and a chat.
- **`<ui-chart>`**: a chart component.
- **Creation without data**: every `<ui-*>` element can be created without its data.
- **Default sizes**: a component keeps the classes it is given, and a card keeps its direction.
- **Text in a row**: `<ui-text>` takes its width in a row.
- **`<ui-stat inverse>`**: a fall is shown as good news.
- **Track color**: the theme token `track` fills the empty part of sliders, progress bars and skeletons.
- **Light theme**: the pages of the kit follow the theme.
- **Menubar**: its panel is `<ui-menubar-panel>`.

## NML 2 and dev mode

- **NML 2 templates**: `{{ }}`, `:prop`, `@event`, `n-if`, `n-for`, `n-model` and `ref` in a `<layout>`, see [NML 2](../ui/nml2.md).
- **Single-file components**: `.nc` files with `defineProps()`, `defineEmits()` and slots, see [NML 2](../ui/nml2.md).
- **Imports in `<script setup>`**: `import Card from "./card.nc"` registers the component, a `.nss` gives its styles, a `.json` its data; a file is loaded once. See [Importing files](../ui/nml2.md#importing-files).
- **`n-model` on a component**: gets the value the component emits.
- **Dev mode**: `<dev>true</dev>` in the `<meta>`, or the `--dev` argument, watches the files and applies the changes while the application runs, see [The dev mode](../ui/dev-mode.md).
- **Markup errors in the dev mode**: shown with their line.

## Demos

The demos are in `demos/` and are listed in `demos/README.md`. Run `bin\nidium.exe demos\index.nml` to browse them.

- **Launcher**: `demos/index.nml` lists the demos by category, with search, a preview and keyboard navigation.
- **Starters**: Relay (mail), Skyline (weather), Huddle (video meeting), Beam (live streaming), Vault (wallet), Stride (fitness), Muse (assistant), Forge (code editor), Atlas (maps), Ledger (spreadsheet) and Darkroom (photo editor).
- **Showcase**: Morph (shader transitions between live screens), Infinite (a zoomable board with 20 000 shapes), and a desktop that runs the starters in its windows.
- **Hello examples**: NML 2 templates and a single-file component; files, a database, a clipboard copy, an HTTP client, a WebSocket echo and a thread.
- **Perf benchmarks**: boxes, list and text, which count the frames per second.
