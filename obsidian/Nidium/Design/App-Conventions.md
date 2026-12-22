# How an application or a demo is written

> Asked by the user on 2026-12-22, for every new application and demo. Companion of [[Reactive-Platform]].

A demo is read as much as it is run: a developer who opens it must see simple, beautiful code. Its reference is `demos/boilerplate`; the default document (`src/Embed/default.nml`, `src/Embed/default/src`) is the same shape on a phone, with a safe area and a 3D view.

## Structure

```text
<name>/
  index.nml                  <meta>, the list of the components, a short <script setup lang="ts">, a short <layout>
  nidium.json, tsconfig.json
  src/main.ts                starts the application, nothing else
  src/store.ts               the state of the interface: typed, defineStore(), getters, actions
  src/router.ts              only when there are pages
  src/components/*.nts       what is seen, one role each
  src/pages/*.nts
  src/<domain>/*.ts          engine, gpu, audio, net, physics...: typed modules that know nothing of the interface
  tests/                     the self test and the tests of the pure modules
```

## Rules

- **TypeScript**, strict, checked without an error (`node tools/nidium-cli/nidium.js check <directory>`; its compiler is installed once by `npm install` in `tools/nidium-ts`). No global variable, ES modules, no `any` where a type can be written.
- **Never everything in one file.** About 150 lines for a component, 300 for a module; shaders and tables of data aside, and these are split by role too.
- **Reactive whenever possible**: `ref`, `computed`, `watch`, `defineStore`, `{{ }}`, `:prop`, `@event`, `n-if`, `n-for`. No `getElementById()` followed by an assignment.
- **Not reactive for what runs at each frame or on the audio thread**: a plain typed object, a canvas in one component. The store gets what the interface shows, a few times a second at most: iOS has no JIT.
- **The controls that exist come first.** The knobs, faders, buttons, switches, displays, meters, keyboard, XY pad, scope and spectrum of the audio demos are one kit, `demos/audio/lib/plugin-ui.js` (`<pk-knob>`, `<pk-fader>`...: five themes, an accent; `demos/audio/plugin-kit` shows them all). Then the UI kit (`<ui-*>`). A control is drawn by hand only when neither has it, as a component of its own.
- **On a phone**: `safearea="manual"` and the insets, 44 points under a finger, one column under 900 points, the content follows a rotation at each frame.
- `require("BackButton").show()` in `src/main.ts` gives the way back to the application that ran this one (`document.back()`), and shows nothing otherwise.
