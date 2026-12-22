# 256 tracks of sound

A session of music on the audio graph of nidium and on Web Audio: the same sounds, the same graph, the same settings (`shared/session.js`), and the same picture of it, drawn by the same shader (`shared/view.js`).

| | What it goes through |
|---|---|
| Each of the 256 tracks | a loop of 4 seconds, an EQ of 4 bands, a flanger, an FFT of 2048 samples |
| Each group of 16 tracks | a compressor, a convolution reverb of 2 seconds |
| The master | a limiter |

At each frame the EQs of 16 tracks are moved, the 256 spectra are read, and drawn as 48 bands each with their peaks.

## Run

[Install the benchmarks](../README.md#installation) once. Then, from the `benchmarks` folder:

```sh
node run.js --bench=audio
node run.js --bench=audio --tracks=64          # another number of tracks
node picture.js --bench=audio --live=5000      # what both show after 5 seconds (Windows)
```

nidium alone: double-click `audio/nidium/index.nml`, or run `nidium index.nml` from its folder.

## What its table has more

- **Sound, part of the time it lasts**: how long a second of the session takes to compute. nidium says it while it plays (`cpuLoad`). A browser doesn't, so the same graph is first computed as fast as it can by an `OfflineAudioContext`, with nothing else running. That computation is left out of the time Chrome takes to start. Over 100 % the sound can't be made in time.
- **Sound made in time**: how much of the sound was there when it had to be played.
- **Gaps**: how many times the device had nothing to play (`underruns`, and `playbackStats.underrunEvents` in Chrome).

Web Audio computes its graph on one thread. nidium shares its own between several ([several cores](../../docs/en/guide/media/audio.md#several-cores)), and makes the spectra there too: `getFloatFrequencyData()` computes each one on the main thread, during the frame.
