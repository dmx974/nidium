# MERIDIAN EXCHANGE // 3D trading floor

A market of 1024 tickers, simulated 20 times per second, shown as three desks in one space. Full window
(1600x900, resizable). The camera, the HDR frame and the glass UI are the ones of Helios Command: the scripts of
`../command-3d` are loaded by the NML (`<access>../command-3d</access>`).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --station=globe` — book, tape, globe, floor
- `nidium index.nml --selftest` — drags, zooms, resizes and clicks through the floor; prints what happened
- `nidium index.nml --no-msaa` — WebGL 2 without multisampling
- `nidium index.nml --webgl1` — Use a WebGL 1 context

Drag to orbit, wheel to zoom, keys 1 to 4 or the bar to fly to a desk. Click a tile of the sphere to put its
ticker in focus (the book and the candles become its own), click a candle to read it.

## The desks

- **01 DEPTH** (`book.js`): the order book as a landscape. Across, the prices: bids on the left, asks on the
  right. Away from the viewer, the last 8 seconds. Up, the depth: what has to be traded to move the price that
  far. The price runs in the valley; a wall of orders is a cliff, and a bright ridge that stays in place while
  time flows, until the price comes and eats it. The history is a 128x160 float texture, the mesh only has cell
  numbers and is displaced in the vertex shader, shifted between two ticks so the flow is continuous. The front is
  the classic depth chart, with the size of each level as bars under it.
- **02 CANDLES** (`candles.js`): 73 candles as blocks of glass (body, wick, volume), mirrored in the floor, with
  two moving averages and the line of the last price. One unit cube is drawn 73 times per kind of box: each instance
  reads the 8 numbers of its candle from a buffer written at each tick. A new candle every 1.2 s: the row slides.
- **03 HEAT MAP** (`sphere.js`): the 1024 tickers as hexagonal tiles on a sphere, grouped in 12 sectors around the
  vertices of an icosahedron. Color: the change of the day. Height: how much it trades. Size: the capitalization.
  A tile flashes when it prints; a piece of news sends a wave around the sphere from its ticker. One prism of 54
  vertices drawn 1024 times: an instance has its place and size, and 4 numbers written at each tick.
- **04 FLOOR**: the three of them. Click a desk to fly there.

## The UI (`desk.js`)

- **News** fly in: each one is a glass card (a 2D canvas whose shader blurs the scene under it) that starts at its
  ticker on the sphere, small and tilted, and lands on the stack with a spring; the others move down. All of it
  is `translateX`, `translateY`, `scale` and `rotate` of the canvases. A strong piece of news about one company
  turns the desks to it.
- **The tape** under the top bar is one long canvas painted twice a second and moved by its `translateX`.
- Glass panels (instrument, order ladder / time & sales / movers / sectors, market gauges), cards tied to the
  scene by leader lines (the walls of the book, the live candle, the movers on the sphere), labels and reticles
  drawn with `Path2D` on the overlay.

## The market (`sim.js`)

Each ticker follows a market factor, the factor of its sector and its own noise. The ticker in focus has more: the
resting size of every price level (less near the touch, more on round prices), walls that appear, hold the price
and are eaten, prints, and candles. Nothing there draws. What happens is said on the bus of Helios Command
(`Helios.on(type, fn)`, `../command-3d/bus.js`):

| event | fields |
|---|---|
| `news` | `sym`, `ticker`, `sector`, `wide` (a whole sector), `impact` (-0.07 to 0.07), `text` |
| `trade` | `side` (`"buy"`, `"sell"`), `size`, `price`: the large prints only |
| `wall`, `wall:break` | `side` (`"bid"`, `"ask"`), `price`, `size` |
| `candle` | `up`, `open`, `close`, `volume`: every 1.2 s |
| `focus` | `sym`, `sector`, `price` |
| `station:depart`, `station:arrive`, `click`, `select`, `hover`, `zoom`, `boot` | as in Helios Command |

`Helios.market` is the market, `Helios.flyTo(id)` flies the camera.

## Notes

- 165 fps (the refresh rate of the display) on an RTX 4090 at 1600x900 when the GPU isn't shared; the JS of a
  frame takes 0.9 ms (the market, the uploads of the book and of the instances, the panels).
- Like Helios Command, this is WebGL 2 (float textures, 4 samples, see its README), with instances for the tiles
  and the candles (`GX.drawInstanced()`); the book is a float texture read by the vertex shader. On WebGL 1
  (`--webgl1`) the instances are the ones of `ANGLE_instanced_arrays`.
