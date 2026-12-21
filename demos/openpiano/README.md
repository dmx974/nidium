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

Click one of the ten camera icons at the top left to change views. The icons stay available when the transport fades. Press H to hide the whole interface. Use the player menu to switch musicians or show the portable hands or the instrument alone. Lighting controls the spotlights, depth of field and exposure. Click the tempo multiplier to drag from 0.10× to 2.00×. Click 1.00× below the slider to reset it. Changes preserve the tuning and the phase of ringing notes.

Press 4 to watch the hands from above. The camera looks ahead to the next passage. The body leans into reaches across the keyboard, and the wrist occasionally dips during quieter gestures. Sound → Position varies where each finger lands, how the idle fingers curl and how the arm approaches a chord. A held fingertip stays on its key even if Position changes.

Press 0 to see the expressions. The concert uses the same facial controls as `emotion.nml`. It blends concentration, anguish, fear, relief, joy, happiness, hope and awe. Each take varies how the two sides of the face move. Both eyes follow the same target.

The opening is restrained. The amplitude follows played velocity, notes per second, simultaneous notes across both hands, the MIDI tempo map, playback speed, leaps, stretches and the local intensity relative to the whole piece. Late climaxes can build a little further. A quiet ending lets the face relax. The lips stay together except for up to three short breaths during demanding passages. The score determines the timing of these breaths, so seeking and slowing down preserve them.

Harmony shapes the expression. A moving window weights the bass and sustained notes to estimate major, natural minor, Dorian, Phrygian, Lydian, Mixolydian, Locrian, harmonic minor, melodic minor, whole-tone and diminished scales. Ambiguous passages blend several interpretations. The links between harmony and emotion are artistic choices.

### Expressions

On Windows, run `nidium emotion.nml` after the Kaldron import. Drag a point to pose the face. Sideways motion controls gaze, cheek volume, mouth width, lip pressure or jaw shift depending on the point. Right-click a point or a Fine tune slider to reset its edit. M toggles mirroring for manual edits, H hides the points and K keeps up to four editable poses for this session. Drag the background to orbit, right-drag to pan and use the wheel to zoom. Space plays the 31-second reference.

Velocity sits next to the timeline. It adjusts the reference expression strength, point sensitivity and transition speed. Right-click it to return to 100%. Replaying from the start generates fresh left and right offsets. Scrubbing within a take keeps those offsets.

Fine tune → Face → Expression wrinkles scales the creases on the forehead, around the eyes and alongside the mouth. The importer includes a compatible local `Aging Face Details HD.nxm` when available. The original figure stays intact.

Each point follows a triangle on the posed head. The renderer checks its depth against the displayed frame before drawing the point. The portrait keeps the fitted outfit stationary and uses coverage-based strand selection for dense hair throughout the shot. The concert keeps its garment simulation.

### Sound

Open Sound at the bottom right. The concert starts at 71% volume, −0.22 bass, +0.25 treble, 88% string resonance, ±19.5 velocity variation, −0.35 dynamic range, ±35 ms groove and 132% hand and face response.

Drag Bass and Treble from −1 (half amplitude) through zero (unity) to +1 (double amplitude). The gain follows the played key, including its overtones and release resonance. Each adjustment fades towards middle C over two octaves and takes 32 ms to reach ringing notes.

| Slider | What changes |
| --- | --- |
| Bass | Full effect up to C2, tapering to zero at middle C. |
| Treble | Starts at middle C and reaches full effect at C6. |
| Velocity · hands & face | Drag the slider or choose Smooth (45%), Normal (100%) or Accurate (155%). The audio stays unchanged. |
| Position | From 0 (Strict) through 0.50 (Natural, the default) to 1 (Random). Strict retains subtle variation. Sustains, wide chords and rapid runs limit the movement. |
| Velocity variation | Varies each strike by up to ±24 MIDI units. Rewinding and playing from the start creates a new take. |
| Dynamic range | The midpoint follows the median velocity of the piece. At −2, 4% of the spread remains. Zero preserves the input. Positive values soften the quieter notes and strengthen the accents through the sample layer, gain and hand stroke. At +2, the additional gain reaches ±6 dB. |
| Groove | Up to ±40 ms at 1.00×. A shared pulse and individual finger offsets spread chords. The time window narrows to 14% of the nearest interval in fast runs. Repeated keys and fingers keep their order. The offsets follow the tempo and never accumulate. |
| String resonance | Blends two damped partials with the recorded piano. Set it to zero for samples alone, including the recorded mechanics and damper releases. |

### Piano rack

Press **E** or click **FX** next to the tempo or inside Sound. Studio Rack docks on the right. The full concert view and transport resize to its left. Click a tab to jump to a device, scroll or drag the scrollbar, and use the chevrons to fold individual panels. Each power switch bypasses its device. Editing a setting turns that device on. Drag a knob up or right to increase it, hold Shift for finer movement and right-click a control to recall the preset value.

Choose a name to browse 50 presets across Grand, Felt, Studio, Electric and Spaces. The arrows step through the factory presets. **Save** opens five personal slots in User. Choose Store or Replace, then click a slot to recall it. The slots use Nidium's private database when available. Sound controls, tempo and camera settings remain independent. Drag the dB readout next to the stereo meter to change the patch trim. Bypass compares the rack with the dry signal while retaining output protection.

| Device | Playing and editing |
| --- | --- |
| Aura | Select Hall, Chamber, Plate or Bloom. Drag across the landscape for decay (0.3–18 s) and vertically for damping. Shape the attack with pre-delay, size, diffusion and early reflections. Width and Mix control the stereo return. Freeze sustains the current field. Use Tail EQ for wet filters and bass decay. Modulation exposes rate, depth and ducking. |
| Prism | Drag the eight numbered handles from 20 Hz to 22 kHz. Choose a bell, shelf, notch or cut and set frequency, gain where applicable and Q. Right-click a handle to reset its band or a number below the plot to bypass that band. **4–22 kHz** zooms in on the treble. Drag the gold square for the independent Brightness shelf with a 5.5–21 kHz corner. Spectrum shows the stereo output under the filter response. |
| Ember | Select Triode, Pentode or Tape. Drag the transfer plot to adjust bias and drive together. Match output gain, tone and blend to the rest of the chain. |
| Leveler | Drag the dynamics plot to change threshold and ratio. The needle reads linked gain reduction. Adjust attack, release, knee, make-up gain and parallel blend. |
| Atelier | Drag the piano lid diagram for felt and lid opening. Set attack, body resonance, stereo balance and width. The miniature keyboard follows the action. |

The processing order is Atelier, Ember, Leveler, Prism and Aura. The rack opens at the reverb and equalizer for quick access.

## Rendering and sound

- `motion/` plans contacts once per attack. Continuous wrist paths, elbow direction, breathing, torso turns, anticipation and release are evaluated against the score. `tools/rig.mjs` solves the selected character's arm lengths, elbow hinge and finger axes. The solver measures the selected figure's fingertip surfaces against the moving key plane. A velocity above 46/127 gradually increases lift, attack speed and follow-through. Neck and torso motion is filtered separately. The gesture layer blends 256 combinations of gaze, brow, breath and lip tension. Sustains, chord tension, releases and dynamics govern the expressions. Camera presets glide for 450 ms. Zooming still tracks a hand, panning releases the lock.
- `model.js` builds the curved case, plate, strings, pins, dampers, hammers, 88 keys, pedals and bench. `tools/stage.mjs` converts the geometry into local articulated NXI props. In Kaldron, the clothes, hair, skin, instrument, shadows, reflections and lens share a single Photo viewport. Nidium composites the dust and controls. The host disables subdivision, culls off-camera rigid sections in the main view and sends pose timestamps to Kaldron's body and garment solvers. The seated physics settings belong to the demo's viewport.
- A private loopback WebSocket carries poses and frame acknowledgements. A ring of six named RGBA8 textures on the same Windows GPU avoids transferring pixels through the CPU. The client normally keeps up to three requests in flight, including completed frames. A fourth slot absorbs late arrivals. A separate pointer request probes the pressed surface before the next pose submission. DX12 and OpenGL each complete their work before returning a slot. The fallback sends RGBA frames. Force it with `nidium index.nml --readback`. Use `nidium index.nml --portable` for the WebGL 2 instrument and hands without the native host.
- `music/import.js` reads the MIDI asynchronously. Two Nidium threads prepare fingering and the mixer timeline. The UI builds wrist paths in small batches. For long scores the opening can start as soon as its fingerings and the recordings are ready. A seek beyond the prepared section waits for the remaining hand motion. The last two library performances stay available. Opening an external MIDI reads the file again.
- Rapid transfers reserve time between incompatible grips for the wrist and fingers to travel. Held voices keep their own contact constraints. Repeated chords and fast runs increase the angular travel available to the finger solver. A released key springs back independently of the departing finger. Striking that key again shortens the return. All keys and hammers follow the sounding attacks, including notes that have to be rolled or left out of the hand choreography.
- `music/sampler.js` plays the OpenPiano WAV bank at 48 kHz with four-point interpolation and a 95% recording gain. The audio thread keeps each recording it has used, up to the size of the bank. A seek keeps the timing and velocity variation of this take.
- `music/effects.js` processes the rack in stereo. Early reflections feed a spatial field with eight modulated delay paths and orthogonal feedback. Delay changes crossfade between read heads. A linked limiter protects both channels at a sample peak of 0.89 (about −1 dBFS). The score clock compensates for its 96-sample lookahead.

## Verification

`node tools/test-rack.mjs` checks all 50 patches, 78 device parameters, docking, saved slots, bypass timing and peak protection. It measures the filter response up to 21 kHz and tests the reverb with stereo impulses. With the WAV bank installed it also mixes a dense four-second passage from the local Ossia cadenza or Beethoven's Presto agitato.

With the local concertos installed, `node tools/test.mjs` plans the full scores and checks keys and hammers at the sounding attacks in the first 20 seconds of each finale. For both solo arrangements it also samples the first frame after each strike from 5 to 15 seconds at 60, 90 and 150 Hz. The native run measures the model's contact error at 150 Hz.

On Windows, `node tools/benchmark-finale.mjs` measures distinct Live frames drawn in Overhead during seconds 5–15 of Solo B. Use `--opening` for the first 20 seconds from a fresh load, or `--slow` to watch the leap at 14.2 s from 13 to 15.5 s at quarter speed. Select `--portrait` or `--pianist` for another angle, or `--solo-a` for the other arrangement. The private muted run reports one-second counts, the difference between displayed pose time and playback time, and median, p99 and maximum frame intervals. It fails on a count below 150, an audio underrun or a GL error. The native geometry test also samples the ten distal finger bones at 165 Hz throughout the opening and replays the leap at 25% and 10% speed.

For Expressions, run `node tools/test-portrait.mjs` to check gestures and playback. Add `--native` to test visibility and measure the displacement from each Fine tune slider on each installed portrait. `node tools/benchmark-portrait.mjs --strict` exercises the brow, mouth, Sticky slider, orbit and playback in a private window. It fails if any one-second sample has fewer than 150 distinct images at the canvas. The display refresh rate must support this speed.

On Windows, close the interactive concert and run `node tools/benchmark.mjs`. It opens its own Nidium window in the background, plays the same six seconds of Clair de lune with the master muted, and dispatches simulated mouse events with the controls visible. Each of the ten views has a one-second warm-up, two seconds of orbit, two seconds of pan and two seconds of wheel zoom. The test stops if an interactive concert starts.

The table reports distinct images drawn, input latency, repeated frames, the longest callback and draw intervals and GPU wait from the latest Nidium frame records. A Live run fails if any of the 60 one-second intervals drops below 150 images. Add `--strict` to fail on a single measured image interval over 6.67 ms. Timings end at the canvas, before monitor scanout. Add `--photo` to benchmark the full preset.

`node tools/test.mjs` checks the six scores, repeatability, finger targets, camera tracking and the installed sampler. On Windows, `node tools/test.mjs --native` also checks 1,150 poses against Kaldron and submits 860 frames to the shared targets. The isolated wrist and pad residuals are geometric model checks. The native tests also inspect the figure's skin contact, spring displacement and articulated triangle counters. Check difficult leaps and the final silhouette visually. The displayed frame counter is `openPiano.stage.fps`, separate from the UI callback rate `openPiano.fps`.

## Credits

- [OpenPiano by qiao](https://github.com/qiao/openpiano) provides the basis of the score planner, hand rig, sampler calibration and music collection. See [OpenPiano](licenses/OpenPiano.txt), [hand](licenses/hand.txt) and [Three.js](licenses/three.txt) notices.
- Piano samples from Accurate-Salamander Grand Piano V6.3 by Chisato Yamauchi, Hiroharu Narikawa and Jeff Learman, based on Salamander Grand Piano V3 by Alexander Holm. Converted to WAV with the original PCM, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). See [recordings](licenses/music.txt) and [sample notice](licenses/salamander-grand.txt).
- MIDI sequences by [Bernd Krueger](http://www.piano-midi.de), [CC BY-SA 3.0 DE](https://creativecommons.org/licenses/by-sa/3.0/de/deed.en). See the [piece ledger](licenses/LICENSES.tsv) and [notice](licenses/piano-midi.txt).
- The case is a procedural design informed by the [Wilh. Steinberg P-187](https://www.pianos-lyon.com/pianos-a-queue/290-piano-a-queue-wilh-steinberg-p-187-noir-poli.html). No reference video, extracted frames or proprietary figure files are included in the source tree.
