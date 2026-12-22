# Audio 2 — a DAW-grade engine

> [[Wheel|Default scrolling]] · Wheel down moves content up and the scrollbar thumb down. This works without component options.

See [[Architecture]] · [[MasterRoadmap]] · [[now]]. Status: phase 1 approved by the user on 2026-12-22 and under way, the phases after it to approve (design of 2026-12-10). Owner: opus-audio. The user-facing reference stays `docs/en/guide/media/audio.md`.

Goal (from the user): rebuild "a kind of Cubase" in nidium, with a UI at 165 fps and the lowest latency the hardware allows. This note decides the architecture, the numbers we promise, and the phases. Every phase ships, keeps the current API (`Audio.getContext`, the nodes, the custom nodes, `Sound.js`, the demos) and passes the AV tests.

## What exists today (December 2026)

- One graph thread (`Audio::queueThread`) runs all nodes, one block per round, in a topological order (`buildOrder()`), and writes into a ring that the device callback reads. The ring adds one device period plus one block of latency: 16 ms measured at 128 samples on WASAPI shared low-latency, 51 ms at 512.
- Native DSP nodes (`src/AV/dsp`): eq, filter, ladder, compressor, limiter (true peak), chorus, flanger, ensemble, phaser, fdn-reverb, convolver, analyser, stereo-delay, tape-delay, saturator, bitcrusher. Sample-accurate events through an SPSC ring per node, no allocation in `process()`.
- MIDI input (winmm), timestamped and delivered at the sample into custom nodes. WASAPI output (`WasapiOutput`, IAudioClient3, MMCSS), PortAudio elsewhere.
- JS custom nodes run synchronously in the graph, on the graph thread, in their own JS runtime: a GC slice of that runtime stalls the whole graph.
- The graph is locked and mutated in place by the main thread (`lockQueue()`), wires are a fixed array of slots per port.

## Principles

- The real-time thread never allocates, never locks, never waits on another thread, never calls JS, never touches the disk. Everything it needs is prepared by other threads and handed over with atomics.
- Process in the device callback itself: no ring between the graph and the device on the live path. The output latency becomes one device period plus the device, instead of a period plus a block plus the device.
- The main thread describes, the engine executes: the main thread compiles the graph into an immutable `Program` and swaps it in with one atomic pointer; the audio thread hands the old one back through a return queue and the main thread frees it.
- DSP kernels are plain classes, `process(const float *const *in, float *const *out, int frames)` plus a `ParamSet` (the smoothed parameters and the event queue of today's `AudioNodeDSP`). Today's graph wraps them; Audio 2 wraps the same objects. They live in `src/AV/dsp`.
- Nothing visible depends on the scheduling: the same project renders the same samples live, prefetched, single or multi-threaded, and offline (null tests in CI).

## The real-time core

- `Program`: a flat array of tasks (kernel pointer, input and output buffer indexes, latency), in an order where each task follows its inputs, with a dependency count per task for the parallel scheduler. Buffers are assigned by liveness (a buffer is reused once its last reader ran): 64 tracks with 4 effects need about 20 buffers, not 300.
- Commands, main to audio: one SPSC ring of fixed-size POD commands (set, ramp, transport, swap program, add or remove a prepared object), 16 k entries. Times are in samples of the timeline or of the device clock. A command never carries an object the audio thread would free.
- State, audio to main: a shared block of atomics written once per block (meters: peak, RMS, true peak, gain reduction, per track), a seqlock record for the transport (sample position, tempo, and the QPC/host time at which the first sample of the block will be heard), and one lossy SPSC ring per scope or spectrum tap. The main thread reads them at frame rate; nothing is posted per block.
- Retired objects (old programs, removed kernels, swapped convolution kernels) go back in a second SPSC ring and are freed on the main thread.
- Summing buses in double (64-bit), kernels in float with SIMD. Cost of the double sums: under 1 % of a block at 64 tracks; 64-bit kernels would halve the SIMD width for no audible gain, so they stay float. Times and positions are int64 samples, automation values double.

## Multi-core: live path and prefetch path

- Two paths, as ASIO-Guard does. Live path: armed or monitored tracks, everything fed by a live input or a live MIDI port, and what follows them (their buses, the master). It runs in the device callback at the device buffer (32 to 256 samples). Prefetch path: every other track, rendered ahead by worker threads in blocks of 1024 to 4096 samples into per-track rings, 100 to 300 ms ahead; the live path only reads them.
- Touching a prefetched track (a knob, a solo, arming it) moves it to the live path at the next block, and back after 1 s of rest; its ring is flushed at the switch point with a 64-sample crossfade, so the change is heard at once. Automation and the timeline are known in advance: they stay prefetched.
- Workers: N − 1 cores, MMCSS "Pro Audio" on Windows, the device's audio workgroup on macOS (required on Apple silicon to stay on performance cores). In the live path they spin during the callback window and sleep outside: a wake-up through the system costs 5 to 30 µs, which is 1 to 5 % of a 64-sample block (1.33 ms), per barrier.
- Numbers to keep in mind: at 64 samples a parallel level costs about 10 µs of synchronization; a track of 4 native effects costs 50 to 150 µs per 64 samples. Parallelism pays on wide graphs (many tracks), not on deep chains; the prefetch path is where most of the gain is (big blocks, no deadline).
- Expected load, to be confirmed by benchmarks: 64 tracks × 4 native effects at 48 kHz on 8 cores, prefetched: under 15 % of the machine; live at 64 samples for 4 armed tracks: under 30 % of one core.

## JS on the audio side

- A JS custom node never runs on the live real-time thread. It runs on the JS audio thread (its own runtime, as today), one or two blocks ahead, and writes into a ring that its task reads. The node reports that delay as its latency, and the compiler compensates it like a plugin's (PDC): the result is aligned with the rest.
- If the JS isn't ready when its task runs (a GC slice, a slow block), the task outputs a crossfade to silence and counts `jsLate`; nothing else waits. The JS runtime gets an incremental GC with 1 ms slices and a small nursery (minor collections under 0.2 ms), and runs its collections between blocks.
- On the prefetch path a JS node simply gets the big block and its slack (100 ms and more): GC pauses are absorbed.
- Compatibility: `Sound.js`, the demos and the custom nodes keep their API; their output is two blocks later (5.3 ms at 128 samples), compensated where they meet native paths. A node that must react to MIDI with the lowest latency is written native, or uses a native voice node driven by JS events.

## DAW features

- Transport and tempo map (tempo and meter changes, ramps), musical time in ticks (960 per quarter) mapped to samples, loop and punch. Positions are int64 samples everywhere, as the DAW front end already does.
- Timeline: tracks of audio and MIDI clips, edited by the main thread as immutable snapshots swapped like programs. Clip players are kernels: sample-accurate starts, fades, gain, time offsets.
- Automation: lanes of breakpoints per parameter, evaluated per block into the sample-accurate events kernels already take.
- Disk streaming: per clip read-ahead of 2 s on I/O threads (decoded by FFmpeg for compressed files, read directly for WAV, AIFF, FLAC), a head cache of the first 500 ms of each clip for instant starts after a locate. 64 stereo tracks of 24-bit audio at 48 kHz: 18 MB/s, and about 50 MB of rings.
- Recording: input in the same callback as the output (duplex); takes written by an I/O thread; placed with the input plus output latency reported by the driver, corrected by a loopback calibration (an impulse out, read back in) the user can run once per interface.
- Plugin delay compensation: every kernel reports its latency; the compiler inserts delays at the merge points (buses, sends, sidechains), so all paths arrive aligned. The live path can ignore PDC on monitored tracks (constrained delay compensation, as Cubase does) to keep monitoring tight.
- Offline bounce and freeze: the same program run by an offline device, as fast as the workers go (10 to 50 times real time for native chains). Freeze renders a track to a file and replaces its chain by a disk player.
- MIDI: input and output with timestamps; output scheduled by a MIDI thread (winmm has no scheduled send; CoreMIDI and ALSA sequencer do), MIDI clock (24 ppqn) and MTC in and out, sync as a slave through the same clock line as today's MIDI input. Windows MIDI Services (MIDI 2.0) when it ships everywhere.

## Drivers

- One `AudioDevice` interface: list devices, open (rate, buffer, channels in and out, mode), a callback with input and output buffers and the host time of the block, the latencies the driver reports, and the counter of frames played (the clock the input drift and the UI follow).
- Windows: WASAPI (done: shared, shared low-latency; exclusive written, not tested until the user agrees to have the sound cut), then ASIO. macOS: CoreAudio (AUHAL) with audio workgroups. Linux: PipeWire native, JACK through it or alone, ALSA directly. iOS: RemoteIO. Android: AAudio (Oboe is a wrapper of it and OpenSL).
- Own backends rather than a library: each is 600 to 1200 lines, and we need what libraries hide (the device clock with its host time, IAudioClient3, duplex in one callback, workgroups). PortAudio 19.7 never calls IAudioClient3 and adds its own buffering; RtAudio (MIT-like) has the same gaps on WASAPI; miniaudio (public domain) is good and could serve Linux and mobile as a fallback; JUCE is AGPL or commercial: excluded. PortAudio stays as the fallback until each backend replaces it.
- ASIO needs the Steinberg ASIO SDK; VST3 needs the VST3 SDK. Checked on 2026-12-10: the VST3 SDK is under the MIT licence (its LICENSE.txt and README: "VST 3 SDK is under MIT license", the GPLv3 and proprietary licences are no longer offered; the VST name and logo are optional and follow Steinberg's guidelines). CLAP is MIT (its LICENSE). The licence of the ASIO SDK is not verified (its GitHub repository answered 404): read the one in the SDK before the phase; we expect GPLv3 or Steinberg's proprietary licence. nidium is MIT: we can't link GPL code into what we ship, so ASIO would use the proprietary licence (free, signed by the project) and stay an optional build (`NIDIUM_ASIO`), its SDK downloaded at build time, never vendored.

## Plugins (a later phase, designed for now)

- CLAP first (MIT, a C ABI, thread-pool and latency extensions that map onto our workers and PDC), VST3 next if its licence is confirmed, Audio Units on macOS.
- In-process by default: a plugin is a kernel. Optional out-of-process hosting per plugin (a crash kills its process, not nidium), through shared memory and a futex per block: 20 to 50 µs per hop, so for the prefetch path or for suspicious plugins, not for the live path at 32 samples.
- Editors: a native child window (HWND, NSView, X11) parented to a nidium window, driven on the main thread; the plugin's GUI never blocks the audio threads.

## The UI at 165 fps

- A frame is 6.06 ms. The main thread does no audio work; it reads the state block (meters of 64 tracks: 1 KB) and the transport record once per frame.
- Playhead: the transport record gives the sample and the host time it is heard; the UI extrapolates to the time of the frame. The playhead is exact without guessing the latency.
- Waveforms: peak mipmaps (min and max per 64, 256, 1024, 4096... samples) built natively at import on I/O threads and cached on disk next to the project. One hour of stereo audio at 48 kHz: 43 MB at 64 samples per pair in int16, 11 MB at 256. A clip is drawn from the level with at most one pair per pixel, uploaded once as a texture and drawn by a shader: the cost of a frame doesn't depend on the length of the clips.
- Decoding a file to `Float32Array`s and building mipmaps are native tasks with a promise (requested by the DAW front end: 26 ms in JS today for 4.8 M samples; natively, a few ms is the estimate to verify).

## Latency, honestly

- "Zero" doesn't exist. The round trip (input to output) is: input buffer + output buffer + the safety buffers of the driver (0 to 3 ms on USB) + the filters of the converters (0.3 to 1 ms for both). Only direct monitoring in the interface is zero; nidium can drive it on interfaces that expose it (ASIO direct monitoring).
- Floors at 48 kHz, with a good interface on ASIO or WASAPI exclusive, and Audio 2 processing in the callback:

| buffer | one buffer | round trip we can promise | output only (a key to the speaker) |
|---|---|---|---|
| 32 | 0.67 ms | 2.5 to 4 ms | 1.5 to 2.5 ms |
| 64 | 1.33 ms | 4 to 5.5 ms | 2 to 3.5 ms |
| 128 | 2.67 ms | 6.5 to 9 ms | 3.5 to 5 ms |

- Onboard audio on WASAPI shared low-latency has a floor of 128 samples (2.67 ms period) and adds the mixer: about 10 ms output only in Audio 2 (16 ms today, the queue removed). Bluetooth outputs add 100 to 250 ms: nothing to do but report it.
- What nidium adds on top: nothing on native live paths (processing in the callback), one or two blocks for JS nodes (compensated, see above), the lookahead of the nodes that have one (reported, compensated).

## Phases

Each phase ships with its tests (null tests, renders compared by numbers, round trip measured by a loopback test on the machines that have one) and keeps every AV test and demo working.

1. What the demos need. Done: the native nodes, MIDI input, WASAPI low-latency output, true peak, `DSP.js`, the crossfade on convolver kernel swaps, the non-uniform convolver, the counter of frames played (what WASAPI says, what the device asks for elsewhere: `DSP::DeviceClock`), the kernels as plain classes with a `ParamSet` (no change for JS), the peaks and their file in C++ (`DSP::Peaks`). Left: `Audio.decode()` and `Audio.peaks()`, and the DAW front end on them (see [[now]]).
2. The real-time core, single-threaded: `AudioDevice` with WASAPI (shared, low-latency, exclusive) and the PortAudio fallback, processing in the callback, compiled programs, command and state rings, JS nodes decoupled with their latency compensated, today's API as a facade. Behind `NIDIUM_AUDIO_ENGINE=2` until all AV tests and demos pass on both engines, then the default. Measured: output latency at 128 on WASAPI low-latency, round trip at 64 on a loopback.
3. Multi-core and the two paths: workers, live and prefetch, PDC everywhere. Measured: the load of 64 tracks × 4 effects, live switching without clicks.
4. The DAW layer: transport, tempo map, clips, automation lanes, disk streaming, recording with calibration, offline bounce and freeze, MIDI out and clock. The DAW front end (demos/audio/daw) moves onto it.
5. Drivers: ASIO (licence permitting), CoreAudio with workgroups (macOS is a primary platform: earlier if a Mac is available to test, it isn't on this machine), PipeWire, JACK, ALSA; then AAudio and iOS.
6. Plugins: CLAP, then VST3 and AU, editors, optional out-of-process hosting.

## Open questions

- A second C++ engineer for phases 2 and 5 (drivers, I/O threads, disk streaming) while the scheduler and the compiler are written: yes, recommended. The interfaces between the two (`AudioDevice`, the I/O thread API) are fixed in phase 2 before splitting.
- Exclusive mode and ASIO need a session where the user accepts that the sound of the machine is cut.
- macOS: no Mac on this machine; CoreAudio work needs one to test.
