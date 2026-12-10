# Demos

Runnable examples of nidium. Each `.nml` file is a complete application (markup, styles and script).

To run a demo, either double click its `.nml` file, or from the `bin` folder of the sources:

    bin\nidium.exe demos\basics\hello-world\index.nml

## Basics

Small, commented demos for discovering the framework. See [basics/README.md](basics/README.md).

- [hello-world](basics/hello-world/README.md): the smallest application, a centered title.
- [counter](basics/counter/README.md): a reactive count (`ref`, `computed`) changed by `<ui-button>`s.
- [flexbox](basics/flexbox/README.md): rows, columns, `justifyContent`, `alignItems`, `gap` and `flexWrap`.
- [canvas-2d](basics/canvas-2d/README.md): a canvas drawn with the 2D API, with an animated ball.
- [animation](basics/animation/README.md): elements moved and faded with `requestAnimationFrame`.
- [keyboard](basics/keyboard/README.md): the keys pressed (`keydown`) and the text typed (`_ontextinput`).
- [window](basics/window/README.md): a frameless window with its own title bar.
- [todo](basics/todo/README.md): a todo list with a reactive array, a computed count, a filter and `<ui-*>` components.
- [theme](basics/theme/README.md): the same form in the dark and light themes, switched by a `<ui-switch>`.
- [images](basics/images/README.md): an `<img>` element, and an image drawn on a canvas (whole, cropped, rotated).
- [mouse](basics/mouse/README.md): the pointer position, the element under it, and a box dragged with the mouse.

## Kit

Single-file screens that show the components of the UI kit (`framework/ui`).

- [buttons.nml](kit/buttons.nml): `<ui-button>` variants, sizes, icons, loading and disabled states.
- [controls.nml](kit/controls.nml): checkbox, radio, switch, toggle, slider, spinner, progress, color picker, skeleton.
- [display.nml](kit/display.nml): cards, alerts, badges, avatars, tables, accordions, stats, grids.
- [forms.nml](kit/forms.nml): inputs, textareas, selects, comboboxes and form fields.
- [navigation.nml](kit/navigation.nml): tabs, sidebars, menubars, navbars, breadcrumbs, pagination, lists, virtual lists.
- [overlays.nml](kit/overlays.nml): dialogs, sheets, popovers, tooltips, dropdown and context menus.

## Showcase

Larger applications that combine several features.

- [control-room](showcase/control-room/README.md): NIGHTGLASS, a full-window control screen with a WebGL background and a canvas.

## Starters

Not written yet.
