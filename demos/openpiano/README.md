# OpenPiano

Explore a concert grand from the keyboard to the strings. Follow either hand, look inside the moving action, or orbit the entire stage while listening to a performance. Nidium runs the score, the sampler, the controls and the final composition. On Windows, an optional local Kaldron installation renders the pianist and instrument together.

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md). Install Node.js 22.16 or newer with npm, and Git. From this folder run `install.bat` on Windows or `sh install.sh` on macOS and Linux. The installer downloads the pinned [OpenPiano music](https://github.com/qiao/openpiano/tree/fd63b7a01c65d2092565641944ad454b2d78f7a4/public/music) and verifies the PCM checksum of every recording. Allow space for the source files and about 1.31 GB of stereo WAV files. You can pass an existing checkout as the first argument to either installer.

Six scores work before installation. Sound requires the samples. The installer also adds the rest of the 332-piece library.

Six local scores add Rachmaninoff’s Piano Concerto No. 3 just after Clair de lune. Keep their original filenames under `assets/concerto/` as listed in `music/concerto.js`. The three two-piano movements combine all four tracks on the concert grand. The ossia cadenza and both solo arrangements of the finale appear separately. Solo A is the 12:38 version and Solo B is the 13:13 version with no recorded sustain pedal. Search for Rachmaninoff or Rachmaninov. The sampler plays the full reduction even when the fingering planner cannot fit every note under ten fingers. MIDI files in the ignored asset directory stay private.

### Kaldron on Windows x64

The Windows installer looks for a sibling Kaldron checkout or `KALDRON_HOME`. The editor's native DX12 module needs the performance API listed in `tools/build-kaldron.mjs`. The importer copies the native module and shaders into `build/kaldron`. Run `node tools/build-kaldron.mjs` after compiling the engine. The installer writes a versioned module so a running concert can finish with its original binary. Relaunch Nidium to use the new build.

By default the importer uses your local Michone Sheet v0.24, the That Girl top and skirt, Sylara heels and a necklace. It also imports Nebula Black v1.14 when available. The NXN, NXI, linked textures and grooms stay under `assets/kaldron`, with their data-relative paths intact. For another compatible Nebula rig, run `node tools/player.mjs "<Kaldron folder>" "<relative figure file>"` followed optionally by the relative clothing files. Paths for figures and clothing start inside the Kaldron data folder. The imported player appears first on the next launch. Keep private assets, engine files and generated meshes local.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

Press Space to play. `nidium index.nml --play` starts playback immediately. An opaque progress screen covers wardrobe fitting, material uploads and hair setup until the first seated frame. Switching between installed musicians reuses the instrument, the viewport and shared textures.

The default Live preset uses Kaldron Photo shading with a budget of 576,000 internal pixels (960 × 600 in the initial 1440 × 900 window). It uses strand level of detail, one shadow-casting key light, screen reflections and close-up contact shadows. The four spotlights, depth of field, dynamic garments, moving piano action, dust and skin shading remain active. The Nidium controls render at window resolution.

Run `nidium index.nml --photo` for the full 1440 × 900 view with all strands, volumetric lighting, shadows from every spotlight and ray-traced lighting, occlusion and reflections. Both presets disable subdivision. Press `I` to see which preset is running and the number of distinct frames drawn per second.

| Control | Action |
| --- | --- |
| Left drag | Orbit around the surface under the press. Close-ups turn more slowly |
| Right drag, middle drag or Shift + left drag | Move the grabbed surface with the pointer |
| Wheel | Zoom toward or away from the pointer |
| Click the scene | Focus on that point. Press R or choose a different shot to clear the lock |
| 1, 2, 3, 4, 5 | Keyboard, pianist, concert, overhead, key level |
| 6, 7 | Expose the action, start the automatic camera |
| 8, 9, 0 | Follow left hand, follow right hand, portrait |
| C, R, D | Next view, reset view, toggle depth of field |
| Space, arrows, Home | Play or pause, seek five seconds, rewind |
| L, N, P, O | Search the library, next, previous, open a MIDI file |
| + and −, M, H, F | Tempo, mute, hide controls, maximize or restore |
| I | Show the render route, internal resolution, distinct frame rate and time from pose submission to drawing |

Click any of the ten illustrated cards on the left to change views. The cards stay available when the transport fades. Press H to hide the whole interface. Use the player menu to switch musicians or show the portable hands or the instrument alone. Lighting controls the spotlights, depth of field and exposure. Click the tempo multiplier to drag from 0.10× to 2.00×. Click 1.00× below the slider to reset it. Changes preserve the tuning and the phase of ringing notes.

### Sound

| Slider | What changes |
| --- | --- |
| Velocity · hands | In the tempo popover, move from Smooth (−1) through Normal (0) to Accurate (+1). Changes wrist and hand tracking without changing the audio. Click a label to jump to that setting. |
| Velocity variation | Varies each strike by up to ±24 MIDI units. Rewinding and playing from the start creates a new take. |
| Dynamic range | The midpoint follows the median velocity of the piece. At −2, 4% of the spread remains. Zero preserves the input. Positive values soften the quieter notes and strengthen the accents through the sample layer, gain and hand stroke. At +2, the additional gain reaches ±6 dB. |
| Groove | Off by default. Up to ±40 ms at 1.00×. A shared pulse and individual finger offsets spread chords. Repeated keys and fingers keep their order. The offsets follow the tempo and never accumulate. |
| String resonance | Blends two damped partials with the recorded piano. Set it to zero for samples alone, including the recorded mechanics and damper releases. |

## Rendering and sound

- `motion/` plans contacts once per attack. Continuous wrist paths, elbow direction, breathing, torso turns, anticipation and release are evaluated against the score. `tools/rig.mjs` solves the selected character's arm lengths, elbow hinge and finger axes. The solver measures the selected figure's fingertip surfaces against the moving key plane. A velocity above 46/127 gradually increases lift, attack speed and follow-through. Neck and torso motion is filtered separately. The gesture layer blends 256 combinations of gaze, brow, breath and lip tension. Sustains, chord tension, releases and dynamics govern the expressions. Camera presets glide for 450 ms. Zooming still tracks a hand, panning releases the lock.
- `model.js` builds the curved case, plate, strings, pins, dampers, hammers, 88 keys, pedals and bench. `tools/stage.mjs` converts the geometry into local articulated NXI props. In Kaldron, the clothes, hair, skin, instrument, shadows, reflections and lens share a single Photo viewport. Nidium composites the dust and controls. The host disables subdivision, culls off-camera rigid sections in the main view and sends pose timestamps to Kaldron's body and garment solvers. The seated physics settings belong to the demo's viewport.
- A private loopback WebSocket carries poses and frame acknowledgements. A ring of six named RGBA8 textures on the same Windows GPU avoids transferring pixels through the CPU. The client normally keeps up to three requests in flight, including completed frames. A fourth slot absorbs late arrivals. A separate pointer request probes the pressed surface before the next pose submission. DX12 and OpenGL each complete their work before returning a slot. The fallback sends RGBA frames. Force it with `nidium index.nml --readback`. Use `nidium index.nml --portable` for the WebGL 2 instrument and hands without the native host.
- `music/import.js` reads the MIDI asynchronously. Two Nidium threads prepare fingering and the mixer timeline. The UI builds wrist paths in small batches. For long scores the opening can start as soon as its fingerings and the recordings are ready. A seek beyond the prepared section waits for the remaining hand motion. The last two library performances stay available. Opening an external MIDI reads the file again.
- `music/sampler.js` plays the OpenPiano WAV bank at 48 kHz with four-point interpolation, EQ and a stereo room impulse. The audio thread keeps each recording it has used, up to the size of the bank. A seek keeps the timing and velocity variation of this take.

## Verification

On Windows, close the interactive concert and run `node tools/benchmark.mjs`. It opens its own Nidium window in the background, plays the same six seconds of Clair de lune with the master muted, and dispatches simulated mouse events with the controls visible. Each of the ten views has a one-second warm-up, two seconds of orbit, two seconds of pan and two seconds of wheel zoom. The test stops if an interactive concert starts.

The table reports distinct images drawn, input latency, repeated frames, the longest callback and draw intervals and GPU wait from the latest Nidium frame records. A Live run fails if any of the 60 one-second intervals drops below 150 images. Add `--strict` to fail on a single measured image interval over 6.67 ms. Timings end at the canvas, before monitor scanout. Add `--photo` to benchmark the full preset.

`node tools/test.mjs` checks the six scores, repeatability, finger targets, camera tracking and the installed sampler. On Windows, `node tools/test.mjs --native` also checks 1,150 poses against Kaldron and submits 860 frames to the shared targets. The isolated wrist and pad residuals are geometric model checks. The native tests also inspect the figure's skin contact, spring displacement and articulated triangle counters. Check difficult leaps and the final silhouette visually. The displayed frame counter is `openPiano.stage.fps`, separate from the UI callback rate `openPiano.fps`.

## Credits

- [OpenPiano by qiao](https://github.com/qiao/openpiano) provides the basis of the score planner, hand rig, sampler calibration and music collection. See [OpenPiano](licenses/OpenPiano.txt), [hand](licenses/hand.txt) and [Three.js](licenses/three.txt) notices.
- Piano samples from Accurate-Salamander Grand Piano V6.3 by Chisato Yamauchi, Hiroharu Narikawa and Jeff Learman, based on Salamander Grand Piano V3 by Alexander Holm. Converted to WAV with the original PCM, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See [recordings](licenses/music.txt) and [sample notice](licenses/salamander-grand.txt).
- MIDI sequences by [Bernd Krueger](http://www.piano-midi.de), [CC BY-SA 3.0 DE](https://creativecommons.org/licenses/by-sa/3.0/de/deed.en). See the [piece ledger](licenses/LICENSES.tsv) and [notice](licenses/piano-midi.txt).
- The case is a procedural design informed by the [Wilh. Steinberg P-187](https://www.pianos-lyon.com/pianos-a-queue/290-piano-a-queue-wilh-steinberg-p-187-noir-poli.html). No reference video, extracted frames or proprietary figure files are included in the source tree.
