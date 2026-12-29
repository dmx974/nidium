# WebGL and WebGL 2

Nidium has WebGL 1 and WebGL 2, as on the web (https://registry.khronos.org/webgl/specs/latest/). What a browser
documents about WebGL applies: this page is about what is specific to nidium.

- **macOS and Windows (`NIDIUM_WEBGL_ANGLE=ON`)**: drawn by ANGLE (GLES 2 / GLES 3 on Metal, or on Direct3D 11 with
  `NIDIUM_D3D12`, the default on Windows), with bindings generated from the
  Khronos Web IDL specifications.
- **Linux, and Windows with `-DNIDIUM_D3D12=OFF` (`NIDIUM_WEBGL_ANGLE=OFF`)**: drawn on the OpenGL of the system (OpenGL 4.1 / 3.3 core) with both
  WebGL 1 and WebGL 2 supported (`getContext("webgl")` and `getContext("webgl2")`).

## A context

A canvas gets a `WebGLRenderingContext` from `getContext("webgl")` and a `WebGL2RenderingContext` from
`getContext("webgl2")`: a `Canvas` of nidium, or a `<canvas>` of a standard application (what an NML file
is by default). A canvas has one context: asking for the other version gives `null`.

```javascript
// <application dom="none">: document.canvas is a canvas that fills the window
const canvas = new Canvas(400, 300);
document.canvas.add(canvas);

const gl = canvas.getContext("webgl2", { antialias: true });

gl.clearColor(0, 0, 0.2, 1);
gl.clear(gl.COLOR_BUFFER_BIT);
```

- `getContext("webgl", attributes)` takes the context attributes of the web, with the same defaults:
  `alpha` (true), `depth` (true: 24 bits), `stencil` (false; 8 bits when asked), `antialias` (true: 4 samples
  per pixel) and `premultipliedAlpha` (true). `getContextAttributes()` tells what the buffer has.
- `preserveDrawingBuffer` is where a `Canvas` of nidium and a `<canvas>` differ. A `Canvas` keeps what was
  drawn in it from one frame to the next (true by default). A `<canvas>` of a standard application is the
  one of the web (false by default): once a frame showed what was drawn, the application has an empty
  buffer again, and what it draws next is all the next frame shows. Either can ask for the other
  (`{ preserveDrawingBuffer: false }`, or `true`). While nothing is drawn the canvas keeps showing its last
  picture; `readPixels()` after a frame reads the empty buffer, as on the web.
- `canvas.toDataURL()` gives the drawing buffer as a PNG, and a 2D context draws it with
  `drawImage(canvas, ...)`: both read it with the CPU, and both read an empty buffer after a frame when it
  isn't preserved (do it in the callback that drew).
- Another size (the `width` or `height` of the canvas) gives another drawing buffer, empty. Nothing else
  changes, as in a browser: the viewport stays what it was, call `gl.viewport()`. A size the GPU can't have
  gives a smaller buffer: read `gl.drawingBufferWidth` and `gl.drawingBufferHeight`.
- Its size is the one of the bitmap of the canvas, in pixels (`gl.drawingBufferWidth`,
  `gl.drawingBufferHeight`): the `width` and `height` of a `<canvas>`, and the size of a `Canvas` of nidium,
  which has one pixel per point whatever the display has. Such a canvas is stretched to the pixels of the
  display; `getContext("webgl2", { pixelRatio: window.devicePixelRatio })` gives it as many pixels as the
  display has (any number from 0.125 to 8), for a sharp picture.
- Everything is in pixels of the drawing buffer, as on the web: `gl.viewport()`, `gl.scissor()`,
  `gl.getParameter(gl.VIEWPORT)`, `gl.readPixels()` and `gl_FragCoord`. With a `pixelRatio`, size the viewport
  and your textures with `gl.drawingBufferWidth` and `gl.drawingBufferHeight`, not with the size of the canvas.
- A canvas nothing was drawn in since the last frame costs nothing: the window isn't drawn again.

## The same picture on every display

A display has 1, 2 or 3 pixels per point. An application should show the same picture on all of them, only
sharper where there are more pixels. Ask for the pixels of the display, and keep in points whatever has a size
the eye sees:

```js
const gl = canvas.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });

function resize() {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;  // the pixels
    ratio = w / canvas.width;                                      // what the shaders call u_ratio
    gl.viewport(0, 0, w, h);
}
```

- **Viewport, scissor and the textures of the whole scene** have the size of the drawing buffer. The layout, the
  mouse, picking and the projection stay in points.
- **Points**: `gl_PointSize` is in pixels. Work it out and clamp it in points, then multiply it by the ratio.
- **Lines**: `gl.LINES` are one pixel wide whatever is asked, so half a point with a ratio of 2. Draw thin quads
  one point wide when the ratio is over 1. A line of a shader whose width comes from `fwidth()` takes
  `fwidth(x) * u_ratio`; an edge that `fwidth()` only smooths can stay as it is.
- **Grain and patterns** made from `gl_FragCoord`: `floor(gl_FragCoord.xy / u_ratio) + 0.5` keeps their size.
- **Blurs** (bloom, depth of field, ambient occlusion, haze, soft reflections): size their textures in points.
  They are as wide as before and cost the same, and nothing in them is sharp enough to need the pixels. What
  they read of the scene must cover all its pixels: reduce the scene to one pixel per point first (four
  bilinear reads, a quarter of a point apart each way). A blur read from a mipmap takes `log2(u_ratio)` levels more.
- **Antialiasing**: with 2 pixels per point, 2 samples a pixel smooth an edge at least as well as 4 did with one.

The drawing buffer of a display with 2 pixels per point has four times the pixels, so a heavy fragment shader costs
four times more. Lower the ratio for such a scene rather than its look: `Math.min(window.devicePixelRatio, 1.5)`.

`NIDIUM_DEVICE_PIXEL_RATIO=2 nidium index.nml` makes `window.devicePixelRatio` answer 2 on any machine. The canvases
that ask for it get twice the pixels each way, in the same window: take a picture with 1 and with 2, and compare
them.

## Arguments and errors

The methods take their arguments as Web IDL says, like a browser:

- An argument that is missing, or an object of the wrong class, throws a `TypeError` that names it:
  `WebGLRenderingContext.attachShader: argument 2 is not a WebGLShader`. `null` is only taken where WebGL says
  so (`bindBuffer(target, null)`).
- Numbers are converted, not checked: `gl.clear("16384")` clears.
- What WebGL refuses doesn't throw: `gl.getError()` gives it, as on the web.

`NIDIUM_WEBGL_DEBUG=1` in the environment writes each error when it's made, with the method and the reason:

```
WebGL: drawArrays: INVALID_OPERATION : Vertex buffer is not big enough for the draw call.
```

On the OpenGL of the system (Linux) the variable writes the errors nidium makes itself, with their
reason and without the method (`WebGL: INVALID_OPERATION : an attribute is enabled and has no buffer`), not the
ones of OpenGL. There a draw whose indices or vertices go past the end of their buffers isn't an error: nothing
is read out of the buffers, and what is drawn of these vertices isn't defined.

`NIDIUM_WEBGL_SHADERS=1` prints the GLSL that the shaders are translated to on OpenGL.

## Extensions

`gl.getSupportedExtensions()` lists them and `gl.getExtension(name)` enables one. As in WebGL, what an
extension adds isn't there until it's asked for: a float texture is refused before
`getExtension("OES_texture_float")`. On a Mac with Apple silicon:

`ANGLE_instanced_arrays`, `EXT_blend_minmax`, `EXT_clip_control`, `EXT_color_buffer_half_float`,
`EXT_depth_clamp`, `EXT_float_blend`, `EXT_frag_depth`, `EXT_polygon_offset_clamp`, `EXT_sRGB`,
`EXT_shader_texture_lod`, `EXT_texture_compression_bptc`, `EXT_texture_compression_rgtc`,
`EXT_texture_filter_anisotropic`, `EXT_texture_mirror_clamp_to_edge`, `KHR_parallel_shader_compile`,
`OES_element_index_uint`, `OES_fbo_render_mipmap`, `OES_standard_derivatives`, `OES_texture_float`,
`OES_texture_float_linear`, `OES_texture_half_float`, `OES_texture_half_float_linear`,
`OES_vertex_array_object`, `WEBGL_blend_func_extended`, `WEBGL_color_buffer_float`,
`WEBGL_compressed_texture_astc`, `WEBGL_compressed_texture_etc`, `WEBGL_compressed_texture_etc1`,
`WEBGL_compressed_texture_pvrtc`, `WEBGL_compressed_texture_s3tc`, `WEBGL_compressed_texture_s3tc_srgb`,
`WEBGL_debug_renderer_info`, `WEBGL_debug_shaders`, `WEBGL_depth_texture`, `WEBGL_draw_buffers`,
`WEBGL_lose_context`, `WEBGL_multi_draw`, `WEBGL_polygon_mode`.

## WebGL 2

`getContext("webgl2")` gives a context of WebGL 2: everything of WebGL 1, shaders in GLSL ES 3.00
(`#version 300 es`), and what the specification adds: vertex array objects, instances, uniform buffers, 3D
textures and arrays of textures, textures with a sized format and integers, several draw buffers, multisampled
renderbuffers and `blitFramebuffer()`, pixel buffers, samplers, queries, sync objects, transform feedback.

- `blitFramebuffer()` copies the colors of a framebuffer into the canvas when the canvas is antialiased too (the
  default), where a browser refuses: from any number of samples, scaled, flipped, into a part of it. The depth
  and the stencil only go into a canvas made with `antialias: false`.
- With multisampling, declare varyings `centroid` (`centroid out` / `centroid in`) on thin triangles and float
  targets to avoid extrapolation outside the triangle; declare per-instance/per-triangle IDs `flat`.
- What was an extension of WebGL 1 and is a part of WebGL 2 isn't an extension there: `getExtension()` gives
  `null` for `OES_vertex_array_object`, `ANGLE_instanced_arrays`, `WEBGL_draw_buffers`, `OES_texture_float`...
- What the GPU answers later is never known in the turn of the event loop that asked, as in a browser: the
  result of a query (`getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)`) and the state of a sync object
  are `false` and `UNSIGNALED` until a later turn. Ask again from a timer or at the next frame.
- `clientWaitSync()` never waits: its timeout must be 0 (`MAX_CLIENT_WAIT_TIMEOUT_WEBGL`), a wait would
  stop the application.
- `texImage3D()` and `texSubImage3D()` take the same pictures as `texImage2D()` (see below): the layers are one
  under the other in the picture.

`demos/showcase/webgl2-bench` uses instancing, 32-bit indices, `gl_VertexID`, multiple render targets, float targets
and timer queries.

## Pictures as textures

`gl.texImage2D()` and `gl.texSubImage2D()` take a typed array (in WebGL 2, also from an offset in it, or from
the buffer bound to `PIXEL_UNPACK_BUFFER`), or as a picture:

- an `Image`, or an `<img>` that is loaded
- a canvas with a 2D or a WebGL context (`Canvas`, `<canvas>`), as it is when the function is called
- a `<video>`: the picture it shows
- an `ImageData`, or any object with `data` (RGBA bytes, not premultiplied), `width` and `height`

`gl.pixelStorei()` has `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL`. They are about a typed
array as they are about a picture: a table of numbers uploaded while one of them is still set is turned
upside down, or has its first three components multiplied by the fourth. Set them back to `false` after the
upload that wanted them. In WebGL 2 they are refused (`INVALID_OPERATION`) for the array of a 3D texture and
for the pixels of a buffer. As in WebGL 1, a texture whose size isn't a power of two is only drawn with
`CLAMP_TO_EDGE` and without mipmaps.

## A context that is lost

On Windows every context is lost when the driver of the GPU is updated or crashes. Elsewhere nothing loses one but
the application itself, with the `WEBGL_lose_context` extension, which is how what an application does about it is
tested:

```js
const lose = gl.getExtension("WEBGL_lose_context");

canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();          // "I can make everything again"
    setTimeout(() => lose.restoreContext(), 1000);
});
canvas.addEventListener("webglcontextrestored", () => {
    // A new context : every buffer, texture, program and extension has to be made again
});
lose.loseContext();
```

As in a browser the context is lost at once and the events come later, `gl.isContextLost()` tells, and
the objects made before are the ones of no context anymore.

On the OpenGL of the system (Linux) a context is never lost and the extension isn't there:
`gl.getExtension("WEBGL_lose_context")` is `null`, check it before using it.

## Where the CPU waits for the GPU (OpenGL)

The GL calls of a frame don't run when JS makes them: the driver queues them, and the GPU runs them later, while the
CPU prepares the next frames. With OpenGL, nidium keeps at most 2 frames in flight: each frame presented is followed
by a fence, and the loop waits for the one of the frame before last before it reads the events of the system and runs
the next frame (`wait` step of `NIDIUM_FRAME_TIMING=1` and `document.getFrameRecords()`, disabled with
`NIDIUM_NO_FRAME_FENCE=1`).

| instances | GPU time of the scene | | frames per second | JS of a frame | wait | latency |
|---|---|---|---|---|---|---|
| 100 000 | 0.4 ms | fence | 165 | 0.25 ms | 0 | 1 ms |
| | | no fence | 161 to 165 | 0.2 ms | | 1 to 5 ms |
| 1 000 000 | 3.8 ms | fence | 122 to 165 | 0.2 to 0.4 ms | 0 to 8 ms | 4 to 16 ms |
| | | no fence | 165 | 0.25 ms to 2 ms | | 4 to 19 ms |
| 4 000 000 | 14.5 ms | fence | 45 to 57 | 0.3 ms | 16 to 18 ms | 33 to 47 ms |
| | | no fence | 31 to 43 | 7 to 25 ms | | 74 to 99 ms |

Prefer computing in the shaders what can be computed there. When data has to come from JS, allocate once with
`DYNAMIC_DRAW` and update with `bufferSubData()` (or a 3-buffer ring to avoid driver stalls). Keep `readPixels()`,
`getError()`, `finish()`, and synchronous `QUERY_RESULT` out of the render loop.

## What isn't there

- With ANGLE (macOS, Windows): `EXT_disjoint_timer_query` / `EXT_disjoint_timer_query_webgl2` and `OVR_multiview2` (available on
  the OpenGL of the system where supported by the driver).
- `toBlob()`, and anything but a PNG from `toDataURL()`.
