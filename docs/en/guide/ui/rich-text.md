---
description: Rich text laid out natively and drawn by the GPU, flowing around shapes, selectable and editable
---

# Rich text

nidium has a native text engine, `TextLayout`: paragraphs of styled runs, broken into lines that flow around any shape, drawn by Skia on the GPU, with everything a selection and an editor need. The `<ui-rich-text>` element of the UI kit puts a mouse, a keyboard and a caret on it.

What it does that the text of a browser doesn't:

- **The text flows around shapes, on both sides.** A rectangle, an ellipse or any path cuts the lines where it is, at the height of each line, and several shapes cut the same line in as many stretches as needed. `shape-outside` only works for floats, on one side.
- **The shapes move at the refresh rate.** Moving a shape lays out the lines beside it and nothing else: the lines above are kept as they are, the ones below are moved. A text of 5 000 words (324 lines) around a moving ellipse is laid out again in 0.008 ms on average; breaking every one of its lines again takes 0.09 ms, and the first layout, which also finds the glyphs, 1.1 ms (measured by `tests/jsunittest/RichText.js` on the machine it was written on).
- **The selection knows the shapes.** It goes down, up, across a shape and from a column to the next; the caret moves by letter, word and line through lines cut in pieces.
- **Nothing is drawn letter by letter.** A stretch of a line is one run of positioned glyphs, built once and kept until the line changes.

The demo `demos/showcase/typeset` is a magazine page set this way.

## `<ui-rich-text>`

```xml
<ui-rich-text id="story" editable columns="2" align="justify"
              style="width: 720, height: 480, fontFamily: 'Georgia', fontSize: 16, color: '#1b1a17'">
    <h1>The Shape of Text</h1>
    <p dropcap="3">For five centuries a page was a <b>decision</b> made <i>once</i>...</p>
    <p>A second paragraph, with <a href="https://example.org">a link</a>.</p>

    <img src="moon.png" float="ellipse" margin="12" draggable
         style="left: 300, top: 120, width: 160, height: 160"/>
</ui-rich-text>
```

The font, the size and the color of the text are the styles of the element (`fontFamily`, `fontSize`, `color`), then the ones of the theme.

| Prop | Type | Default | |
|---|---|---|---|
| `value` | String | - | The text without styles, a paragraph per line. It follows what is typed |
| `editable` | Boolean | `false` | The text can be changed |
| `selectable` | Boolean | `true` | The text can be selected and copied |
| `columns` | Number | `1` | More than one: columns as tall as the element, the text goes from one to the next |
| `gutter` | Number | `28` | Space between the columns |
| `inset` | Number | `0` | Space around the text |
| `align` | String | `"left"` | `left`, `center`, `right` or `justify` |
| `leading` | Number | `1.45` | Height of the lines, a multiple of the font size (0: what the font says) |
| `paragraphSpacing` | Number | `0.6` | Space after a paragraph, a multiple of the font size |
| `fit` | Boolean | `false` | The element is as tall as its text |
| `selectionColor` | String | - | Color of the selection (the primary color of the theme by default) |
| `caretColor` | String | - | Color of the caret (the one of the text by default) |

With one column the text scrolls (wheel, and by itself when the caret or a selection leaves the element); with several, what doesn't fit isn't shown (`layout.overflow` is its position).

### Content

Three ways, the last one given wins:

- **Markup**, the children of the element. Blocks: `<p>`, `<h1>` to `<h3>`, `<blockquote>`; text outside of them makes paragraphs too, separated by empty lines. Inline: `<b>`/`<strong>`, `<i>`/`<em>`, `<u>`, `<s>`/`<del>`, `<a href>`, `<mark>`, `<code>`, `<span>`, `<br/>`. Attributes give styles: on any tag `font`, `size`, `weight`, `color`, `background`, `italic`, `underline`, `strike`, `spacing` (letter spacing), `features` (OpenType features, see [Shaping](#shaping)), `rise`, `link`; on a block also `align`, `dropcap` (the first letter takes this number of lines), `indent`, `lineheight`, `spacebefore`, `spaceafter`, `marginleft`, `marginright`.
- **`value`**: plain text.
- **`content`** (a property): the paragraphs `TextLayout.setContent()` takes.

```js
story.content = [
    { block: "h2", text: "A title" },
    { align: "justify", dropCap: 3, runs: ["Plain, ", { text: "bold", weight: 700 }, " and ", { text: "red", color: "#c00" }] },
    "A plain paragraph"
];
```

`plainText` gives the text (`text` is taken by the elements), `layout` the `TextLayout` of the element: everything described below is available on it.

### Floats

Any other child is a float: an element placed by its `left` and `top` in the rich text, that the text flows around. It can be anything but a `<view>` (which fills its parent): an `<img>`, a `<section>`, a component that paints itself, another `<ui-rich-text>` (a pull quote).

| Attribute | |
|---|---|
| `float` | The shape: `rect` (default), `ellipse`, or a path in the SVG syntax, in pixels from the corner of the float (`float="M0 0 L120 0 L60 100 Z"`) |
| `margin` | Space kept around the shape (10 by default) |
| `wrap` | `both` (default: text on both sides), `left`, `right`, `largest` (the wider side) or `none` (no text beside it) |
| `draggable` | The float follows the mouse; the text is laid out again at each move |

From a script: `addFloat(element, { shape, margin, radius, wrap, draggable, x, y })` (the shape can also be a `Path2D` or an array of points `[x0, y0, x1, y1...]`), `moveFloat(element, x, y)`, `removeFloat(element)`. A component used as a draggable float must let the rich text take the mouse: `get interactive() { return false; }`.

A shape without element: `exclude(def)` takes what `TextLayout.addExclusion()` takes, from the corner of the element, and returns `{ id, update(def), remove() }`. Paint it in `underlay`:

```js
const story = document.getElementById("story");
let points = blob(0);
const ink = story.exclude({ type: "path", x: 0, y: 0, path: points, margin: 10 });

/* Under the text : fn(ctx, x, y, w, h), x and y being where the text starts */
story.underlay = (ctx) => {
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.fill();
};

/* The shape changes at every frame, the lines around it are laid out again */
requestAnimationFrame(function step(time) {
    points = blob(time / 1000);
    ink.update({ x: 0, y: 0, path: points });
    requestAnimationFrame(step);
});
```

`overlay` is the same hook, over the text.

### Mouse and keyboard

| | |
|---|---|
| Drag | Selects, in any direction, over the floats and from a column to the next. Past the top or the bottom of the element, the text scrolls |
| Double click, triple click | A word, a paragraph; dragging then selects by word or by paragraph |
| Shift + click | Extends the selection from where it started |
| Left, Right | A character (a selection collapses to its side) |
| Ctrl + Left, Right | A word |
| Up, Down | A line, keeping the x the caret started from |
| Home, End | Start and end of the line; with Ctrl, of the text |
| Ctrl + Up, Down | Start and end of the paragraph |
| Page Up, Page Down | A page |
| Shift + any of these | Selects |
| Ctrl + A, Ctrl + C | Select all, copy |
| Escape | Drops the selection |

With `editable`: typing, Enter (a paragraph; Shift + Enter a line break), Backspace and Delete (with Ctrl: a word), Tab, Ctrl + X and Ctrl + V, Ctrl + Z and Ctrl + Y (or Ctrl + Shift + Z), Ctrl + B, I and U on the selection. A link is followed with a click (Ctrl + click when the text is editable).

Events: `input { value }` when the text changes, `select { start, end, anchor, focus }`, `link { href }`, `floatstart`, `floatmove { float, x, y }` and `floatend` while a float is dragged, `scrolled { top }`.

Methods and properties: `selection`, `selectedText`, `hasSelection`, `select(anchor, focus)`, `selectAll()`, `insert(text)` (replaces the selection), `format(style)` (styles of `TextLayout` on the selection: `{ weight: 700 }`, `{ color: "#c00" }`, `{ align: "center" }`), `toggleFormat("bold" | "italic" | "underline" | "strike")`, `undo()`, `redo()`, `copy()`, `cut()`, `paste()`, `scrollTo(y)`, `scrollOffset`, `maxScroll`, `reveal()` (scrolls to the caret), `stats` (`{ blobs, paint, layout, lines }` of the last paint).

## `TextLayout`

The engine alone, to draw text in your own `paint()` or on a canvas. Its reference is in the API (`TextLayout`); the essentials:

```js
const layout = new TextLayout({ font: "Georgia", size: 16, lineHeight: 1.5, align: "justify", width: 400 });

layout.setContent([
    { text: "A title", size: 28, weight: 700 },
    { dropCap: 3, runs: ["Text with ", { text: "bold", weight: 700 }, " and ", { text: "a link", link: "https://example.org" }, "."] }
]);

const moon = layout.addExclusion({ type: "ellipse", x: 150, y: 60, width: 120, height: 120, margin: 8 });

const canvas = new Canvas(400, 400);
const ctx = canvas.getContext("2d");
document.canvas.add(canvas);

/* The selection : here the word under a point */
const [start, end] = layout.wordAt(layout.hitTest(40, 100).pos);
layout.draw(ctx, 0, 0, start, end, "rgba(60, 120, 255, 0.3)");

/* Later : only the lines beside the ellipse are laid out again */
layout.updateExclusion(moon, { x: 180 });
ctx.clearRect(0, 0, 400, 400);
layout.draw(ctx, 0, 0);
```

In an element, call `draw()` from `paint()`: what an element paints is recorded and drawn on the window at each frame.

- **Positions** are offsets in the text, as in a JS string; paragraphs are separated by `\n`. Where a line is wrapped the same position is the end of a line and the start of the next one: the functions that care take and return an `upstream` flag (the end of the first line).
- **Frames**: `width` is one frame as tall as the text. `setFrames([{ x, y, width, height }...])` gives columns or pages; the text fills them in order.
- **Exclusions**: `addExclusion({ type: "rect" | "ellipse" | "path", x, y, width, height, radius, path, margin, wrap })` returns an id for `updateExclusion(id, { x, y })` and `removeExclusion(id)`. A path is a `Path2D`, an SVG string or an array of points, relative to `x, y`. They are in the coordinates of the layout and cut every frame they cover. A stretch narrower than `minPieceWidth` (36) is left empty; a justified stretch beside a shape whose spaces would grow more than `maxJustify` (4) times stays ragged.
- **Queries**: `hitTest(x, y)` gives `{ pos, upstream, inside, line, link }`, `caretRect(pos, upstream)` a rectangle, `selectionRects(a, b)` a rectangle per stretch of line, `moveCaret(pos, how, upstream)` where a key goes (`left`, `right`, `up`, `down`, `wordLeft`, `wordRight`, `lineStart`, `lineEnd`, `paragraphStart`, `paragraphEnd`, `docStart`, `docEnd`), `wordAt(pos)`, `lineAt(pos)` and `paragraphAt(pos)` a range `[start, end]`, `lineInfo(i)` a line with its pieces, `outline(start, end)` the glyphs as a `Path2D` (all the text without arguments) to stroke, clip, morph or extrude.
- **Editing**: `replace(start, end, text, coalesce)`, `format(start, end, style)`, `undo()` and `redo()`. Only the paragraphs concerned are measured again.
- **Inline boxes**: a run `{ box: "name", width, height }` keeps a place in the line; `boxes()` tells where each one is, for the application to draw something there.
- **Measures**: `layoutTime` (ms) and `layoutLines` (the lines broken again) of the last layout, `lineCount`, `height`, `overflow`.

### Shaping

The glyphs of a paragraph come from HarfBuzz, which reads the OpenType tables of the font Skia draws with: the same text and the same font file give the same glyphs on every system.

- **Kerning and ligatures** of the font are applied (`AV`, `fi`, `ffl`). A ligature is one glyph for several letters: the caret still stops between them, each letter having its part of the width, and a selection can cover half of it.
- **Marks** are placed on their letter by the font (`e` + U+0301, the vowels of Thai, several marks stacked), and the **conjuncts** of the Indic scripts are formed.
- **Emojis** made of several code points are one glyph: a family joined by U+200D, a skin tone, a flag (when the font of the system has it).
- **The caret moves by grapheme**: a letter with its marks, a sequence of emojis, the two letters of a flag are one stop, forwards and backwards, and are deleted as one.
- **What the font doesn't have** is taken from another font of the system, a grapheme at a time: a letter and its marks always come from the same font, so the marks stay on it.
- **Runs** that only differ by their color, their decoration or their link are shaped together: coloring a part of a word doesn't move its letters.

The `features` style gives OpenType features to a run, written as CSS `font-feature-settings` without the quotes: a tag enables a feature, `0` disables it.

```js
layout.setContent([{ runs: [
    { text: "0123456789 ", features: "tnum" },          // figures of the same width
    { text: "Small Caps ", features: "smcp" },
    { text: "office", features: "liga 0, kern 0" }       // no ligature, no kerning
] }]);

layout.format(0, 10, { features: "zero, ss01" });         // on a range, as any style
```

Letter spacing (`letterSpacing`) turns the ligatures off, as in CSS (`features: "liga"` asks for them anyway). `NIDIUM_NO_TEXT_SHAPING=1` in the environment gives one glyph per code point, as nidium did before: use it to compare.

### How it stays fast

1. **Glyphs** are shaped once per paragraph, by runs of one font and one script (with the fallback fonts of the system for what the font doesn't have: CJK, emoji...), with their advances and the places where a line may break. Editing a paragraph shapes that paragraph again, not the others: a key typed in a paragraph of 100 words costs 0.03 to 0.05 ms, and shaping then breaking 5 000 words in one paragraph 1.5 to 2.7 ms depending on the font.
2. **Lines** are broken word by word. For each line the engine asks the exclusions what they take between the top and the bottom of the line (a chord for an ellipse, the rows of the rasterized outline for a path), and fills what is left. Each line remembers where it started; when something changes in a rectangle (an exclusion moved, a paragraph edited), the layout starts again at the first line that touches it and stops as soon as a paragraph starts where it did before: the rest is moved, not broken again.
3. **Runs** of glyphs (a Skia text blob per stretch of line and per color) are built when a line is first drawn and kept until it changes. Drawing only looks at the lines inside the clip.

### Limits

- Left to right only. The letters of Arabic and Hebrew are shaped (joined) but not reordered: the bidirectional algorithm isn't there yet.
- A line is broken where the paragraph was shaped as a whole: the glyphs on each side of a break are the ones they had side by side (the kerning between a hyphen and the letter after it stays in the width of the hyphen). Nothing is merged over a soft hyphen (U+00AD), so that both parts can be shown apart.
- Words are cut at soft hyphens (U+00AD) only, or anywhere when a word is longer than its line: there are no hyphenation dictionaries.
- A float follows a shape that is given (rectangle, ellipse, path); the outline of an image isn't traced from its alpha channel.
