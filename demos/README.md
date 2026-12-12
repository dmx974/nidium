# Demos

Runnable examples of nidium. Each `.nml` file is a complete application (markup, styles and script).

## Start here: the launcher

    bin\nidium.exe demos\index.nml

A launcher that lists every demo (hello, basics, kit, perf, audio, showcase, starters) as cards, with a search box, a filter per category and a preview pane (description, file, line count). Run opens the demo in a new window; Open in this window replaces the launcher with it. See [launcher/README.md](launcher/README.md).

To run a demo, either double click its `.nml` file, or from the `bin` folder of the sources, pass the file
from the root of the sources, for example:

    bin\nidium.exe demos\basics\hello-world\index.nml

## Basics

Small, commented demos for discovering the framework. See [basics/README.md](basics/README.md).

- [hello-world](basics/hello-world/README.md): the smallest application, a centered title.
  `bin\nidium.exe demos\basics\hello-world\index.nml`
- [counter](basics/counter/README.md): a reactive count (`ref`, `computed`) changed by `<ui-button>`s.
  `bin\nidium.exe demos\basics\counter\index.nml`
- [flexbox](basics/flexbox/README.md): rows, columns, `justifyContent`, `alignItems`, `gap` and `flexWrap`.
  `bin\nidium.exe demos\basics\flexbox\index.nml`
- [canvas-2d](basics/canvas-2d/README.md): a canvas drawn with the 2D API, with an animated ball.
  `bin\nidium.exe demos\basics\canvas-2d\index.nml`
- [animation](basics/animation/README.md): elements moved and faded with `requestAnimationFrame`.
  `bin\nidium.exe demos\basics\animation\index.nml`
- [keyboard](basics/keyboard/README.md): the keys pressed (`keydown`) and the text typed (`_ontextinput`).
  `bin\nidium.exe demos\basics\keyboard\index.nml`
- [window](basics/window/README.md): a frameless window with its own title bar.
  `bin\nidium.exe demos\basics\window\index.nml`
- [todo](basics/todo/README.md): a todo list with a reactive array, a computed count, a filter and `<ui-*>` components.
  `bin\nidium.exe demos\basics\todo\index.nml`
- [theme](basics/theme/README.md): the same form in the dark and light themes, switched by a `<ui-switch>`.
  `bin\nidium.exe demos\basics\theme\index.nml`
- [images](basics/images/README.md): an `<img>` element, and an image drawn on a canvas (whole, cropped, rotated).
  `bin\nidium.exe demos\basics\images\index.nml`
- [mouse](basics/mouse/README.md): the pointer position, the element under it, and a box dragged with the mouse.
  `bin\nidium.exe demos\basics\mouse\index.nml`
- [components-nml2](basics/components-nml2/README.md): an app built from three single-file components (`.nc`): a card with slots, a counter with events, a list item with props.
  `bin\nidium.exe demos\basics\components-nml2\index.nml`
- [hot-reload](basics/hot-reload/README.md): the dev mode: edit the files of a running application and see the change at once.
  `bin\nidium.exe demos\basics\hot-reload\index.nml`
- [todo-nml2](basics/todo-nml2/README.md): the todo list of `todo`, written with the NML 2 templates (no `getElementById()` nor `watchEffect()`).
  `bin\nidium.exe demos\basics\todo-nml2\index.nml`
- [transform](basics/transform.nml): transforms on any element: `scale`, `rotate`, `translateX/Y` and `originX/Y`, applied when the window is composed.
  `bin\nidium.exe demos\basics\transform.nml`
- [audio-graph](basics/audio-graph/README.md): an audio graph built with the audio API, with a live spectrum.
  `bin\nidium.exe demos\basics\audio-graph\index.nml`
- [imports](basics/imports/README.md): `<script setup>` importing `.nc` components, `.nss` styles, JSON and CommonJS files as values.
  `bin\nidium.exe demos\basics\imports\index.nml`
- [store](basics/store/README.md): a Pinia-style `defineStore()` holding the cart of a small shop.
  `bin\nidium.exe demos\basics\store\index.nml`

## Kit

Screens that show the components of the UI kit (`src/Embed/framework/ui`).

- [Icons](icones/README.md) lets you search the offline Lucide catalogue, size an icon and copy the NML tag.
  `bin\nidium.exe demos\icones\index.nml`
- [buttons.nml](kit/buttons.nml): `<ui-button>` variants, sizes, icons, loading and disabled states.
  `bin\nidium.exe demos\kit\buttons.nml`
- [controls.nml](kit/controls.nml): checkbox, radio, switch, toggle, slider, spinner, progress, color picker, skeleton.
  `bin\nidium.exe demos\kit\controls.nml`
- [display.nml](kit/display.nml): cards, alerts, badges, avatars, tables, accordions, stats, grids.
  `bin\nidium.exe demos\kit\display.nml`
- [forms.nml](kit/forms.nml): inputs, textareas, selects, comboboxes and form fields.
  `bin\nidium.exe demos\kit\forms.nml`
- [navigation.nml](kit/navigation.nml): tabs, sidebars, menubars, navbars, breadcrumbs, pagination, lists, virtual lists.
  `bin\nidium.exe demos\kit\navigation.nml`
- [overlays.nml](kit/overlays.nml): dialogs, sheets, popovers, tooltips, dropdown and context menus.
  `bin\nidium.exe demos\kit\overlays.nml`
- [carousel.nml](kit/carousel.nml): the carousel and the hover card.
  `bin\nidium.exe demos\kit\carousel.nml`
- [rich2.nml](kit/rich2.nml): more components: drawer, input OTP, rating, slider, stepper, text, timeline and tree.
  `bin\nidium.exe demos\kit\rich2.nml`
- [advanced.nml](kit/advanced.nml): sortable lists, a kanban board and a node editor.
  `bin\nidium.exe demos\kit\advanced.nml`
- [rich.nml](kit/rich.nml): rich components: aspect ratio, chat, code block and markdown.
  `bin\nidium.exe demos\kit\rich.nml`
- [gallery.nml](kit/gallery.nml): every family of the kit in one page, with a sidebar to switch between them and a theme button.
  `bin\nidium.exe demos\kit\gallery.nml`

## Hello

The smallest examples, one feature each: a text, a button, a 2D canvas, a WebGL triangle, a shader, a transform, an
HTTP server, an ES module, a file, a database, a clipboard copy, a client request, a WebSocket echo and a thread.
See [hello/README.md](hello/README.md).

- [hello.nml](hello/hello.nml): a text in a window.
  `bin\nidium.exe demos\hello\hello.nml`
- [hello-button.nml](hello/hello-button.nml): a `<ui-button>` that counts its clicks with `ref()`.
  `bin\nidium.exe demos\hello\hello-button.nml`
- [hello-canvas.nml](hello/hello-canvas.nml): drawing on a 2D canvas.
  `bin\nidium.exe demos\hello\hello-canvas.nml`
- [hello-webgl.nml](hello/hello-webgl.nml): one triangle with WebGL.
  `bin\nidium.exe demos\hello\hello-webgl.nml`
- [hello-shader.nml](hello/hello-shader.nml): a shader on what an element draws.
  `bin\nidium.exe demos\hello\hello-shader.nml`
- [hello-transform.nml](hello/hello-transform.nml): a button turned by 15 degrees that still counts its clicks.
  `bin\nidium.exe demos\hello\hello-transform.nml`
- [hello-nml2.nml](hello/hello-nml2.nml): a counter with NML 2 templates (`{{ count }}`, `@press`, `n-if`).
  `bin\nidium.exe demos\hello\hello-nml2.nml`
- [hello-component.nml](hello/hello-component.nml): a single-file component (`hello-card.nc`) with a prop and a slot, used twice.
  `bin\nidium.exe demos\hello\hello-component.nml`
- [hello-server.js](hello/hello-server.js): an HTTP server answering "hello" (run with `bin\nidium-server.exe`).
  `bin\nidium-server.exe demos\hello\hello-server.js`
- [hello-module.mjs](hello/hello-module.mjs): an ES module with an import (run with `bin\nidium-server.exe`).
  `bin\nidium-server.exe demos\hello\hello-module.mjs`
- [hello-file.nml](hello/hello-file.nml): write a file, read it back, and show its size and mtime.
  `bin\nidium.exe demos\hello\hello-file.nml`
- [hello-db.nml](hello/hello-db.nml): a counter saved in a database: it keeps its value across runs.
  `bin\nidium.exe demos\hello\hello-db.nml`
- [hello-clipboard.nml](hello/hello-clipboard.nml): a text and a button that copies it with `document.setPasteBuffer()`.
  `bin\nidium.exe demos\hello\hello-clipboard.nml`
- [hello-raf.nml](hello/hello-raf.nml): a ball moved by `requestAnimationFrame()`, stopped and started with `cancelAnimationFrame()` by a button.
  `bin\nidium.exe demos\hello\hello-raf.nml`
- [hello-transform-hover.nml](hello/hello-transform-hover.nml): a card that turns and grows under the mouse (`scale`, `rotate`, `originX`), found by `mousemove` on its parent.
  `bin\nidium.exe demos\hello\hello-transform-hover.nml`
- [hello-import.nml](hello/hello-import.nml): a `<script setup>` that imports a component (`hello-import/badge.nc`) and JSON (`hello-import/info.json`).
  `bin\nidium.exe demos\hello\hello-import.nml`
- [hello-http.js](hello/hello-http.js): a server-side HTTP client fetching a URL (run with `bin\nidium-server.exe`).
  `bin\nidium-server.exe demos\hello\hello-http.js`
- [hello-ws.js](hello/hello-ws.js): a WebSocket server and client in one script, echoing a message (run with `bin\nidium-server.exe`).
  `bin\nidium-server.exe demos\hello\hello-ws.js`
- [hello-thread.js](hello/hello-thread.js): counts primes in a `Thread` while the main thread keeps a timer running (run with `bin\nidium-server.exe`).
  `bin\nidium-server.exe demos\hello\hello-thread.js`

## Showcase

Larger applications that combine several features (WebGL, canvas, shaders, many components). Each one is a
full window, resizable.

- [canvas](showcase/canvas/README.md) (Infinite): a whiteboard and design tool on an infinite canvas, with generic names.
  `bin\nidium.exe demos\showcase\canvas\index.nml`
- [morph](showcase/morph/README.md) (Morph): GPU effects on live UI: four screens switched by shader transitions.
  `bin\nidium.exe demos\showcase\morph\index.nml`
- [physics](showcase/physics/README.md) (Gravity UI): 15 000 components of the UI kit as 3D rigid bodies solved on the GPU, each one still clickable.
  `bin\nidium.exe demos\showcase\physics\index.nml` (the 2D version with 60 bodies: `index-2d.nml`)
- [control-room](showcase/control-room/README.md): NIGHTGLASS, a spy-movie control screen with a raymarched WebGL background.
  `bin\nidium.exe demos\showcase\control-room\index.nml`
- [liquid-glass](showcase/liquid-glass/README.md): floating panels of refractive glass over a live 3D scene, in one WebGL context.
  `bin\nidium.exe demos\showcase\liquid-glass\index.nml`
- [desktop](showcase/desktop/README.md): nidium OS, a desktop shell with windows and apps in one application.
  `bin\nidium.exe demos\showcase\desktop\index.nml`
- [reel](showcase/reel/README.md) (Reel): a 78 second animated short drawn live: a point becomes a line, a paper boat, a walker, a galaxy, and the name. Scrubbable timeline.
  `bin\nidium.exe demos\showcase\reel\index.nml`
- [mission-control](showcase/mission-control/README.md) (Mission control): a launch control room: countdown, telemetry, go/no-go poll, a 3D trajectory.
  `bin\nidium.exe demos\showcase\mission-control\index.nml`
- [air-traffic](showcase/air-traffic/README.md) (Air traffic): an approach radar with conflicts and clearances, and the airspace in 3D.
  `bin\nidium.exe demos\showcase\air-traffic\index.nml`
- [grid-ops](showcase/grid-ops/README.md) (MERIDIAN): a power grid control room through a heat wave: trips, load shedding, restoration, the grid in 3D.
  `bin\nidium.exe demos\showcase\grid-ops\index.nml`
- [cyber-ops](showcase/cyber-ops/README.md) (SENTINEL): a security operations center: attacks on a 3D globe, a packet waterfall, a breach that spreads and is contained.
  `bin\nidium.exe demos\showcase\cyber-ops\index.nml`
- [situation-wall](showcase/situation-wall/README.md) (Situation wall): the 3D scenes of the four control rooms as tiles of one window (one WebGL 2 context, one loop), a shared alert ticker, a click or 1 to 4 maximises a tile.
  `bin\nidium.exe demos\showcase\situation-wall\index.nml`
- [physics-lab](showcase/physics-lab/README.md) (Physics lab): cloth, soft bodies, a GPU fluid and a wrecking ball, each with an automatic demo.
  `bin\nidium.exe demos\showcase\physics-lab\index.nml`
- [vector](showcase/vector/README.md) (Vector): a Bezier editor on Path2D: pen, shapes, boolean operations, gradients, morphs, SVG import and export.
  `bin\nidium.exe demos\showcase\vector\index.nml`
- [typeset](showcase/typeset/README.md) (The Shape of Text): a magazine page whose text flows around shapes you drag, with selection and editing.
  `bin\nidium.exe demos\showcase\typeset\index.nml`
- [command-3d](showcase/command-3d/README.md) (Helios Command): a 3D command center: the Earth with its satellites, a tactical terrain table, a network of 4096 nodes laid out on the GPU, glass panels and a camera that flies between them.
  `bin\nidium.exe demos\showcase\command-3d\index.nml`
- [market-3d](showcase/market-3d/README.md) (Meridian Exchange): a 3D trading floor: the order book as a landscape, glass candles, a sphere of 1024 tickers, news as flying glass cards. Shares code with command-3d.
  `bin\nidium.exe demos\showcase\market-3d\index.nml`
- [orbit-3d](showcase/orbit-3d/README.md) (Kessler Watch): an orbital debris room: 23 000 objects on their orbits around a hologram of the Earth, propagated by the vertex shader, screened for close approaches, with breakups whose clouds spread at up to 3600 times the real rate. Shares code with command-3d.
  `bin\nidium.exe demos\showcase\orbit-3d\index.nml`
- [foundry-3d](showcase/foundry-3d/README.md) (Orbital Foundry): a ring station being built around a gas giant: 3840 hull plates flown, welded and coated by 2000 instanced drones, sparks, cargo shuttles, a sun that rises over the planet every three minutes, and a camera that cuts between seven shots like a film. Physically based, WebGL 2, nothing loaded. Shares code with command-3d.
  `bin\nidium.exe demos\showcase\foundry-3d\index.nml`
- [extrude](showcase/extrude/README.md) (Extrude): Path2D to 3D: a logo whose nodes you drag, SVG files in relief and a word you type, extruded in chrome, glass or gold.
  `bin\nidium.exe demos\showcase\extrude\index.nml`
- [webgl2-bench](showcase/webgl2-bench/README.md) (WebGL 2 bench): a million instanced cubes, a terrain of 10 M triangles and deferred shading with 1000 lights, with the GPU time of each frame.
  `bin\nidium.exe demos\showcase\webgl2-bench\index.nml`
- [city](showcase/city/README.md) (Neon Bay): a city at night, wet and lit by its neon signs, with traffic and a car to drive. Assets: `node tools\fetch-assets.js` (plain look without them).
  `bin\nidium.exe demos\showcase\city\index.nml`
- [photoreal](showcase/photoreal/README.md) (Photoreal): six scenes on a glTF PBR renderer with image based lighting: a showroom, photogrammetry scans, a rainy night street, a forest at dawn, an artist's studio, a gothic cathedral (rose window light, 250 clustered candles). Assets: `node tools\fetch-assets.js`.
  `bin\nidium.exe demos\showcase\photoreal\showroom\index.nml` (also `scan`, `night-city`, `forest`, `atelier`, `cathedral`)
- [paper-city](showcase/paper-city/README.md) (Paper City): a 45 second film in WebGL 2: a pop-up book unfolds into a city of 15 658 paper pieces, lives a day and closes. Scrubbable timeline.
  `bin\nidium.exe demos\showcase\paper-city\index.nml`
- [imprint](showcase/imprint/README.md) (Imprint): a 44 second title sequence for nidium, typeset live: a pen draws the word, its letters become windows on the libraries, a page of text flows around it, and it turns once in steel. Scrubbable timeline.
  `bin\nidium.exe demos\showcase\imprint\index.nml`

## Starters

Complete applications with generic names, to start your own from. Each one has an `index.nml` and its own files;
each has a README too. Several of them draw procedural pictures so they run offline with nothing to download
(see each README).

- [calendar](starters/calendar/README.md) (Agenda): a calendar with generated events around the current week.
  `bin\nidium.exe demos\starters\calendar\index.nml`
- [notes](starters/notes/README.md) (Inkwell): a block based notes app.
  `bin\nidium.exe demos\starters\notes\index.nml`
- [analytics](starters/analytics/README.md) (Meridian): a SaaS analytics dashboard with a 3D WebGL landscape of the data (it turns to the row you hover in the table), Path2D charts, a sortable table, a live feed.
  `bin\nidium.exe demos\starters\analytics\index.nml`
- [shop](starters/shop/README.md) (Shopfront): a storefront with a product grid, a detail page, a cart and a checkout dialog. No payment is made.
  `bin\nidium.exe demos\starters\shop\index.nml`
- [mail](starters/mail/README.md) (Relay): a three pane mail client with 5 000 generated messages.
  `bin\nidium.exe demos\starters\mail\index.nml`
- [weather](starters/weather/README.md) (Skyline): a weather app with six cities and 10 days of forecast, with generic, fake data.
  `bin\nidium.exe demos\starters\weather\index.nml`
- [assistant](starters/assistant/README.md) (Muse): a chat UI for an AI assistant; the replies are canned, streamed word by word.
  `bin\nidium.exe demos\starters\assistant\index.nml`
- [fitness](starters/fitness/README.md) (Stride): a fitness tracker with generic, fake data, two screens and a light/dark switch.
  `bin\nidium.exe demos\starters\fitness\index.nml`
- [ide](starters/ide/README.md) (Forge): a small code editor built on the UI kit's `<ui-code-editor>`.
  `bin\nidium.exe demos\starters\ide\index.nml`
- [maps](starters/maps/README.md) (Atlas): a maps app without tiles: a generated world drawn by one canvas.
  `bin\nidium.exe demos\starters\maps\index.nml`
- [meet](starters/meet/README.md) (Huddle): a video call UI; there is no camera or microphone, the pictures are generated.
  `bin\nidium.exe demos\starters\meet\index.nml`
- [photos](starters/photos/README.md) (Darkroom): a photo editor; the four photos are drawn at startup.
  `bin\nidium.exe demos\starters\photos\index.nml`
- [sheet](starters/sheet/README.md) (Ledger): a spreadsheet of 100 000 rows by 26 columns, painted as one canvas.
  `bin\nidium.exe demos\starters\sheet\index.nml`
- [wallet](starters/wallet/README.md) (Vault): a phone-like wallet app with a card deck and a send money flow.
  `bin\nidium.exe demos\starters\wallet\index.nml`
- [social](starters/social/README.md) (Chirp): a social feed with navigation, a compose box, a feed and a right column.
  `bin\nidium.exe demos\starters\social\index.nml`
- [messenger](starters/messenger/README.md) (Parley): a chat application with conversations and messages.
  `bin\nidium.exe demos\starters\messenger\index.nml`
- [video](starters/video/README.md) (Streamline): a video site with a grid of generated thumbnails and a player.
  `bin\nidium.exe demos\starters\video\index.nml`
- [shorts](starters/shorts/README.md) (Loop): a vertical feed of short clips, each one a WebGL shader scene.
  `bin\nidium.exe demos\starters\shorts\index.nml`
- [music](starters/music/README.md) (Tempo): a music player with a clock for the position and a generated spectrum.
  `bin\nidium.exe demos\starters\music\index.nml`
- [dashboard](starters/dashboard/README.md) (Pulse): an analytics dashboard with stat cards, charts, a table and a live counter.
  `bin\nidium.exe demos\starters\dashboard\index.nml`
- [stream](starters/stream/README.md) (Beam): a live-streaming starter with an animated procedural scene and a high-rate chat.
  `bin\nidium.exe demos\starters\stream\index.nml`
- [travel](starters/travel/README.md) (Wander): a travel booking app with stays, a flight seat map and a checkout.
  `bin\nidium.exe demos\starters\travel\index.nml`

## Audio

- [plugin-kit](audio/plugin-kit/README.md) (Plugin kit): every vector knob, meter and keyboard of `demos/audio/lib/plugin-ui.js` in its four themes, wired to a small polyphonic synth.
  `bin\nidium.exe demos\audio\plugin-kit\index.nml`
- [polysynth](audio/polysynth/README.md) (Polysynth): an eight voice analog polysynth, with a ladder filter that self oscillates, hard sync, poly-mod, an arpeggiator and a step sequencer, on a vector panel of the plugin kit.
  `bin\nidium.exe demos\audio\polysynth\index.nml`
- [analog-rack](audio/analog-rack/README.md) (Analog Rack): a tube M/S saturator, a lo-fi colour unit and a mastering chain with matched-loudness A/B and native DSP comparison.
  `bin\nidium.exe demos\audio\analog-rack\index.nml`
- [studio](audio/studio/README.md) (Studio): a modular audio studio of real graph nodes wired with cables, including feedback loops.
  `bin\nidium.exe demos\audio\studio\index.nml`
- [daw](audio/daw/README.md) (DAW): a 64 track arranger with 2000 clips, undoable editing, automation lanes and a mixer, running at the refresh rate of the display.
  `bin\nidium.exe demos\audio\daw\index.nml`
- [spectral](audio/spectral/README.md) (Spectral): an additive instrument, up to 16 384 partials computed on the audio thread by inverse FFT. It morphs between a voice, a bell, a spectrum drawn with the mouse and a sound that was analysed (freeze, stretch, formants, blur), and shows what it plays as a landscape in WebGL 2 whose partials can be grabbed.
  `bin\nidium.exe demos\audio\spectral\index.nml`
- [tracker](audio/tracker/README.md) (Tracker): a demoscene sound tracker that plays and edits MOD, XM and S3M modules on the audio thread.
  `bin\nidium.exe demos\audio\tracker\index.nml`
- [piano](audio/piano/README.md) (Piano): a concert grand modelled string by string (224 waveguide strings, nonlinear hammers, modal soundboard, sympathetic resonance and three pedals, no samples).
  `bin\nidium.exe demos\audio\piano\index.nml`

## Perf

Benchmarks: each one counts the frames per second of `requestAnimationFrame()` and logs the average over 5 s.
See [perf/README.md](perf/README.md).

- [boxes](perf/boxes/index.nml): 10 000 boxes moved every frame. 73 to 76 fps.
  `bin\nidium.exe demos\perf\boxes\index.nml`
- [list](perf/list/index.nml): a `<ui-virtual-list>` of 1 000 000 rows, scrolled. 165 fps, the refresh rate of the display.
  `bin\nidium.exe demos\perf\list\index.nml`
- [text](perf/text/index.nml): 2 000 labels changing text every frame. 165 fps, the refresh rate of the display.
  `bin\nidium.exe demos\perf\text\index.nml`

Measured on Windows 10, RTX 4090, display at 164 Hz. The list and text numbers are capped by the refresh rate.
