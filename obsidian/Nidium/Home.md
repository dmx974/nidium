# nidium — vault

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

## Repository rules

- Write code, comments, interface strings, test fixtures, examples, documentation, vault notes and commit messages in English. Keep locale identifiers and user input intact.
- Keep each project self-contained. For demos, place all downloads, model weights, libraries, binaries, caches, temporary files, logs and test output inside the demo directory. Ignore generated files locally and use the existing engine binary in place.
- Document manual installation and startup in each README for Windows Command Prompt and macOS. Launching a demo must never install software, download dependencies, change system settings or start services. Avoid chained launchers.

## Index

- **Status/** — [[now]]: where we are, what the next session does. Read it first.
- **Roadmap/** — [[MasterRoadmap]]: the phases, done and to do.
- **Architecture/** — [[Architecture]]: a map of the code (the reference is `CLAUDE.md` at the root of the repository); [[Audio2]]: the design of the next DAW-grade audio engine.
- **Design/** — the designs of what comes next:
  - [[NSS-NML-Engine]]: the native element engine (styles, painting, frames), 100x faster, NSS 1 kept
  - [[Reactive-Platform]]: signals, NML 2 templates, stores, `nidium dev`/`pack`, MCP for agents

A new note goes in the folder of its kind; links are by name (`[[note]]`), they don't change when a note moves.
