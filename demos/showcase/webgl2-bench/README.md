# WebGL 2 bench

Three scenes that load the GPU in three different ways, through `canvas.getContext("webgl2")`:

1. **instances**: 1 000 000 cubes that spin and bob, drawn with one `drawElementsInstanced()` call (12 M triangles).
   The per-instance data is a `vec4` (center, phase) with `vertexAttribDivisor(2, 1)`. The animation runs in the vertex shader.
2. **mesh**: a terrain of 10 M triangles drawn with one `drawElements(..., UNSIGNED_INT)` call. A 2237 x 2237 grid needs
   32-bit indices (120 MB of them). There is no vertex buffer: the vertex shader builds the grid from `gl_VertexID`, and
   gets the height and the normal from animated noise.
3. **deferred**: deferred shading with 1000 point lights.
   - A G-buffer in 3 targets (RGBA8 albedo, RGBA16F normal, RGBA16F position), filled in one pass through `drawBuffers()`
     and `layout(location = N) out`, with 12 000 cubes and a floor.
   - Then 1000 animated lights, each one a cube around its sphere of influence (instanced, back faces). The fragment
     shader reads the G-buffer with `texelFetch()` and adds its light in an RGBA16F target (`EXT_color_buffer_float`).
   - Then a tone mapping pass on the canvas.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --scene=2 --seconds=10`
- `nidium index.nml --cycle --seconds=30` — each scene for 10 s, then quits

Keys: **1**, **2**, **3** change the scene, **space** pauses the animation. Options: `--instances=N`, `--triangles=N`, `--lights=N`, and `--ratio=N` for the pixels per point (the ones of the display by default: `--ratio=1` compares two machines on the same number of pixels).

Once per second the log and the panel give:
- the frames per second;
- the time of the JS of a frame. It includes the time the driver blocks a GL call when its queue is full, so a scene
  limited by the GPU shows it here too;
- the GPU time of the commands of the frame, from `EXT_disjoint_timer_query_webgl2`. The queries are read a few frames
  later, so the CPU never waits for them.

`NIDIUM_FRAME_TIMING=1` adds the timing of each step of the frames of nidium.

## Measures

Windows 10, RTX 4090 (driver 621.01), OpenGL 4.1 core, 1600 x 900 window, December 2026:

| scene | frames per second | GPU time of the scene | JS of a frame |
|---|---|---|---|
| 1 000 000 instanced cubes (12 M triangles) | 76 to 125 | 4.8 to 8.9 ms | 0.1 to 13 ms (waits for the GPU) |
| 10 M triangles, 32-bit indices | 152 to 165 | 1.3 to 1.7 ms | 0.2 to 1.4 ms |
| deferred, 3 targets, 1000 lights | 155 to 165 | 0.2 to 0.8 ms | 0.2 to 0.3 ms |

The JS time of scene 1 was the driver making the CPU wait when the GPU is late (other applications used the GPU
during these runs: the GPU time of the scene goes up at the same time), in `getQueryParameter(QUERY_RESULT_AVAILABLE)`
or in the first GL call of the frame. Since, nidium keeps at most 2 frames in flight and waits for the GPU before the
frame: it's the `wait` step of `NIDIUM_FRAME_TIMING=1`, and the JS of a frame stays under 0.5 ms
(`NIDIUM_NO_FRAME_FENCE=1` to compare). See the WebGL guide (`docs/en/guide/graphics/webgl.md`).

The display runs at 165 Hz, so scenes 2 and 3 run at the refresh rate. The frames of nidium itself take
0.2 to 0.4 ms (`draw` and `flush` of `NIDIUM_FRAME_TIMING`).
