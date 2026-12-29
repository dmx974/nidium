---
description: Every style of an element, with the values it takes: layout, box, text, scrolling and transformations
---

# Styles of elements

An element is styled by NSS classes, by its `style` attribute and from scripts through `element.style`. The three write the same properties, listed on this page. They are the ones every element has (`src/Embed/framework/elements/element.js`); an element can read more keys of its own (the `<windowbar>` reads `buttons` and `buttonSize`).

## Where styles are written

```xml
<application>
    <meta><title>Styles</title><viewport>400x240</viewport></meta>
    <nss>
        card: { width: 240, padding: "12 16", backgroundColor: "#1e293b", radius: 8, color: "#f8fafc" },
        title: { fontSize: 20, fontWeight: 700, lineHeight: 28, height: 28 }
    </nss>
    <layout>
        <section class="card">
            <span class="title">A title</span>
            <span style="fontStyle: 'italic', height: 20">In italic</span>
        </section>
    </layout>
</application>
```

- **NSS** is a JavaScript object: a class per key, a style per property. Names are written in camel case (`backgroundColor`), strings are quoted, sizes are numbers of pixels. An element takes the classes of its `class` attribute in order, the last one wins.
- **The `style` attribute** is the same object, with or without its braces: `style="width: 10, height: 4"` or `style="{width: 10}"`. It is applied after the classes. `;` between properties and a `px` after a number are accepted.
- **From a script**: `element.style.width = 120`. Reading an inherited style (the ones of the text) gives the value of the closest parent that has it.

A property the list below doesn't have is kept on `element.style` as it is: an element that paints itself can read it in its `paint()`.

Sizes and positions are in logical pixels. The ones marked "%" also take a percentage as a string (`width: "50%"`), relative to the parent.

## Size

| Style | Values | |
|---|---|---|
| `width`, `height` | number, % | The size. Without it, the layout gives one: an element stretches across its parent and is as high as its content |
| `minWidth`, `minHeight`, `maxWidth`, `maxHeight` | number, % | Limits of the size the layout gives |
| `aspectRatio` | number | Width divided by height: the side that isn't set follows the other. `null` removes it |

## Position

| Style | Values | |
|---|---|---|
| `position` | `"relative"`, `"absolute"`, `"fixed"` | See below. Anything else is the default: in the flow |
| `left`, `top`, `right`, `bottom` | number, % | In the flow, an offset from where the layout puts the element. Out of the flow, where it is |
| `display` | `"none"`, anything else | `"none"` takes the element out of the layout and hides it with its children |
| `visible` | boolean | `false` hides the element and its children, which keep their place in the layout |

The values of `position`:

- **default**: the element is laid out by its parent (flexbox) and scrolls with it.
- **`"relative"`**: out of the flow, placed by `left` and `top` in its parent. It still scrolls with it. The size in percents of such an element is relative to the padding box of its parent.
- **`"absolute"`**: out of the flow, placed by `left` and `top` in the window, and not clipped by its parents.
- **`"fixed"`**: in the flow, but the scroll of its parent doesn't move it.

## Layout of the children (flexbox)

The layout is the flexbox of [Yoga](https://www.yogalayout.dev/). `<section>` and `<span>` have its defaults (a column, children stretched across); `<div>` and `<li>` force a centered row; `<view>` fills its parent.

| Style | Values | |
|---|---|---|
| `flexDirection` | `"column"`, `"row"`, `"column-reverse"`, `"row-reverse"` | The main axis |
| `flexWrap` | `"nowrap"`, `"wrap"`, `"wrap-reverse"` | Whether children go to a new line when they don't fit |
| `justifyContent` | `"flex-start"`, `"center"`, `"flex-end"`, `"space-between"`, `"space-around"`, `"space-evenly"` | Children along the main axis |
| `alignItems` | `"stretch"`, `"flex-start"`, `"center"`, `"flex-end"`, `"baseline"` | Children across the main axis |
| `alignContent` | the values of `alignItems`, and `"space-between"`, `"space-around"`, `"space-evenly"` | The lines of a container that wraps |
| `gap`, `rowGap`, `columnGap` | number, `"10%"` | Space between the children |
| `padding` | one to four numbers | Space inside the element, as in CSS: `8`, `"8 16"`, `"8 16 4"`, `"8 16 4 2"` (top, right, bottom, left) or an array. Read back as `[top, right, bottom, left]` |
| `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft` | number, % | One side |

Styles of a child in its container:

| Style | Values | |
|---|---|---|
| `flex` | number, `"2 0 100"`, `"auto"`, `"none"` | The three below at once, as in CSS: `1` is `flexGrow: 1, flexShrink: 1, flexBasis: "0%"`, a text gives grow, shrink and basis, `"auto"` is `1 1 auto` and `"none"` is `0 0 auto` |
| `flexGrow` | number | Share of the free space the child takes (0: none) |
| `flexShrink` | number | How much it gives back when there isn't enough space |
| `flexBasis` | number, `"N%"`, `"auto"` | Its size along the main axis before growing and shrinking. In a column as high as its content a percentage is the height of what the child has, and a number is its height: `0` shows nothing of it there |
| `alignSelf` | the values of `alignItems`, and `"auto"` | Replaces the `alignItems` of the parent for this child |
| `margin` | one to four numbers | Space around the element, written as `padding` |
| `marginTop`, `marginRight`, `marginBottom`, `marginLeft` | number, % | One side |

## Box

An element that has no `paint()` of its own is drawn by nidium from these styles, without a 2D context.

| Style | Values | |
|---|---|---|
| `backgroundColor` | color | Fills the box. Without it the element is transparent |
| `borderColor`, `borderWidth` | color, number | The border: both are needed |
| `radius` | number | Rounded corners of the background and of the border |
| `shadowColor`, `shadowBlur` | color, number | The shadow of the background: both are needed, and a `backgroundColor` |
| `shadowOffsetX`, `shadowOffsetY` | number | Where the shadow is, from the box |
| `boxShadow` | shadows, `"none"` | Any number of shadows, as in CSS: `"0 2px 4px rgba(0, 0, 0, 0.4), inset 0 1px 0 white"`. See below. It replaces `shadowColor` and `shadowBlur` |
| `backdropFilter` | filter functions, `"none"`, a `BackgroundEffect` | What the window shows under the element, filtered, behind what the element paints: `"blur(20px) saturate(140%)"`, in the corners of its `radius`. See below |
| `opacity` | 0 to 1 | Applied to the element and its children when the window is composed |
| `overflow` | boolean | `false` clips the children to the box of the element. The default is `true` |
| `coating` | number | A margin around the canvas of the element where it can draw too (a shadow, a glow), without changing its size |
| `cursor` | `"default"`, `"pointer"`, `"text"`, `"grabbing"`, `"col-resize"`, `"none"` | The mouse cursor over the element. Also `"arrow"`, `"beam"`, `"drag"` and `"hidden"` |
| `nativePaint` | boolean | `false`: the box is painted by the JavaScript of the framework (`Elements.Element.paint()`) instead of nidium, as for an element with its own `paint()` |

Colors are strings: a name (`"white"`), `"#rgb"`, `"#rrggbb"`, `"rgb(r, g, b)"`, `"rgba(r, g, b, a)"`, or `"hsl(h, s, l)"` and `"hsla(h, s, l, a)"` with plain numbers (no percentages).

### Several shadows

`boxShadow` takes the shadows of CSS, separated by commas: how far it is (`x y`), `blur`, `spread`, a color, and `inset` for a shadow inside the box. The first one is above the others. A light edge and a dark one inside a box, a sharp shadow and a soft one under it, make the relief of a button:

```js
key: {
    backgroundColor: "#4a5361", radius: 3,
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.5), 0 4px 6px rgba(0, 0, 0, 0.3), inset 0 1px 1px rgba(255, 255, 255, 0.6), inset 0 -2px 3px rgba(0, 0, 0, 0.4)"
}
```

- It needs no `backgroundColor`. The border stays around the box, over the shadows.
- What draws it is made once for the elements that have the same text and the same box. A script that changes the shadows of many elements at each frame can give them a list instead of a text, the same one to the elements that look the same: `element.style.boxShadow = [{ x: 0, y: 1, blur: 2, color: "black" }]`. Give another list to change them: a change inside it isn't seen.

### What is behind an element

`backdropFilter` makes glass of an element: whatever is under it in the window is blurred, or gets other colors, and the element paints over that (a translucent `backgroundColor`, its children).

```js
panel: {
    backgroundColor: "rgba(20, 20, 30, 0.4)",
    radius: 16,
    backdropFilter: "blur(20px) saturate(140%)"
}
```

- The functions are the ones of CSS: `blur()`, `brightness()`, `contrast()`, `saturate()`, `grayscale()`, `sepia()`, `hue-rotate()`, `invert()`, `opacity()`. A text that isn't made of them is reported on the console and filters nothing.
- The classes `backdrop-blur-xs`, `-sm`, `-md`, `-lg`, `-xl`, `-2xl`, `-3xl`, `backdrop-blur-[10px]` and `backdrop-blur-none` set it.
- It follows the element when it's moved, scaled or rotated, and costs nothing while what is under it doesn't change: the filtered picture is kept. Something that moves under it at each frame makes it again at each frame.
- For a shader, or corners that aren't the ones of the element, give it a [`BackgroundEffect`](../../../apps/native/canvas.md#background-effects-blur-filters-shaders), which is also what `element.backgroundEffect` takes.

## Text

These styles are inherited: a text takes them from the closest parent that sets them, so one class on a container styles all the text inside. Text nodes have no width of their own: they take the one their parent gives them and break their lines in it.

| Style | Values | |
|---|---|---|
| `color` | color | Color of the text. Black by default |
| `fontFamily` | string | A font of the application or of the system (`"Georgia"`, `"Segoe UI"`, `"Menlo"`), or a list tried in order (`"Inter, Segoe UI, sans-serif"`). `serif`, `sans-serif` and `monospace` are the ones of the system |
| `fontSize` | number | In pixels. 15 by default |
| `fontWeight` | 100 to 900, `"normal"`, `"bold"` | The face of the family closest to the weight (300 is Segoe UI Light, 700 its bold). A family without a bold face is thickened from 600 |
| `fontStyle` | `"normal"`, `"italic"`, `"bold"`, `"bold italic"` | `"italic"` uses the italic face of the family, or slants the regular one when there is none. `"bold"` is the weight 700 |
| `lineHeight` | number | Height of each line of text. 20 by default: set it with `fontSize` |
| `textAlign` | `"left"`, `"center"`, `"right"` | Each line in the width of the text |

A `paint()` draws with the same fonts on its 2D context: `ctx.fontFamily`, `ctx.fontSize`, `ctx.fontWeight` and `ctx.fontStyle`, or all at once with `ctx.font = "italic 300 24px Georgia, serif"`.

For text with several styles in a paragraph, columns, text around shapes, selection and editing, see [Rich text](rich-text.md).

## Scrolling

| Style | Values | |
|---|---|---|
| `scrollable` | boolean | The content of the element scrolls on both axes when it is bigger than the element |
| `scrollableX`, `scrollableY` | boolean | One axis. `scroll` events are only sent to elements with `scrollableY` |
| `scrollLeft`, `scrollTop` | number | How far the content is scrolled |
| `allowNegativeScroll` | boolean | Lets `scrollLeft` and `scrollTop` go under 0 |

### What a finger scrolls

On a touch screen, a finger that moves over something that scrolls scrolls it, and what it pressed is let go. An element that is dragged says so with `touchAction`, as in CSS:

| Value | A finger that comes down on the element |
|---|---|
| `"auto"` | Scrolls what is around, if anything does (the default) |
| `"none"` | Scrolls nothing: every move is a drag (a knob, a map, a curve) |
| `"pan-y"` | Scrolls up and down, and drags sideways (a slider, a carousel) |
| `"pan-x"` | Scrolls sideways, and drags up and down |

What an element and its parents say is put together, up to the first one that scrolls. `touchAction` is also a property of an element or of a `Canvas`. The controls of the UI kit that are dragged already have it.

## Transformations

Applied when the window is composed: nothing is laid out again, so they are the cheapest way to animate an element. The children follow their parent, and the mouse hits the transformed shape.

| Style | Values | |
|---|---|---|
| `scale` | number | Both axes. 1 by default |
| `scaleX`, `scaleY` | number | One axis |
| `rotate` | degrees | Clockwise |
| `translateX`, `translateY` | number | Pixels |
| `originX`, `originY` | 0 to 1 | The point the element is scaled and rotated around, as a fraction of its size. 0.5 by default: its center |

A rotated parent doesn't clip its children; a scaled or moved one does.

## What isn't a style

- `id` and `class` are attributes.
- `pointerEvents` is a property of the element (`element.pointerEvents = false` lets the mouse through to what is under it).
- The props of the components of the [UI kit](ui-kit.md) (`variant`, `size`, `value`...) are attributes of their tags, not styles; a style name can't be the name of a prop.
