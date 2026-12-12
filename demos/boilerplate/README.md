# Nidium TypeScript + `.nts` Boilerplate

Reference multi-page desktop application showcasing native TypeScript, Vue-3 style `.nts` single-file components, the reactive `Store` and `Router` libraries, and Tailwind CSS v4 utilities in Nidium.

## Project Structure

```text
./
├── index.nml                  # Double-clickable Nidium application entry
├── nidium.json                # Project manifest & target configuration
├── tsconfig.json              # Strict TypeScript configuration
├── src/
│   ├── main.ts                # App bootstrap, route logging, --selftest harness
│   ├── store.ts               # Typed Pinia-style reactive store + ThemeMode enum
│   ├── router.ts              # Typed client-side router (/ , /counter , /settings)
│   ├── components/
│   │   ├── nav-bar.nts        # Sidebar navigation SFC
│   │   └── stat-card.nts      # Reusable metric card SFC
│   └── pages/
│       ├── home.nts           # Overview & live activity feed
│       ├── counter.nts        # Reactive counter & step controls
│       └── settings.nts       # Theme, title, and density preferences
└── tests/
    └── app.test.ts            # TypeScript unit tests for Store & Router
```

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## Live Dev Server & Type-Check on Save
Start the Nidium CLI dev server on port `3650` (serves live status at `/__nidium/status`, SSE diagnostics at `/__nidium/events`, runs incremental type-checks on save, and launches `nidium index.nml --dev`):

```bash
nidium-cli run dev --port 3650 .
```

## Type-Check
Run the Nidium TypeScript checker (`.ts` and `.nts` components):

```bash
nidium-cli check .
```

## Run Tests
Run TypeScript unit tests (and optional `--selftest` UI verification):

```bash
nidium-cli test .
# Or run the UI self-test directly:
nidium index.nml --selftest
```

## Build Multi-Platform Targets
Package runnable Windows binaries and cross-platform bundles into `./build/targets/`:

```bash
nidium-cli build .
# Or specific targets:
nidium-cli build . --targets win64,macos,linux,ios,android
```
