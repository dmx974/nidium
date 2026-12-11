# Nidium TypeScript + `.nts` Boilerplate

Reference multi-page desktop application showcasing native TypeScript, Vue-3 style `.nts` single-file components, the reactive `Store` and `Router` libraries, and Tailwind CSS v4 utilities in Nidium.

## Project Structure

```text
demos/boilerplate/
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

## Quickstart

### 1. Double-Click Launch
Double-click `index.nml` directly (or pass it to `nidium.exe`):

```bash
bin\nidium.exe demos\boilerplate\index.nml
```

### 2. Live Dev Server & Type-Check on Save
Start the Nidium CLI dev server on port `3650` (serves live status at `/__nidium/status`, SSE diagnostics at `/__nidium/events`, runs incremental type-checks on save, and launches `nidium.exe --dev`):

```bash
nidium-cli run dev --port 3650 demos/boilerplate
```

### 3. Type-Check
Run the Nidium TypeScript checker (`.ts` and `.nts` components):

```bash
nidium-cli check demos/boilerplate
```

### 4. Run Tests
Run TypeScript unit tests (and optional `--selftest` UI verification):

```bash
nidium-cli test demos/boilerplate
# Or run the UI self-test directly:
bin\nidium.exe demos\boilerplate\index.nml --selftest
```

### 5. Build Multi-Platform Targets
Package runnable Windows binaries and cross-platform bundles into `demos/boilerplate/build/targets/`:

```bash
nidium-cli build demos/boilerplate
# Or specific targets:
nidium-cli build demos/boilerplate --targets win64,macos,linux,ios,android
```
