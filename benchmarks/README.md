# Benchmarks

The same applications on nidium and in Chrome, measured the same way. Each benchmark is one design and one set of numbers in `shared/`, and as many versions as there are ways to write it: they have to show the same picture, and `picture.js` checks that they do.

| Benchmark | What it shows | Versions |
|---|---|---|
| `moving-elements` | 10 000 plain elements that move at each frame: the smallest case | five, and three controls |
| `control-wall` | A mixing console: 120 strips with 840 knobs, 720 keys, 120 faders and 240 meters. Each piece is a real element whose relief is a list of shadows, worked out again at each frame from the place of a lamp | five, and three controls |
| `sliding-panels` | Ten glass panels that slide over the same console and blur it | five, and three controls |
| `audio` | 256 tracks of music with an EQ, a flanger and a spectrum each, 16 compressors and convolution reverbs ([its own page](audio/README.md)) | nidium, Chrome |
| `studio` | An instrument that looks like a photograph, whose shadows follow a lamp that is moved by hand: the 256 tracks of `audio` with a channel each, sliding panels that set their effects, and a million particles on its screen ([its own page](studio/README.md)) | nidium, Chrome |
| `video-wall` | 30 videos of 720p at 60 pictures per second that move, change their size, play and are scrubbed together ([its own page](video-wall/README.md)) | nidium, Chrome |
| `shop` | A shop of two million products: a list that never ends, three times on the screen, with its pictures loaded as it scrolls ([its own page](shop/README.md)) | nidium, Chrome |

## The versions

- **NML + NSS**: the elements of nidium, moved by hand.
- **Reactive nidium**: TypeScript, a store and `.nts` components, in the shape of [the boilerplate](../demos/boilerplate/README.md).
- **React** and **Vue**: as published on npm, built by Vite, on the DOM and the CSS of nidium.
- **HTML + CSS** in Chrome, without a framework: the fastest way to write it there.

The controls (`--controls`) run the same files on the other engine: the HTML version on nidium, React and Vue in Chrome. They tell what comes from the framework and what comes from the engine.

## Installation

[Set up Nidium](../docs/en/guide/getting-started/installing.md) once. The benchmarks also need Node.js 22 or later, and Google Chrome for its versions. Then, from this folder:

Windows Command Prompt:

```bat
install.bat
```

macOS and Linux:

```sh
sh install.sh
```

It installs the npm packages in `node_modules`, builds the React and Vue versions, draws the pictures of the shop, and has Chrome encode the clips of the video wall. Everything stays in this folder.

## Run

From this folder, in Windows Command Prompt, macOS Terminal or a Linux shell:

```sh
node run.js                                             # every benchmark, one table each
node run.js --bench=control-wall --runs=3               # one of them, the median of three runs
node run.js --bench=control-wall --only=nml,html-chrome # two versions of it
node run.js --bench=control-wall --controls             # the same code on the other engine too
node picture.js --bench=control-wall                    # the same frame of each version, in .work/pictures
```

`run.js` starts nidium and Chrome itself, each one alone, with a profile of its own for Chrome. Leave the machine alone meanwhile. The nidium versions can also be opened by hand: double-click `console/nml/index.nml`, `console/reactive/index.nml`, `shop/nidium/index.nml`, `video-wall/nidium/index.nml`, `audio/nidium/index.nml` or `studio/nidium/index.nml`.

## What is measured

An application measures itself (`shared/meter.js`), with the same code in every version: the time between two `requestAnimationFrame()` once it's warm. A display limits both engines to its refresh, so a version that is at this limit has time left: `--uncapped` lifts it for Chrome.

- **Frames per second**, and the time of a frame: the average, the 95th percentile and the worst.
- **Script**: what the application spends in its update. The work an engine or a framework does later (styles, layout, effects) isn't in it: only the frame has everything.
- **Processor** and **memory**: every process of the version, since a browser has several.

## What makes it fair

- The versions share their numbers and their places (`shared/`), so they can't do more or less work than each other.
- The Chrome version is written for Chrome: no framework, style changes in one place, `contain` and custom properties where they are faster, the pictures decoded out of the main thread. Which elements get a layer of their own (`will-change`) was measured page by page, and the fastest was kept: every element in the studio, the parts that move in the console, none for the plain dots, which are moved by transforms.
- Nothing is hidden: where Chrome is faster the table says so.
