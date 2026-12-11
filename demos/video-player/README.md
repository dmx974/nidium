# Nidium Cinema — Native 4K GPU Video Player

Hardware-accelerated video player powered by Nidium's native FFmpeg 9.1 + D3D11VA / VideoToolbox zero-copy `Video` engine, the `<ui-video-player>` UIKit component, WASAPI/Audio DSP routing, and live WebGL 2 GPU color-grading shaders.

```sh
bin\nidium.exe demos\video-player\index.nml
```

## Features

- **Zero-copy 4K 40 Mbps hardware decoding** (HEVC 10-bit, H.264/AVC, AV1, HDR10 PQ BT.2020, VP9, Ogg/Vorbis)
- **Classic Nidium translucent bottom bar** with glowing `#c8f53b` progress scrubber, hover timecode preview, exact frame stepping (`prevFrame`/`nextFrame`), volume slider, loop toggle, and `HH:MM:SS` timecode
- **Live WebGL 2 GPU Shader & Color Grading pass** (`Native GPU`, `Cinema LUT`, `Film Noir`, `Vibrant`, `CRT Scan`, `Neon Edge` + Exposure / Contrast / Saturation sliders)
- **Open any local video file** (`O` / `Open File`) or **HTTP(S) stream URL**
- **Live Hardware Telemetry HUD** (`I`): decoder mode, resolution, bitrate, FPS, shown/dropped frames, and Nidium active `renderMs`
