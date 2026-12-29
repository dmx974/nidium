# Animation

`Animate()` animates what a function sets. The function says where things end, as it would without an animation, and nidium goes there:

```js
/* Jumps */
panel.left = 200;

/* Slides there in 300 ms */
Animate(300, () => { panel.left = 200; });
```

The function runs once, at once. What it sets is recorded, with where it was, and each frame then has the value of its time. It's a global of every application, with the framework, with `dom="none"` and in a standard application.

| | Canvases and elements | Your own objects |
|---|---|---|
| For example | `panel.left`, `element.style.backgroundColor` | `player.x` |
| In the function | the canvas or the element itself | the argument: the object is given after the function |
| What is animated | the lists below | any number, `"10px"`, `#rrggbb` and `rgb()` colors |
| What is read | the end at once, but for the styles that are not native | the value of the frame |

```js
Animate(300, () => { card.style.radius = 20; });
Animate(300, (p) => { p.x = 200; }, player);

/* A number alone, given at each frame */
Animate.value(0, 1250, 800, (value) => { total.text = `${Math.round(value)} €`; });
```

## What is animated

What a **canvas** has, an element included (`element.left` and `element.style.left` are the same), is native: no JavaScript runs at the frames.

- `translateX`, `translateY`, `scale`, `scaleX`, `scaleY`, `rotate`, `originX`, `originY`, `opacity`, `scrollLeft`, `scrollTop`: nothing is laid out again
- `left`, `top`, `right`, `bottom`, `width`, `height` with their `min` and `max`, the margins, the paddings and the gaps: these are laid out at each frame. Give what moves `position = "absolute"`, or move it with `translateX` and `translateY`

The **styles of an element** that a canvas doesn't have are animated by a little JavaScript: `backgroundColor`, `borderColor`, `shadowColor` and `color` (any color nidium reads, names and `hsl()` included), `radius`, `borderWidth`, `shadowBlur`, `shadowOffsetX`, `shadowOffsetY`, `fontSize` and `lineHeight`. A class that is set in the function (`element.processClasses("wide")`) is animated as what it sets is.

Anything else is set at once: a text, `cursor`, `boxShadow`, a size that wasn't set before, points that become a percentage. So is the style of an element that isn't in the window yet. The styles of a standard application (`dom="standard"`) are not animated by `Animate()`.

## What is read

A canvas has its end for the code, and only what shows is in between. `panel.left += 10` always adds 10 to where it goes.

```js
Animate(300, () => { panel.left = 100; });
panel.left;         /* 100 */
panel.layoutLeft;   /* where it was at the last frame */
```

The styles that aren't native and your own objects have the value of the frame.

## Easings

After the duration, or as the `ease` option:

```js
Animate(400, Animate.ease.outBack, () => { panel.top = 200; });
```

- `linear`, `in`, `out`, `inOut` (the default)
- `inQuad`, `outQuad`, `inOutQuad`, and the same for `Cubic`, `Quart`, `Quint`, `Sine`, `Expo`, `Circ`, `Elastic`, `Back` and `Bounce`
- `Animate.bezier(x1, y1, x2, y2)`, which is `cubic-bezier()` of CSS, and `Animate.steps(n)`
- `Animate.spring({ stiffness, damping })`: no duration of its own, and it keeps the speed of what it takes over. It's for what the user drags or changes their mind about
- your own function, from 0 to 1

## Options

An object in the place of the duration:

```js
const pulse = Animate({ duration: 800, loop: true, reverse: true }, () => { panel.opacity = 0.3; });

rows.forEach((row, i) => Animate({ duration: 250, delay: i * 40 }, () => { row.opacity = 1; }));
```

`duration` is the time of one way, `delay` is in milliseconds, `loop` a number of times or `true`, `reverse` comes back each time (it then ends where it started), `speed` is 1.

## Waiting, stopping

`Animate()` returns the animation: `finished` (a promise: `true` at its end, `false` when it was stopped or when others took all it had), `playing`, `duration`, `pause()`, `resume()`, `stop()` (stays where it is) and `finish()` (goes to its end).

```js
await Animate(200, () => { panel.opacity = 0; }).finished;
panel.removeFromParent();
```

There is nothing to stop before another one: for each property the last animation wins, from what shows. What is set outside of a function takes over too, and so does the user who scrolls.

## Pitfalls

- Only what is set while the function runs is animated: not what it does after an `await`, nor what a reactive state changes in the elements, which comes after.
- `loop: true` keeps the window drawn at each frame: stop it when it's hidden.
- Only the object itself is watched: for `player.position.x`, give `player.position`.

## From setAnimation()

`setAnimation()`, `Easing` and `require("AnimationBlock")` are gone (December 2026).

| Before | Now |
|---|---|
| `setAnimation((o) => { o.left = 9; }, 300, Easing.Cubic.Out, el)` | `Animate(300, Animate.ease.outCubic, () => { el.left = 9; })` |
| `Easing.Exponential.In`, `Easing.Sinusoidal.InOut`, `Easing.Quartic.Out` | `Animate.ease.inExpo`, `inOutSine`, `outQuart` |
| `anim.onFinish = fn` | `anim.finished.then((finished) => finished && fn())` |
| `anim.cancel()` | `anim.stop()`, or nothing: the next one takes over |
| a function returned by the function | `await anim.finished`, then the next one |
