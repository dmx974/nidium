# Basics

Most examples have their own folder and README. The transforms example runs directly in this folder. See the [demo catalog](../README.md).

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once. These examples have no additional installation step.

## Run

Double-click `transform.nml` or run this command from this folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium transform.nml
```

For live reload, use `nidium transform.nml --dev`. For the other examples, open their own folder and double-click the entry file listed in their README.

## Examples

- [hello-world](hello-world/README.md): the smallest application, a centered title.
- [counter](counter/README.md): a reactive count (`ref`, `computed`) changed by `<ui-button>`s.
- [flexbox](flexbox/README.md): rows, columns, `justifyContent`, `alignItems`, `gap` and `flexWrap`.
- [canvas-2d](canvas-2d/README.md): a canvas drawn with the 2D API, with an animated ball.
- [animation](animation/README.md): elements moved and faded with `requestAnimationFrame`, stopped at the end.
- [keyboard](keyboard/README.md): the keys pressed (`keydown`) and the text typed (`_ontextinput`).
- [window](window/README.md): a frameless window with its own title bar (`<titlebar>custom</titlebar>`).
- [todo](todo/README.md): a todo list with a reactive array, a computed count, a filter and `<ui-*>` components.
- [theme](theme/README.md): the same form in the dark and light themes, switched by a `<ui-switch>`.
- [images](images/README.md): an `<img>` element, and an image drawn on a canvas (whole, cropped, rotated).
- [todo-nml2](todo-nml2/README.md): the todo list of `todo`, written with the NML 2 templates (no `getElementById()` nor `watchEffect()`).
- [components-nml2](components-nml2/README.md): an app built from three single-file components (`.nc`), with the NML 2 templates.
- [hot-reload](hot-reload/README.md): the dev mode: edit the files of a running application and see the change at once.
- [transform](transform.nml): transforms on any element: `scale`, `rotate`, `translateX/Y` and `originX/Y`.
- [mouse](mouse/README.md): the pointer position, the element under it, and a box dragged with the mouse.
- [audio-graph](audio-graph/README.md): a synthesizer, a filter and an analyser written in JS on the audio thread, and the spectrum drawn live.
