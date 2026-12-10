# DAW: a 64 track arranger that stays at the refresh rate of the display

A digital audio workstation front end drawn by nidium: 64 tracks in 6 folders, 2000 clips, and a zoom that goes from the whole song down to single samples. The project is made from nothing when the application starts (24 synthesized sounds, a 160 bar song at 128 BPM), so there is nothing to download.

This is a work in progress: the arrange view, its rulers, the track headers with their meters, the transport bar and the sound are there. The editing tools, the mixer, the piano roll and the browser come next.

```sh
nidium demos/audio/daw/index.nml
nidium demos/audio/daw/index.nml --selftest          # checks the sound, the mouse and the time of the frames, quits
nidium demos/audio/daw/index.nml --bar=65 --spp=40   # starts at bar 65, 40 samples per pixel
nidium demos/audio/daw/index.nml --bar=65 --play     # and plays from there
```

## Keys and mouse

| | |
|---|---|
| wheel | scroll through the tracks (in time, when it's a horizontal one) |
| shift + wheel | scroll in time |
| ctrl + wheel | zoom around the mouse |
| `G`, `H` | zoom out, zoom in |
| space | play, stop |
| `L` | loop on and off |
| `F` | the view follows the playhead, or not |
| home | back to the start |
| click or drag on the ruler | move the playhead |
| click on a clip | select it (shift adds) |
| click on a folder | open or close it |
| `M`, `S`, `R` of a track | mute, solo, record |

## How it's drawn

A frame has 6 ms at 165 Hz, so each thing that changes at its own pace has its own canvas:

- **The lanes are one WebGL 2 canvas and one draw call** (`arrange-gl.js`). Lanes, grid lines, clips and notes are rectangles with 16 floats each, drawn as instances.
- **Waveforms are computed by the fragment shader.** The samples of all the sounds are in one texture, and their peaks (the minimum and the maximum of every 4, 16, 64... samples) in another (`peaks.js`). A pixel of a clip reads the few texels it covers, at the level whose texels are 1 to 4 pixels wide, and is lit if it's between their minimum and maximum. Under 4 samples per pixel it reads the samples and joins them with lines; from 8 pixels per sample each one gets a dot. Zooming builds no geometry.
- **Positions are doubles, in samples.** What is given to the GPU is relative to the left of the view, so the picture is exact at any zoom of a ten minute song.
- **Text is drawn by the 2D context** on canvases without surface: the names of the clips, the rulers, the headers. They are recorded once and only painted again when the view changes.
- **The playhead is a canvas of one pixel moved by a transformation.** While the song plays and the view stays, a frame draws two columns of pixels and a few digits of the position.
- **The meters of the tracks are one canvas 6 pixels wide**, painted again at each frame while something sounds.
- **Nothing runs at rest.** A frame is only asked while something moves, and the audio thread reports nothing once the song is stopped.

## The sound

`engine.js` is the only file that knows how the song is played. Today it is an adapter on the audio graph of nidium: one custom source node renders the whole timeline on the audio thread, in JS. It mixes the clips of each track, plays the notes of the MIDI tracks with a small synthesizer, applies gain, pan, mute and solo, and measures the master (peaks, and the loudness of ITU-R BS.1770: momentary, short term and integrated). About 48 times per second it reports its position, the peak of each track and the time a block took.

The playhead doesn't wait for these reports: it runs on the clock of the system, which the reports correct slowly, and it shows the sample that is heard (the position of the audio thread less the latency of the output).

When nidium has a native timeline, this file is what changes; the views only know `play()`, `stop()`, `locate()`, `setLoop()`, `setTrack()`, `setClips()`, `position()` and the meters.

## The self test

`--selftest` runs in a window like any other (also a silent one, `NIDIUM_BACKGROUND=1`) and checks, by numbers:

- **The picture**: the waveform is drawn at three scales (peaks, samples, dots), read back from the GPU.
- **The sound**: a track played alone gives the same energy as the sum of its clips computed apart; muted, it gives exactly zero. The song advances at the sample rate, the playhead stays close to what is heard, a loop holds, and the time of a block is far under its duration.
- **The mouse** (`window.simulateMouse()`): the wheel in both directions, the zoom around the mouse, a drag on the ruler, a click on a clip, on a mute button and on the transport.
- **The frames** (`document.getFrameRecords()`): nothing runs at rest; while the song plays with the view still, a frame draws about 1% of the window and the WebGL canvas isn't touched; then the time of the frames while the view follows the playhead, scrolls in both directions, and zooms from the whole song to the samples and back.
