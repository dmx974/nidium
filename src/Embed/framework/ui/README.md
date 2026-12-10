# The UI kit of nidium (`<ui-*>`)

A complete set of components, from the basic controls to rich ones (cards, carousel, command palette, charts), in the spirit of shadcn/ui, but drawn by nidium: every component is an element that paints itself, laid out by Yoga, reactive.

Not limited by the browser: a component can use shaders, blur, physics, 120 Hz animations, thousands of children. Make each one feel better than its web counterpart.

## Files

- `base.js`: `UI` (theme, `UI.Component`, pointer, focus, layers, text, tweens). Read it first.
- `button.js`: the reference component. Copy its structure.
- `index.js`: the list of the components, loaded in order. A component not written yet is an empty file.
- `rich-text.js`: `<ui-rich-text>`, rich text on the native `TextLayout` (flows around shapes, selection, editing). Guide: `docs/en/guide/ui/rich-text.md`.
- `demos/kit/*.nml`: one page per family of components, the test bench of the kit.

## Writing a component

```js
{
    class Badge extends UI.Component {
        static get props() {
            return {
                label:   { type: String, layout: true },   // layout: measure() again when it changes
                variant: { type: String, default: "default" }
            };
        }
        static get textProp() { return "label"; }          // <ui-badge>New</ui-badge>
        get interactive() { return false; }                // no hover / press / pointer cursor

        measure() {                                        // its size from its content
            this.style.height = 22;
            this.style.width = Math.ceil(UI.measureText(this.label, { fontSize: 12 }) + 16);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.primary;
            ctx.fillRect(0, 0, w, h, h / 2);
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.primaryForeground;
            ctx.textBaseline = "middle";
            ctx.fillText(this.label, 8, h / 2);
        }
    }

    UI.define("badge", Badge);                             // <ui-badge>, UI.Badge, Elements["ui-badge"]
}
```

- **Names**: a prop can't take a name the elements use (`width`, `height`, `text`, `id`, `show`, `hide`, `hovered`...: base.js throws), nor a method (`show()`, `hide()`, `highlight()` exist on elements).
- **Props**: typed, set by the NML attributes (`variant="outline"`, kebab-case too), by JS (`badge.label = "x"`), or bound to a ref or a computed (`badge.label = computed(() => ...)`). Each prop is a ref: `computed(() => slider.value)` follows it. A change paints again (and calls `measure()` with `layout: true`, and `propChanged(name, value, old)`).
- **States**: `this.hovered`, `this.pressed`, `this.focused`, `this.disabled`. `get interactive()` (hover, press, cursor), `get focusable()` (Tab, keyboard), `get acceptsText()` (typed text in `onText()`).
- **Pointer**: `onPointerDown(e)` (`e.layerX/layerY` in the component), `onPointerMove(dx, dy, e)` while pressed (from where it was pressed, even out of the component), `onPointerUp(dx, dy, e)`, `onPress(e)`. Hover: `mouseenter` / `mouseleave` events.
- **Keyboard**: `onKeyDown(e)` (`e.keyCode`: 8 backspace, 9 tab, 13 enter, 27 escape, 32 space, 35 end, 36 home, 37-40 arrows, 46 delete; `e.shiftKey`, `e.ctrlKey`), `onText(text)`.
- **Events**: `this.emit("input", { value })` while it changes, `this.emit("commit", { value })` when done, `press`, `select`, `open`, `close`... Never `change` (nidium fires it on layout changes).
- **Animation**: `this.tween("hover", this.hovered ? 1 : 0, 150)` in `paint()` gives the current value and paints again until it's reached. Nothing animates at rest: no endless timer or `requestAnimationFrame` loop (an animation that must run, like a spinner, asks for the next frame from `paint()`: it stops when the component is hidden).
- **Theme**: read the tokens of `UI.theme` in `paint()` (`background`, `foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `mutedForeground`, `accent`, `destructive`, `success`, `warning`, `info`, `border`, `input`, `ring`, `shadow`, `radius`, `fontSize`, `fontFamily`, `fontFamilyStrong`, `fontFamilyMono`). A theme change paints every component again. For plain elements: `UI.bind(el, { backgroundColor: "background" })`.
- **Focus ring**: `this.paintFocusRing(ctx, w, h, radius)` (outside: give the component `this.coating = 4`).
- **Floating things** (menus, tooltips, dialogs, toasts): add them to `UI.layer()` (the mouse goes through it, only its children get it), positioned with `UI.bounds(anchor)`. Escape: `UI.onEscape(fn)` (the last handler first, `fn` returns false when it has nothing to close; it returns the function that removes it). `UI.popover()`, `UI.menu()`, `UI.dialog()`, `UI.toast()` already do all that.
- **Children**: a component is an element, its NML children are added to it (slots). `createTree()` gives the text children to `textProp`.
- **Text**: `UI.measureText(text, font)`, `UI.wrapText(text, width, font)`, `UI.setFont(ctx, font)`. Icons: `UI.drawIcon(ctx, "ion-plus", cx, cy, size, color)` (ionicons `ion-*`, FontAwesome `fa-*`, see `framework/fonts`).

## NML

- Boolean attributes need a value: `disabled="true"`, not `disabled`.
- `<ui-button id="save">` then `document.getElementById("save").on("press", ...)`.
- `ref`, `computed`, `reactive`, `watch`, `watchEffect`, `batch` are globals (`lib/Reactive.js`).
- See also "Writing apps with the framework" in `CLAUDE.md`.
