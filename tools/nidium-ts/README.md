# nidium-ts

Ultra-fast [`tsgo`](https://github.com/microsoft/typescript-go)-backed TypeScript type-checker for Nidium applications.

## Features

- **Native Go speed**: Uses Microsoft's `@typescript/native-preview` (`tsgo`, TypeScript 7) directly, automatically falling back to `tsc` if unavailable.
- **Full Nidium type definitions**: Uses [`types/nidium.d.ts`](../../types/nidium.d.ts) and [`tsconfig.base.json`](../../tsconfig.base.json) covering all Nidium globals (`window`, `document`, `Canvas`, `CanvasRenderingContext2D`, `Path2D`, `WebGLRenderingContext`, `Audio`, `Video`, `File`, `HTTP`, `WebSocket`, `Socket`, `DB`, `UI`, `Nidium.stripTypes`, etc.), built-in modules (`Reactive`, `Store`, `Router`, `Template`, `Tailwind`, `Sound`, `DSP`), and ambient component imports (`*.nts`, `*.nc`, `*.nml`, `*.nss`).
- **Single-file `.nts` & `.nml` support**: Extracts `<script lang="ts">` and `<script setup lang="ts">` blocks into `.nidium-cache/ts/` with **exact line-number and column preservation**, mirrors directory structure via `rootDirs` so relative imports (`./store.ts`, `../utils.ts`, `./Card.nts`) resolve cleanly, and remaps diagnostics back to original `.nts`/`.nml` paths.
- **Templates and styles** (`templates.js`): a template is checked with the types of its script, on the lines it's written on. `n-if` narrows what it holds, `n-for` types its variables, a `:prop` has the type its component declares (`defineProps({ level: { type: Number, required: true } })`), `:style` and `<style>` only take the styles nidium has. So `{{ user.nmae }}`, a `user` that can be null, a `backgroundColour`, a string given to a number and a required prop that is left out are told before the application runs. Not checked: the names an `.nml` doesn't declare (its classic scripts can make them), a file with several components, what a slot gives (`any`). `--no-templates` only checks the scripts. Tests: `node --test tools/nidium-ts/test/templates.test.js`.
- **Documents of `src/Embed`**: a directory of `src/Embed` names its modules from the root of `embed://` (`import { useStore } from "/default/src/store.ts"`, which is where the runtime finds them when `src/Embed` is an image in the executable). They are resolved to the files of the document, whether all of it is checked or one of its directories (what the pre-commit hook does): `node tools/nidium-ts/check.js src/Embed/default`. The `.nidium-cache` the check leaves there isn't packed (`tools/dir2nvfs.py` skips names that start with a dot).

## Setup

```powershell
cd tools/nidium-ts
npm.cmd install
```

## Usage

```powershell
# Type-check a directory or specific files
node tools/nidium-ts/check.js path/to/app

# Machine-readable JSON output
node tools/nidium-ts/check.js path/to/app --json

# Watch mode
node tools/nidium-ts/check.js path/to/app --watch
```

### JSON Output Schema (`--json`)

```json
{
  "ok": false,
  "engine": "tsgo",
  "elapsedMs": 28,
  "errorCount": 1,
  "diagnostics": [
    {
      "file": "app/Counter.nts",
      "line": 14,
      "col": 7,
      "code": "TS2322",
      "message": "Type 'string' is not assignable to type 'number'."
    }
  ]
}
```

### Project `tsconfig.json`

To get full IDE IntelliSense in your Nidium app, extend `tsconfig.base.json`:

```json
{
  "extends": "./tsconfig.base.json",
  "include": ["src/**/*.ts", "src/**/*.mts"]
}
```
