# WebGL and WebGL 2

A `Canvas` gets a WebGL context with `getContext("webgl")`, and a WebGL 2 one with `getContext("webgl2")`:

```javascript
const canvas = new Canvas(800, 600);
document.canvas.add(canvas);

const gl = canvas.getContext("webgl2", { antialias: true });   // null where WebGL 2 isn't available
```

- WebGL 2 is available in the builds where WebGL runs on the OpenGL of the system (Windows, Linux, and macOS built
  with `-DNIDIUM_WEBGL_ANGLE=OFF`). In the default macOS build, WebGL runs on ANGLE (GLES 2 on Metal):
  `getContext("webgl2")` returns null there, so an application that wants both falls back to `"webgl"`.
- The context draws in a framebuffer of its own (4 samples with `antialias: true`, the default), resolved and composed
  with the rest of the window at each frame.
- Leave the viewport alone: the default is right. `gl.viewport()` takes CSS pixels, not device pixels.
- `getSupportedExtensions()` lists what the driver allows, among: `ANGLE_instanced_arrays`, `OES_vertex_array_object`,
  `WEBGL_draw_buffers`, `OES_texture_float`/`half_float` (and `_linear`), `EXT_color_buffer_float`,
  `EXT_disjoint_timer_query_webgl2`, `EXT_texture_filter_anisotropic`, `WEBGL_compressed_texture_s3tc`,
  `WEBGL_depth_texture`, `OES_standard_derivatives`... WebGL 2 already has most of the WebGL 1 ones in its core.
- `NIDIUM_WEBGL_SHADERS=1` prints the GLSL that the shaders are translated to (the names they declare get a `_u`
  prefix, and the uniform blocks a `_b` one, which the API hides).

`demos/showcase/webgl2-bench` uses instancing, 32-bit indices, `gl_VertexID`, multiple render targets, float targets
and timer queries.

## Where the CPU waits for the GPU

The GL calls of a frame don't run when JS makes them: the driver queues them, and the GPU runs them later, while the
CPU prepares the next frames. The queue has a limit, a few frames. When the GPU takes longer than a frame (a heavy
scene, or other applications using the GPU), the queue fills up, and the driver makes the CPU wait in **the next GL
call that has to submit commands**: often the first call of a frame (`bindFramebuffer()`, `clear()`), or a call that
reads something back (`getQueryParameter()`, `getError()`, `readPixels()`).

That wait is counted in the time of the JS of the frame, and in the `js` step of `NIDIUM_FRAME_TIMING=1`. A frame
whose JS takes 20 ms in a single cheap call is limited by the GPU, not by the JS. Measured with the instances scene
of the bench (Windows, RTX 4090):

| instances | GPU time of the scene | frames per second | JS of a frame | where it waits |
|---|---|---|---|---|
| 1 000 000 | 5 ms | 125 | 0.15 ms | nowhere |
| 4 000 000 | 18 to 20 ms | 40 | 22 to 25 ms | the first GL call of the frame (`bindFramebuffer()`), or `getQueryParameter()` with the timer queries |

Moving the wait elsewhere doesn't make the frames faster: draw less, or make the shaders cheaper. To know which,
measure the GPU time of a frame with `EXT_disjoint_timer_query_webgl2`, and read the queries a few frames later,
once they are available, as the bench does:

```javascript
const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
const pending = [];

function frame() {
    // the queries of the previous frames that are done; never wait for one
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = pending.shift();
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
            gpuMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        }
        gl.deleteQuery(q);
    }

    const q = pending.length < 8 ? gl.createQuery() : null;
    if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
    draw();
    if (q) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        pending.push(q);
    }
    requestAnimationFrame(frame);
}
```

Reading `QUERY_RESULT` without checking `QUERY_RESULT_AVAILABLE` first, `readPixels()`, `getError()` and `finish()`
make the CPU wait until the GPU has run everything before them: keep them out of the loop of the frames.

## Data that changes at each frame

Prefer computing in the shaders what can be computed there: an animation of a million instances costs nothing to
the CPU when the vertex shader moves them from a uniform (the time), and ~10 ms of JS per frame when JS writes their
positions.

When the data has to come from JS, create the buffer once with its full size and `DYNAMIC_DRAW`, then replace its
content with `bufferSubData()` at each frame:

```javascript
// once
const buffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);

// each frame
gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
```

Writing into a buffer that the GPU still reads for a previous frame could make the call wait for the GPU. The two
usual ways around it are orphaning (`bufferData(target, size, DYNAMIC_DRAW)` before `bufferSubData()`, the driver
gives a new storage and frees the old one once the GPU is done with it) and a ring of 2 or 3 buffers used in turn.
With the driver of NVIDIA on Windows, none of them is needed: the three ways take the same time (16 MB uploaded and
drawn per frame: 1.2 to 1.5 ms, no wait), the driver copies the data instead of waiting. Other drivers may wait; a
ring of 3 buffers is the way that never depends on the driver:

```javascript
const ring = [0, 1, 2].map(() => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    return b;
});

// each frame: the buffer of 3 frames ago, which the GPU is done with
const b = ring[frameNumber % 3];
gl.bindBuffer(gl.ARRAY_BUFFER, b);
gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);   // the attribute reads the buffer bound when it's set
```

Create the buffers (and the textures) once and reuse them, rather than creating and deleting one per frame.
