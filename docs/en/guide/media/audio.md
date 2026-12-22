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
| `sampleRate` | 22050 to 96000 | the rate of the device (its mixer on Windows: 48000 usually), else 44100 |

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
| `sound-engine` | the procedural sounds of [`Sound`](sound.md), which makes and drives it | |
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

A delay shorter than one buffer inside a loop (a comb filter) is done inside a custom node, or with the `flanger` node. The sound of a video is a source node too:
`video.getAudioNode()`.

Formats: MP3, AAC, Vorbis, Opus, FLAC, WAV and PCM, AC-3 and WMA, in MP3, Ogg, Matroska/WebM, MP4/MOV, WAV, FLAC,
AVI and ASF files.

## Native DSP nodes

Effects and analysers written in C++ for the audio thread: they allocate nothing while they run, their parameters
glide sample by sample, and their automation is sample accurate. Create them like the other nodes:

```javascript
const eq = dsp.createNode("eq", 2, 2);                 // stereo in, stereo out
eq.set({ "b3.on": 1, "b3.type": "bell", "b3.freq": 1000, "b3.gain": 6, "b3.q": 1.2 });

const comp = dsp.createNode("compressor", 4, 2);       // 2 inputs + 2 of sidechain
comp.set({ threshold: -24, ratio: 4, attack: 5, release: 120 });
console.log(comp.meter("reduction"));                  // dB, measured by the audio thread
```

| type | channels (in, out) | parameters (`set()`) | meters |
|---|---|---|---|
| `eq` | n, n (1 to 8) | 8 bands `b0` to `b7`: `.type`, `.freq`, `.q`, `.gain` (dB), `.on`; `output` (dB) | |
| `filter` (`svf`, `biquad`) | n, n | `type`, `freq`, `q`, `gain` (dB), `slope` (1: 12 dB/octave, 2: 24), `mix` | |
| `ladder` | n, n | `freq`, `resonance` (0 to 1, self-oscillates at 1), `drive`, `mix` | |
| `compressor` | n, n or 2n, n | `threshold` (dB), `ratio`, `attack`, `release` (ms), `knee` (dB), `makeup` (dB), `lookahead` (ms, up to 20), `sidechain`, `mix` | `reduction` |
| `limiter` | n, n or 2n, n | `threshold` (the ceiling, dB), `release` (ms), `lookahead` (ms), `makeup` (dB), `truePeak` (1: detects the true peak), `mix` | `reduction`, `truePeak` (dBTP of the output) |
| `chorus`, `flanger`, `ensemble` | n, n | `rate` (Hz), `depth`, `delay` (ms), `voices` (1 to 4), `feedback`, `spread`, `mix` | |
| `phaser` | n, n | `rate` (Hz), `depth`, `freq` (Hz), `stages` (2 to 12), `feedback`, `spread`, `mix` | |
| `fdn-reverb` | 1 or 2, 2 | `decay` (RT60, s), `size` (0 to 1), `damping` (Hz), `predelay` (ms), `diffusion`, `modulation`, `width`, `mix` | |
| `convolver` | n, n or 1, 2 | `mix`, `gain` (dB); the impulse: `setImpulse()` | |
| `analyser` | n, n | | `peak`, `rms`, `peakL`, `peakR` (dBFS), `truePeak` (dBTP), `lufsM`, `lufsS`, `lufsI`, `correlation` |
| `stereo-delay` | 1 or 2, same | `time` (ms, up to 4000), `feedback`, `pingpong` (0 to 1), `tone` (Hz), `lowcut` (Hz), `mix` | |
| `tape-delay` | n, n | `time` (ms, up to 2000), `feedback` (up to 1.2), `wow`, `flutter`, `drive`, `tone`, `lowcut` (Hz), `spread`, `mix` | |
| `saturator` | n, n | `drive` (dB), `shape`, `bias`, `output` (dB), `mix`, `oversample` (1, 2, 4, 8) | `latency` |
| `bitcrusher` | n, n | `bits` (1 to 24, fractions too), `rate` (Hz), `dither` (0 to 1), `mix` | |
| `clip` | 0, n | `play` (0 or 1), `loop`, `position` (s), `speed` (0 to 16), `gain` (dB); the samples: `setSamples()` | `playing`, `position` (s) |

Filter types (`type`, `bN.type`): `"lowpass"`, `"highpass"`, `"bandpass"`, `"notch"`, `"peak"`, `"allpass"`, `"bell"`,
`"lowshelf"`, `"highshelf"` (or their number, 0 to 8). The filters are the state variable filter of Andrew Simper
(trapezoidal, zero delay feedback): stable however fast their frequency moves.

Every node also has the parameter `bypass` (1: its input goes through untouched) and the meter `cpu`, the time it
takes per block in microseconds. `node.params()` lists the parameters (`name`, `min`, `max`, `default`, `value`),
`node.meters` gives all the meters at once.

`stereo-delay` with `pingpong` at 1 sends the input, summed, to the left and each repeat to the other side; the
repeats go through `lowcut` and `tone` (one pole filters) in the loop, and a change of `time` glides (50 ms), as a
tape would. (`"delay"` is the older delay node, without these.) `tape-delay` moves its time like a tape: `wow` (a
slow drift, ±2.5 ms at 1) and `flutter` (6.5 Hz, ±0.2 ms at 1), with a saturation in the loop (`drive`): the
repeats darken and stay bounded, even with `feedback` over 1.

`saturator` shapes (`shape`): `"soft"` (tanh), `"tube"` (asymmetric: even harmonics), `"tape"` (atan), `"hard"`
(clip), `"fold"` (sine folder); `bias` adds even harmonics to any of them, and a DC blocker removes what it leaves.
It runs at `oversample` times the sample rate (4 by default) with half-band filters of about 80 dB, so the
harmonics over the Nyquist frequency don't fold back: a 5 kHz sine at +12 dB of `"soft"` gives an alias of its 7th
harmonic at -43 dB under the fundamental without oversampling, under -135 dB with it. The dry signal is mixed at
the high rate, so `mix` doesn't comb filter, and everything is late by the `latency` meter (samples): 31 at 2x,
36.5 at 4x, 39.25 at 8x, 0 at 1x. The graph doesn't compensate it: delay the parallel paths by as much.

`bitcrusher` holds a sample at `rate` Hz (no filter: the aliasing is the sound) quantized to `bits`, with a
triangular dither of `dither` steps.

The true peak (`truePeak` meters, the `truePeak` mode of the limiter) is the one of ITU-R BS.1770: the signal
oversampled 4 times (a FIR of 12 taps per phase), so the peaks between the samples count. A sine at a quarter of the
rate whose samples are at -3 dBFS reads 0 dBTP. With `truePeak: 1` the limiter keeps them under its ceiling, and
delays its output by 6 more samples.

A compressor or a limiter created with twice as many inputs as outputs reads its level on the second half
(`sidechain`: 1 by default then, 0 to use the signal itself). Its detector follows the loudest channel, so the
channels keep their balance.

### Automation

`set()` glides to the value in 20 ms (from the next block), but before the node processed its first block the
value is taken at once. The times are in seconds on `dsp.currentTime`, the time of the graph (the start of the next
block it computes):

```javascript
const t = dsp.currentTime + 0.05;                       // a little ahead: the graph is computed in advance
filter.setAt("freq", 200, t);                           // exactly at t
filter.rampTo("freq", 4000, t + 0.5);                   // linear, from now (or from a 4th argument) to t + 0.5
filter.cancel("freq");                                  // drops what wasn't applied yet
filter.get("freq");                                     // the last value given
```

An event falls on its sample: the block is cut there. The coefficients of the filters follow every 16 samples
(0.33 ms at 48 kHz), the gains and mixes every sample.

### Clips

A `clip` plays samples that are in memory: the tracks of an arrangement, the notes of a sampler. A `source` node has a
thread that decodes its file; a clip has nothing to wait for, so it starts exactly at the sample it's asked, and
hundreds of them cost what copying their samples costs.

```javascript
const kick = dsp.createNode("clip", 0, 2);              // no input, stereo out
kick.setSamples([left, right], 44100);                  // Float32Arrays, copied, and their rate (the one of the graph by default)
const again = dsp.createNode("clip", 0, 2);
again.setSamples(kick);                                 // the same samples, shared

const t = dsp.currentTime + 0.05;
kick.setAt("play", 1, t);                               // exactly at t
again.setAt("play", 1, t + 0.5);
kick.set("play", 0);                                    // stops in 3 ms, without a click
```

A clip that was stopped goes on from where it was, and one that ended starts again. `position` moves it, `loop` makes
its end its start, `speed` changes its speed and its pitch together (cubic interpolation, no filter: a clip played
much faster folds back what goes over the Nyquist frequency).

### Convolution

```javascript
const conv = dsp.createNode("convolver", 2, 2);
conv.setImpulse([left, right]);                         // Float32Arrays, or one for every channel
```

Two-level non-uniform partitioned overlap-save convolution, with zero latency added: the head uses partitions of one
block (for immediate output) and impulses longer than two tail periods split the rest into larger partitions whose FFT
work is spread evenly across the blocks of each period (5 to 11 times faster than uniform partitioning on a 3 s
impulse). The partitions are computed when `setImpulse()` is called (on the main thread), and the audio thread swaps
them in at its next block: the tail of what was already heard goes on through the new impulse, and the output of the
old one fades into the new one over that block. An impulse can be changed at every block (a filter moved by a knob)
without a click.

### Analyser

The analyser passes its input through. It keeps its last 32768 samples, and the main thread reads them without
locking anything:

```javascript
const an = dsp.createNode("analyser", 2, 2);
const spectrum = new Float32Array(2048);                 // 2048 bins: an FFT of 4096 samples
an.getSpectrum(spectrum, -1, 0.8);                       // dB, channel (-1: their mean), smoothing
const scope = new Float32Array(1024);
an.getScope(scope, 0, true);                             // the last samples, from a rising zero crossing
const { peak, rms, lufsM, lufsS, lufsI } = an.meters;
an.resetLoudness();                                      // the integrated loudness starts again
```

An application that shows the spectra of many tracks has them made by the threads of the graph, 200 times a second at
most, and only copies them at each frame (under a microsecond each, instead of 15 to 30):

```javascript
an.keepSpectrum(1024, -1, 0.8);                          // bins, channel, smoothing ; keepSpectrum(0) ends it
const bins = new Float32Array(1024);
an.getSpectrum(bins);                                    // the array alone, of that length: a copy of the last one
```

The spectrum uses a Blackman-Harris window and is scaled so that a sine of amplitude 1 reads 0 dB. The loudness
follows ITU-R BS.1770 (K weighting, momentary 400 ms, short term 3 s, integrated with its two gates).

### Cost

Measured per node at 44.1 kHz and 512 samples (11.6 ms per block), stereo, on one core of the test machine:

| type | µs per block | % of a block |
|---|---|---|
| `filter` | 5 | 0.04 |
| `analyser` (true peak included) | 18 | 0.15 |
| `compressor` | 13 | 0.11 |
| `limiter` (with `truePeak`) | 23 (38) | 0.2 (0.33) |
| `phaser` | 17 | 0.14 |
| `ladder` | 24 | 0.2 |
| `eq` (8 bands on) | 29 | 0.25 |
| `flanger` | 29 | 0.25 |
| `fdn-reverb` | 29 | 0.25 |
| `chorus` (2 voices) | 41 | 0.35 |
| `ensemble` | 69 | 0.6 |
| `convolver` (3 s stereo) | 224 | 1.9 |

At 48 kHz and 512 samples (10.7 ms): `bitcrusher` 5 µs, `stereo-delay` 11, `tape-delay` 31, `saturator` 4 (1x),
22 (2x), 44 (4x), 88 (8x).

`dsp.cpuLoad` is the time the whole graph takes per block over the duration of a block (averaged), `dsp.cpuPeak`
its peak.

### Several cores

A graph that has a lot to do is computed by several threads: once its nodes take a quarter of a block, a node runs
as soon as the ones it's wired to have, on whichever thread is free. There is nothing to ask for and nothing to
change, and the samples are the same, to the last bit. The functions of custom nodes always run on the audio thread,
one after the other.

| property | | meaning |
|---|---|---|
| `dsp.threads` | read only | the threads that computed the last block: 1 for a graph that is light |
| `dsp.maxThreads` | read/write | the most it can take. By default half of the threads of the processor, 8 at most; 1 is the audio thread alone, 0 gives the default back |
| `dsp.cpuWork` | read only | what the nodes took, all threads added, over the duration of a block: `cpuLoad` is what is left of it once it's shared |

What gains is what is side by side: tracks with their own effects, voices, buses. A chain of effects has its nodes one
after the other, and stays on one thread. 256 stereo tracks, each with a file, an `eq`, a `flanger` and an
`analyser`, in 16 groups with a `compressor` and an `fdn-reverb`, at 48 kHz and 512 samples (i7-13700KF):

| threads | time per block | of the 10.7 ms of a block |
|---|---|---|
| 1 | 13.1 ms | 122 %: the sound has gaps |
| 2 | 6.7 ms | 63 % |
| 4 | 3.5 ms | 33 % |
| 8 | 2.2 ms | 21 % |

`NIDIUM_AUDIO_THREADS=<n>` gives every block this many threads, whatever there is to do, to test and to compare.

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
function on the audio thread. `performance.now()` there is the clock of the main thread (the same `timeOrigin`), so
a time measured by a node compares with the ones of the application; it allocates nothing.

Each call copies the block into the arrays of the node: they are the same objects from one call to the next, so a
processor that keeps `frames.data[0]` to read it later reads the current block. Copy what you keep
(`this.last = frames.data[0].slice()`). An element of `frames.data` the processor replaces is replaced for that block
only: the next one has the arrays of the node again. A few custom nodes that do a lot cost less than many small ones.

### The DSP library

`require("DSP")` gives the blocks of an instrument or an effect written in JS (`src/Embed/lib/DSP.js`).
`DSP.inject(node)` puts the library in `scope.DSP` on the audio thread, at the rate of the context, before the
first block; `DSP.create(sampleRate)` gives the same one on the main thread (or offline: nidium-server requires
the file by its path), and the same calls give the same samples.

```javascript
const DSP = require("DSP");
const synth = dsp.createNode("custom-source", 0, 2);
DSP.inject(synth);
MIDI.open(0)?.connect(synth);
synth.assignProcessor(function (frames, scope) {
    const D = scope.DSP;
    if (!this.voices) {                                 // created once: nothing is allocated after
        this.voices = D.voices(8, () => {
            const v = { osc: D.osc("saw"), env: D.adsr(0.005, 0.3, 0.5, 0.4), lp: D.svf("lowpass", 2000, 1.2) };
            v.active = () => v.env.active;              // the voice sounds until its release ends
            return v;
        });
    }
    // frames.midi: see "MIDI input". Then for each sample: osc.next() * env.next(), through lp.next()...
});
```

| | |
|---|---|
| `osc(shape, freq)` | band limited (polyBLEP): `"sine"`, `"saw"`, `"square"` (`pw`), `"triangle"`; `next()`, `process(buf, n, add)` |
| `adsr(a, d, s, r)` | analog-like curves; `gate(on, velocity)`, `next()`, `apply(buf)`, `stage`, `active`. The release time is from the full level |
| `svf(type, freq, q, gain)` | the filter of the native `filter` node; `set(freq, q, gain)`, `next(x)`, `process(buf)` |
| `onePole(freq, highpass)` | `set(freq)`, `next(x)` |
| `delay(maxSeconds)` | `write(x)`, `read(samples)` (cubic between samples), `readMs(ms)`, `process(x, samples)` |
| `allpass(samples, g)`, `allpass1(coef)` | Schroeder all-pass (diffusion), first order all-pass (`setFreq()`, phasers) |
| `fft(n)` | `forward(re, im)`, `inverse(re, im)`, `real(input, re, im)`, `magnitudes()`, `window("hann" \| "blackman-harris")` |
| `voices(count, make)` | `noteOn(note, velocity)` gives a voice (free, else the oldest released, else the oldest: `stolen`), `noteOff(note)`, `active()` |
| `midi(data)` | `{ type: "noteon" \| "noteoff" \| "cc" \| "pitchbend"..., channel, note, velocity, controller, value, bend }` |
| `noise(seed)`, `smoother(ms)`, `mtof()`, `ftom()`, `dbToGain()`, `gainToDb()` | |

## MIDI input

```javascript
MIDI.inputs();                                          // [{ id: 0, name: "Keystation 49" }, ...]
const input = MIDI.open(0);                             // an id, a name, or "virtual"; null if it can't be opened
input.addEventListener("message", (ev) => {
    // ev.data: the bytes ([0x90, 60, 100]), ev.command (0x90), ev.channel (0 to 15),
    // ev.time: the time on dsp.currentTime, ev.timestamp: when it arrived (ms)
});
input.connect(synth);                                   // a "custom" or "custom-source" node
input.close();
```

A node connected to an input gets its messages in its processor, at the sample they fall on:

```javascript
synth.assignProcessor(function (frames, scope) {
    for (const m of frames.midi) {                      // { data, offset, time }, in order
        // m.offset: the sample of this block where the message plays
    }
    // frames.time: the time of the first sample of the block (dsp.currentTime)
});
```

A message plays a fixed delay after it arrived: one block and 10 ms by default (the device asks for the blocks by
bursts, the delay has to cover a burst), so the time between two notes is kept to the sample.
`input.connect(node, latency)` gives another delay, in seconds. `ev.time` of the events of the main thread is on the
same timeline: `node.setAt(name, value, ev.time + 0.02)` plays a parameter with a note.

The `"virtual"` input has no device: `input.inject([0x90, 60, 100][, timestamp])` gives it a message, as a device
would (any input takes `inject()`). Windows reads the inputs with winmm (any driver; SysEx isn't read). On macOS and
Linux, `MIDI.inputs()` is empty for now: CoreMIDI and ALSA will be added behind the same interface (`AV::MIDIInput`).

## Audio input

```javascript
Audio.inputs();          // [{ id, name, channels, sampleRate, isDefault }], the default device first, then
                         // "loopback" (Windows: what the default output plays) and "virtual"
const mic = dsp.createNode("input", 0, 2);              // a source: 0 inputs, 1 or 2 outputs
mic.open();                                             // "default", an id of Audio.inputs(), "loopback", "virtual..."
// -> { id, name, backend: "wasapi", sampleRate: 48000, channels: 1, period: 480, latency: 0.013 }
dsp.connect(mic.output[0], fx.input[0]);
dsp.connect(mic.output[1], fx.input[1]);
mic.set("gain", 6);                                     // dB, -60 to +24
mic.set("mode", 3);                                     // 0 stereo, 1 left, 2 right, 3 mono (the sum)
mic.meters.latency;                                     // ms, from the sound to the graph
mic.close();
```

`open()` throws if the device can't be opened, `device()` tells what plays (or `null`). A mono device gives its
channel to both outputs. A device is opened once, whatever the number of nodes that play it. Every parameter of the
DSP nodes works (`set`, `setAt`, `rampTo`); `bypass` gives silence.

The device has its own clock: 48 000 Hz for it isn't exactly 48 000 Hz for the output. The node reads the ring of
the device with a resampler (windowed sinc, 48 taps) whose ratio follows the two clocks: a loop keeps the frames
waiting in the ring at a target (a period of the device, a block and half a burst of the graph, plus 4 ms), within 0.5 % of the
nominal ratio. The same resampler converts the rate of the device (a microphone at 44.1 kHz in a graph at 48 kHz).
A sine through it keeps its level (within 0.05 dB) and the rest stays more than 80 dB under it.

| meter | |
|---|---|
| `latency` | ms, the latency of the device (its buffer and its period) and the target of the ring. Recording code subtracts it (plus `dsp.latency` for what was played meanwhile) |
| `drift` | ppm, the correction of the clocks (positive: the device runs fast) |
| `fill` | ms waiting in the ring (averaged) |
| `underruns` | the device was late: a block of silence, then the node waits for the target and fades in (5 ms) |
| `resyncs` | the ring was far over the target (the device paused): the node jumps to the target and fades in |
| `overruns`, `glitches` | frames the ring had no room for, discontinuities reported by the device |
| `rate` | of the device |

On Windows the devices are read with WASAPI (shared mode, the smallest period of the engine when the driver has it,
a thread with the "Pro Audio" priority), elsewhere with PortAudio. The graph runs while an input is open, even if
nothing else plays.

The `"virtual"` device has no hardware, for the tests: `mic.inject(samples[, channels = 1[, loop]])` gives it
samples (a `Float32Array`, interleaved), played once after what it had or in a loop, silence otherwise. Its clock is
a thread that delivers whole periods; options go after a colon: `"virtual:rate=44100,ppm=300,period=441,channels=1"`
(a device at 44.1 kHz whose clock is 300 ppm fast). See `tests/jsunittest/AV/AudioInput.js`.

## Latency

The latency is the time between a sample computed by the graph and the moment it's heard: what the graph keeps
ready for the output, and the latency of the system. `dsp.latency` gives it in seconds, and `dsp.underruns` counts
the times the output had to play silence because the graph was late (a click): that happens when the nodes need
more time than the duration of a buffer.

On Windows the output is WASAPI, driven by the events of the device, and the thread of the graph has the
"Pro Audio" priority of the system (MMCSS). Without a sample rate, `Audio.getContext()` takes the one of the mixer
of the system (48 kHz usually): with it, and a `bufferSize` under 512, the period of the mixer is lowered to the
block (Windows 10: 128 samples, 2.7 ms, instead of 10 ms). Another rate works too, converted by Windows, with the
10 ms period. Measured at 48 kHz (`dsp.latency`: what the graph keeps ready, plus what the device was given and
hasn't played yet, from its clock):

| `bufferSize` | period of the device | latency | time for the graph per buffer |
|---|---|---|---|
| 128 | 128 | 16 ms | 2.7 ms |
| 256 | 256 | 32 ms | 5.3 ms |
| 512 (default) | 480 | 51 ms | 10.7 ms |
| 1024 | 480 | 62 ms | 21.3 ms |

No gap in 20 s at 128 samples with a JS source, an equalizer, a compressor, a chorus, a reverb and an analyser while
the main thread fills the heap, nor with a JS node that takes 2 ms of the 2.7 ms of each block. 128 is the size for
an instrument played live, 512 or more for music that plays by itself.

The period of the mixer is the same for every application: the first one that lowers it chooses it, and the
others get that period (nidium too, when it's smaller than the default) or the default one. `dsp.output` tells what
the output is:

```javascript
dsp.output; // { backend: "wasapi", mode: "shared-low-latency", period: 128, buffer: 280, queue: 256,
            //   streamLatency: 0, measuredLatency: 0.0106, glitches: 0 }
```

`mode` is `"shared-low-latency"`, `"shared"` (the default period) or `"exclusive"`. `NIDIUM_AUDIO_EXCLUSIVE=1`
asks for the exclusive mode: the device is for nidium alone (the other applications are silent meanwhile), with its
smallest period (not tested yet: it would have silenced the machine of the tests). `NIDIUM_AUDIO_PORTAUDIO=1` uses PortAudio instead, as the other systems do (its latency is about
35 ms at any size).

The demo `demos/basics/audio-graph` is a synthesizer, a filter and an analyser written as custom nodes, with the
spectrum drawn live.
