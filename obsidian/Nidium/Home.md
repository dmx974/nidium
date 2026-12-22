# nidium — vault

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

## Repository rules

- Write code, comments, interface strings, test fixtures, examples, documentation, vault notes and commit messages in English. Keep locale identifiers and user input intact.
- Keep each project self-contained. For demos, place all downloads, model weights, libraries, binaries, caches, temporary files, logs and test output inside the demo directory. Ignore generated files locally and use the existing engine binary in place.
- Each README starts with Installation, then Run. Optional dependencies use explicit `install.bat` (Windows Command Prompt) and `sh install.sh` (macOS and Linux). Include placeholders for required empty directories. Launching a demo never installs software, starts a service or changes settings.
- Run examples in the NML folder. Double-click `index.nml` or run `nidium index.nml` with arguments after the filename. Use the real entry name. Keep examples free of drives, account paths, executable suffixes and build paths. See [runtime setup](../../docs/en/guide/getting-started/installing.md).

Run `node tools/check-demo-docs.cjs` at the repository root after changing an entry file, installer or README. The check is offline.

## Index

- **Status/** — [[now]]: where we are, what the next session does. Read it first.
- **Roadmap/** — [[MasterRoadmap]]: the phases, done and to do.
- **Architecture/** — [[Architecture]]: a map of the code (the reference is `CLAUDE.md` at the root of the repository); [[Audio2]]: the design of the next DAW-grade audio engine.
- **Design/** — the designs of what comes next:
  - [[NSS-NML-Engine]]: the native element engine (styles, painting, frames), 100x faster, NSS 1 kept
  - [[Reactive-Platform]]: signals, NML 2 templates, stores, `nidium dev`/`pack`, MCP for agents
  - [[App-Conventions]]: how an application or a demo is written (structure of the boilerplate, TypeScript, reactive, the controls to reuse). Read it before making one

A new note goes in the folder of its kind; links are by name (`[[note]]`), they don't change when a note moves.
