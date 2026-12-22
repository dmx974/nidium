# Sound: procedural sound effects, ambiences and music

`Sound` is a library of the framework that computes every sound it plays: no file is loaded. A sound is a recipe
driven by parameters (how hard, what material, how fast the engine turns), so it follows what the application
does. It runs on the audio thread, in one custom source node of the [audio graph](audio.md). Frontend only.

```javascript
const Sound = require("Sound");

Sound.hit("impact", { intensity: 0.8, material: "metal", x: 3, y: 0, z: -2 });   // one shot
Sound.ui("click");                                                               // the same, on the "ui" bus

const engine = Sound.loop("engine", { type: "v8", rpm: 900 });                   // lasts until stop()
engine.set({ rpm: 4200, load: 0.8, x: car.x, y: car.y, z: car.z });              // at each frame if needed
engine.stop(0.5);

Sound.ambience("city-night");             // the place: loops and random events, cross faded
Sound.score("tension", 0.6);              // generated music; the level (0 to 1) brings layers in
Sound.listener({ x, y, z, fx, fy, fz });  // where the sounds that have a position are heard from
```

Every call is safe at any time: in a build without audio, or when no device opens, they do nothing
(`Sound.start()` returns false, `Sound.available` tells). The first call starts the engine. The commands of a
script are sent together when it ends, and run in order at the start of the next audio block.

`--volume=<0 to 1>` and `--mute` on the command line of any application scale the volume of everything it plays
with `Sound`, whatever the application sets: `nidium app.nml --volume=0.2`.

## Starting

```javascript
Sound.start({ volume: 1, voices: 40, seed: 1234, meter: 20 });   // all optional
```

`voices` is the number of notes at once (the quietest one is taken when there are more), `seed` makes the random
choices the same at each run, `meter` is the number of reports per second (see Measuring; 0 for none), and
`bufferSize` and `sampleRate` are given to `Audio.getContext()`. `Sound.onready` is called when the engine
answers from the audio thread, about 100 ms later; what was asked before is played then. `Sound.names` lists what
it knows: `hits`, `loops`, `ambiences`, `scores`, `patches`, `materials`.

## One shots: `Sound.hit(name, p)`

All take `gain`, `pan` (-1 to 1) or a position `x, y, z`, `rev` (reverb send, 0 to 1), `del` (delay send) and
`bus`. `Sound.ui(name, p)` is the same on the `"ui"` bus, which the effects don't duck.

| name | parameters |
|---|---|
| `impact` | `intensity` (0 to 1: the speed of the contact), `material`, `size` (0 small and high, 1 big and low) |
| `ring` | a struck object that rings: `material`, `pitch` (Hz), `intensity`, `decay` |
| `boom`, `explosion`, `thunder`, `subdrop` | `intensity` |
| `whoosh`, `riser`, `fall` | `dur` (seconds), `intensity`, `note` for the last two |
| `zap`, `horn`, `pop` | `note` (MIDI), `intensity`; `pitch` (Hz) for `pop` |
| `glass`, `splash` | `intensity` |
| `click`, `tick`, `hover`, `blip`, `toggle` (`on`), `select`, `confirm`, `deny`, `error`, `notify`, `type`, `beep` | interface; `note`, `intensity` and `dur` where it makes sense |
| `ping` | a sonar or radar contact: `note`, `intensity` |
| `alarm` | one cycle: `severity` 0 (advisory) to 1 (critical) |
| `static`, `data` | a burst of radio noise (`dur`), of digital chatter (`count`) |
| `note`, `chord` | `patch`, `note` or `notes`, `vel`, `dur`, `strum` |

Materials: `metal`, `wood`, `glass`, `stone`, `rubber`, `plastic`, `bell`. An impact is a bank of resonators (the
modes of the material, tuned by the size) struck by a short noise, plus the thump and the contact noise.

## Loops: `Sound.loop(name, p)`

Returns a handle: `set(p)` changes the parameters (they are smoothed, so it can be called at each frame),
`stop(fade)` ends the loop. They take `gain`, `pan` or `x, y, z`, `rev`, `bus` and `fade` too.

| name | parameters |
|---|---|
| `engine` | `type` (`i4`, `v6`, `v8`, `truck`, `twin`), `rpm`, `load` (0 to 1), `whine` |
| `emotor` | an electric motor: `rpm`, `load` |
| `tires` | `speed` (m/s), `slip` (0 grip to 1 sliding) |
| `wind` | `speed` (0 still to 1 storm) |
| `rain`, `fire`, `ocean`, `rumble` (a rocket), `room`, `traffic` | `level` (0 to 1) |
| `hum` | mains and transformers: `freq` (50 or 60 Hz, a deviation is heard), `level`, `buzz` |
| `cloth` | `motion` (0 to 1) |
| `fluid` | `flow`, `splash` (0 to 1) |
| `alarm` | `kind` (0 two tones, 1 sweep, 2 pulses, 3 fast pulses), `level`, `pitch` |
| `siren` | `mode` (0 wail, 1 yelp, 2 two tones), `level` |
| `horn` | a horn that is held: `pitch` (1 a car, 0.6 a truck), `level` |
| `radar` | `period` (seconds), `level` |
| `static` | `level`, `tone` (Hz) |
| `grains` | a cloud of grains: `table` (`metal`, `glass`, `water`, `paper`, `voice`, `strings`), `density`, `size`, `pitch`, `jitter`, `pos`, `spread`, `level` |

## Space

A sound with `x, y, z` is placed from the listener: panned by its direction, quieter and duller with the distance,
duller behind, and sent to the reverb as it gets far. The loops of vehicles (`engine`, `emotor`, `siren`, `horn`) get
the Doppler effect when they move; `doppler: false` removes it (the car the camera follows).

```javascript
Sound.listener({ x, y, z, fx, fy, fz, ux, uy, uz });          // position, forward, up (0, 1, 0 by default)
Sound.listener({ unit: 1, ref: 2, rolloff: 1, doppler: 1 });  // meters per unit, distance without attenuation
```

`maxDistance` on a sound fades it to nothing at that distance.

## Ambiences and scores

`Sound.ambience(name, { level, fade })` replaces the ambience (`null`: none): `city-night`, `city-day`,
`control-room`, `data-center`, `lab`, `space`, `wind`, `rain`, `ocean`, `forest`, `fire`, `room`.

`Sound.score(name, level, { fade, seed })` starts a generated score, or changes the level of the one that plays
(`null` stops it): `tension` (100 bpm), `calm` (66), `drive` (112), `wonder` (84), `action` (138), `space` (50).
The level, 0 to 1, brings instruments in and out; the notes are chosen as it plays, from the seed.

## The mix

Four buses: `sfx`, `ui`, `music`, `amb`, then a chorus, a ping-pong delay and a reverb (8 delay lines) as sends,
and on the master a DC filter, a compressor, a soft saturation and a look-ahead limiter (ceiling -1 dBFS), then
the output level: -6 dB. Whatever plays, the output of an application stays under -7 dBFS at full volume, so
several of them can play together (`Sound.fx("master", { level: 1 })` for one that plays alone). The effects of
the `sfx` bus duck the music and the ambience.

```javascript
Sound.volume(0.8);                      // applied after the limiter: the mix is the same at any volume
Sound.mute(true);                       // Sound.muted tells
Sound.muteKey("M");                     // the key that mutes and unmutes (also Sound.start({ muteKey: "M" }))
Sound.bus("music", 0.4);                // defaults: sfx 1, ui 0.8, music 0.7, amb 0.35
Sound.fx("reverb", { time: 3.6, mix: 1.3 });     // also size, damp
Sound.fx("delay", { time: 0.375, fb: 0.38 });    // also tone, mix
Sound.fx("master", { threshold: -16, ratio: 3 });
Sound.stopAll(0.3);
```

## Patches: `Sound.note(patch, note, p)` and `Sound.patch(name, def)`

A patch is a synthesizer voice: `Sound.note("bell", 72, { vel: 0.7, dur: 0, pan: -0.3, ov: { d: 1 } })` plays one
note of it (`dur` 0: what the patch lasts; `ov` overrides numbers of the patch for this note). The ones of the
engine: `thump boom burst click whoosh riser fall blip tick beep tone chirp zap bubble horn wail pass static pad
choir strings bass sub pluck arp bell epiano glass lead stab kick snare hat clap tom`.

```javascript
Sound.patch("rip", {                    // cloth that tears: a noise chopped by a fast saw
    level: 0, noise: 1, a: 0.002, d: 0.16, s: 0, ft: "bp", cut: 3200, res: 0.9, gain: 0.5,
    mod: [["lfo1", "amp", 0.85]], l1w: "saw", l1r: 130
});
```

| | keys |
|---|---|
| kind | `kind`: `va` (subtractive), `fm`, `wt` (wavetable) |
| oscillators | `wave` (`sin`, `tri`, `saw`, `sq`), `pw`, `uni` and `spread` (unison, cents), `wave2`, `mix2`, `semi2`, `det2`, `sub`, `noise`, `color` (`white`, `pink`, `brown`), `level` |
| FM | `cratio`, `ratio1`, `index1`, `fb`, `ratio2`, `index2`, `idxEnv` |
| wavetable | `table` (`analog`, `vox`, `digital`, `glass`, `organ`), `pos` |
| filter | `ft` (`lp`, `bp`, `hp`, `notch`, `none`), `cut` (Hz), `res`, `envAmt` (octaves), `key`, `drive` |
| envelopes | `a d s r` (amplitude), `fa fd fs fr` (filter and modulation), `pEnv` (semitones) and `pDec` (pitch) |
| LFOs | `l1r`, `l1w`, `l1d` (rate, wave with `sh` for random steps, fade in), `l2r`, `l2w`, `l2d` |
| modulation | `mod: [[source, destination, amount]]`: sources `lfo1 lfo2 env1 env2 vel key rnd`, destinations `pitch cut amp pan pw index pos` |
| output | `gain`, `pan`, `rev`, `del`, `cho`, `bus`, `dur` |

## A timeline, for a piece that is always the same

```javascript
Sound.timeline([
    Sound.cue.hit(1.5, "boom", { intensity: 0.8 }),
    Sound.cue.note(2, "bell", 72, { vel: 0.6 }),
    Sound.cue.loop(4, "sea", "ocean", { level: 0.6 }), Sound.cue.stop(12, "sea", 2)
]);
requestAnimationFrame(function frame() { Sound.sync(piece.time, piece.playing); requestAnimationFrame(frame); });
```

The cues are given once; `Sound.sync(t, playing)` tells the time of the application at each frame. The cues play
at their sample, at the rate of the audio clock, whatever the frame rate; the timeline is pulled gently to `t`,
and runs ahead of it by the latency of the output (`Sound.latency`, 50 ms on Windows), so a cue is heard at its
time. A difference over 0.12 s (a seek, a loop) moves the timeline: what lasted at the new time starts again from
there (loops with their last parameters, the ambience, the score, held notes). `playing` false fades everything
until the next `sync()`. `demos/showcase/reel/score.js` (78 s) and `demos/showcase/paper-city/score.js` (45 s) are
scores written this way.

## Measuring and checking

`Sound.onmeter(fn)` gets a report 20 times per second (it returns a function that removes `fn`): `peak`, `rms`, `bands` (16, from an FFT), `voices`, `loops`,
`reduction` and `limiting` (dB), `blockMs` and `blockMaxMs` (the time the engine took per audio block),
`blockFrames`, `panics` (an invalid sample resets the engine and is counted), `timeline`, `score`.

On Windows (512 frames at 44.1 kHz: 11.6 ms per block), a scene with an engine, tires, wind, an ambience, traffic
and music takes 0.4 to 1 ms per block.

`SoundCore.js`, the reference of the engine, is plain JavaScript that also runs without audio, to write WAV files and
check them:

```sh
nidium-server render.js --out out      # Run in the sound tool folder with an existing output directory.
python tools/sound/analyze.py out --segments --png     # numpy, matplotlib for --png
```

`render.js` renders every hit, loop, engine, ambience and score, a Doppler pass-by and a stress scene, and prints
the time per block. `analyze.py` gives the peak, RMS, DC offset, biggest jump, spectrum by band and stereo
correlation of each file (and of each sound with `--segments`), and fails on an invalid sample, a peak over
-6 dBFS, a DC offset over -60 dB or a silent file. `node tools/sound/check-demos.js` loads the sound script of
each demo, fires every event it listens to, with and without data, and checks what it asks of the engine.

## Examples

The sound of each demo of `demos/showcase` is one script next to it, driven by the events the demo already has:
`city/audio.js` (an engine, tires, traffic with the Doppler effect, a score that follows the speed),
`physics-lab/audio.js` (impacts by material and speed), `command-3d/audio.js` (two rooms on one event bus),
`photoreal/audio.js` (six places), the four control rooms, and two timelines: `reel/score.js` and
`paper-city/score.js`.

## How it is made

There are two engines, which give the same samples for the same commands:

- `src/AV/SoundEngine.cpp`, in C++, is what plays. It's a node of the audio graph (`createNode("sound-engine", 0, 2)`):
  `Sound.js` gives it the commands, which are converted on the main thread, and no JavaScript runs on the audio thread.
- `src/Embed/lib/SoundCore.js`, in JavaScript, is the reference: `render.js` renders with it, and it plays with
  `Sound.native = false` before `Sound.start()`, or with `NIDIUM_JS_SOUND=1`.

A change goes in both, function by function, with the numbers and the random choices in the same order:
`tests/jsunittest/AV/Sound.js` plays every hit, loop, ambience, score, material and patch on the two, and compares the
samples. A script can render with the native one too, without audio:

```javascript
const engine = new SoundEngine(48000, { voices: 32, seed: 7 });
engine.cmd({ op: "hit", name: "impact", p: { material: "metal" } });    // The commands of SoundCore.js, or a list
engine.process(left, right, 1024, 0);                                   // Two Float32Array, frames, offset
```

The native engine has limits that the other one doesn't: 128 loops at once, 1024 notes that wait for their time and 16
modulations in a patch (it says so on the console for the last one). What is over them isn't played.

`SoundCore.js` is one function that uses nothing outside itself: the context of the audio thread
only has the standard objects, and a function crosses threads as its source text. `Sound.js` sends it once
(`node.set("boot", ...)`), then the commands. Nothing is allocated while a block is computed. What to know before
changing it, all measured in SpiderMonkey: an `int32` addition that overflows (a linear congruential generator)
keeps the whole function out of the optimizing compiler, so the noise is a xorshift; closure variables written
per sample are copied to locals; the tables of the engines and of the grains are built when the engine starts
(building one takes up to 20 ms, a hole in the sound if it waits for the first use).

## On an iPhone

iOS doesn't let an application compile its JavaScript, which is why the engine is native: music, an ambience, two
engines and impacts take 74 % of a core in `SoundCore.js` without its compiler (6 % with it), and 1.3 % in the native
engine either way (measured on an M3 Max with `NIDIUM_NO_JIT=1`, not on a phone). Where `SoundCore.js` plays without a
compiler, it runs at half of the rate of the output (24 kHz, nothing above 12 kHz is heard), which halves that.
`Sound.half = false` before `Sound.start()` asks for the whole rate, `Sound.half = true` for half of it on any
platform; the native engine always has the whole rate.
