# Audio

The audio of nidium is a graph of nodes, run on a thread of its own: sources (files, video, JS) go through
processors (gain, delay, reverb, JS) to the output. The JS of the custom nodes runs on that thread too, in a JS
context of its own, so the sound doesn't stop when the main thread is busy. The audio is in the frontend only.

## The context

```javascript
const dsp = Audio.getContext(bufferSize, channels, sampleRate);   // all optional
```

| argument | values | default |
|---|---|---|
| `bufferSize` | 0, or 128, 256, 512, 1024, 2048, 4096, 8192, 16384 samples | 0: chosen for the system (512 on Windows) |
| `channels` | 1 to 32 | 2 |
| `sampleRate` | 22050 to 96000 | 44100 |

There is one context: `getContext()` with other values replaces it (its nodes stop working), with the same ones it
returns it. The context has `bufferSize`, `channels`, `sampleRate`, `volume` (read and write), `latency` and
`underruns`.

## Nodes and wires

```javascript
const src = dsp.createNode("source", 0, 2);           // inputs, outputs
const gain = dsp.createNode("gain", 2, 2);
const out = dsp.createNode("target", 2, 0);           // the output, one per context

dsp.connect(src.output[0], gain.input[0]);
dsp.connect(src.output[1], gain.input[1]);
dsp.connect(gain.output[0], out.input[0]);
dsp.connect(gain.output[1], out.input[1]);

gain.set("gain", 0.5);
src.addEventListener("ready", () => src.play());
src.open("music.ogg");
```

| type | what it does | parameters (`set()`) |
|---|---|---|
| `source` | plays a file or a stream: `open()`, `play()`, `pause()`, `stop()`, `position`, `duration`, `metadata` | |
| `custom-source` | generates samples in JS, `play()`, `pause()`, `stop()` | yours |
| `custom` | processes samples in JS | yours |
| `gain` | multiplies | `gain` |
| `delay` | an echo | `delay` (ms), `wet`, `feedback` |
| `reverb`, `stereo-enhancer` | | `width` for the second one |
| `target` | the output | |

A node is processed once per buffer, after all its connected inputs. A wire back to an earlier node (a feedback
loop) gives the buffer of the round before: the loop works, with a delay of one buffer (as the `DelayNode` of the Web
Audio API), so put a `gain` under 1 in it or it grows for ever:

```javascript
dsp.connect(src.output[0], echo.input[0]);
dsp.connect(echo.output[0], out.input[0]);
dsp.connect(echo.output[0], fade.input[0]);           // fade: a gain of 0.5
dsp.connect(fade.output[0], echo.input[0]);           // back: one buffer later
```

A delay shorter than one buffer (a comb filter, a flanger) is done inside a custom node. The sound of a video is a source node too:
`video.getAudioNode()`.

Formats: MP3, AAC, Vorbis, Opus, FLAC, WAV and PCM, AC-3 and WMA, in MP3, Ogg, Matroska/WebM, MP4/MOV, WAV, FLAC,
AVI and ASF files.

## Custom nodes

The functions given to a custom node run on the audio thread. They are copied there as source code: they can't
see the variables of the script that gives them.

```javascript
const synth = dsp.createNode("custom-source", 0, 2);

synth.set({ freq: 220, sampleRate: dsp.sampleRate });      // given to the audio thread
synth.assignInit(function (scope) {                         // once, before the first buffer
    this.phase = 0;                                         // "this" keeps its properties between the calls
});
synth.assignSetter(function (key, value, scope) {           // after each set()
    if (key == "freq") this.send({ freq: value });          // to the main thread
});
synth.assignProcessor(function (frames, scope) {            // once per buffer
    const f = this.get("freq"), sr = this.get("sampleRate");
    for (let i = 0; i < frames.size; i++) {
        this.phase = (this.phase + f / sr) % 1;
        frames.data[0][i] = frames.data[1][i] = Math.sin(this.phase * 2 * Math.PI) * 0.1;
    }
});
synth.addEventListener("message", (ev) => console.log(ev.data));
synth.play();
```

`frames.data` has a `Float32Array` per channel, `frames.size` samples each. A `custom` node reads its inputs there
and writes its outputs in place. `this.send()` takes anything a structured clone copies. `dsp.run(fn)` runs a
function on the audio thread.

Each call copies the buffers into new arrays: a few custom nodes that do a lot cost less than many small ones.

## Latency

The latency is the time between a sample computed by the graph and the moment it's heard: what the graph keeps
ready for the output, and the latency of the system. `dsp.latency` gives it in seconds, and `dsp.underruns` counts
the times the output had to play silence because the graph was late (a click): that happens when the nodes need
more time than the duration of a buffer.

On Windows the output is WASAPI in shared mode: it reads a period of its mixer (10 ms) at once, and has a latency
of about 22 ms of its own. The graph keeps a period and a buffer ready. Measured at 48 kHz:

| `bufferSize` | latency | time for the graph per buffer |
|---|---|---|
| 128 | 35 ms | 2.7 ms |
| 256 | 37 ms | 5.3 ms |
| 512 (default) | 43 ms | 10.7 ms |
| 1024 | 53 ms | 21.3 ms |

Below 256 the latency hardly changes, and the JS of the nodes runs every few milliseconds: with JS that does
2 ms of work per buffer, 128 samples gave 60 gaps in 5 seconds, 256 none. 256 is the right size for an
instrument played live, 512 or more for music that plays by itself. The sample rate doesn't have to be the one of
the device: WASAPI converts.

The demo `demos/basics/audio-graph` is a synthesizer, a filter and an analyser written as custom nodes, with the
spectrum drawn live.
