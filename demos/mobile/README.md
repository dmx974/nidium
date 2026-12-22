# Mobile

Applications made for a phone, and the home screen that opens them: swipe the cards, tap one, and its round button at the top left comes back here. They run the same in a window of the desktop.

| Demo | What it shows |
|---|---|
| [Santa Coralina](open-city/README.md) | A city to drive in, drawn with WebGPU |
| [Tern](messenger/README.md) | Live chats over a WebSocket, with its server |
| [Meridian](feed/README.md) | News and videos, one swipe at a time |
| [Liquid](liquid/README.md) | Fluids and particles computed on the GPU, under several fingers |
| [Groove](groove/README.md) | A pocket studio on the audio thread |
| [Aerie](marble/README.md) | A marble to roll through levels in 3D |
| [Darkroom](darkroom/README.md) | A photo editor on the GPU |

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## On the simulator of iOS

An application there only reads its own files: copy the demos in its documents. From the root of the repository, once `bin-ios-sim/nidium.app` is built and the simulator is started:

```sh
xcrun simctl install booted bin-ios-sim/nidium.app
documents="$(xcrun simctl get_app_container booted org.nidium.app data)/Documents"
mkdir -p "$documents/demos/audio"
cp -R demos/audio/lib "$documents/demos/audio/"
cp -R demos/mobile "$documents/demos/"
xcrun simctl launch --terminate-running-process booted org.nidium.app demos/mobile/index.nml
```

## How it is written

As every demo here, on the [conventions](../../obsidian/Nidium/Design/App-Conventions.md) of the repository: TypeScript, one role per file, reactive state for the interface.

```text
index.nml                the list of the components and a short layout
src/main.ts              the store follows the window
src/store.ts             the window, the demo in front
src/layout.ts            the size of the cards, from the one of the window
src/data/demos.ts        the demos: to add one, add a line and its cover
src/motion/deck-motion.ts  a finger, then a spring: numbers only
src/components/*.nts     the light behind, the header, a card, the deck, the footer
covers/                  a picture of each demo
tests/                   the motion and the layout (nidium-cli test), the screen (--selftest)
```

The deck moves its cards with a transformation (`translateX`, `scale`, `opacity`): nothing is laid out nor painted again while a finger moves, and no frame runs once the cards are at rest.

The cover of Meridian shows a page of the application with a picture of the galaxy NGC 4698 by ESA/Hubble & NASA (CC BY 4.0). The other covers are the applications alone.
