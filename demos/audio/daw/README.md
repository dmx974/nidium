# DAW: a 64 track arranger that stays at the refresh rate of the display

A digital audio workstation front end drawn by nidium: 64 tracks in 6 folders, 2000 clips, and a zoom that goes from the whole song down to single samples. The project is made from nothing when the application starts (24 synthesized sounds, a 160 bar song at 128 BPM), so there is nothing to download.

This is a work in progress: the arrange view with its editing tools and its automation lanes, its rulers, the track headers with their meters, the transport bar and the sound are there. The mixer, the piano roll and the browser come next.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

### Additional commands

- `nidium index.nml --selftest` — checks the sound, the mouse and the time of the frames, quits
- `nidium index.nml --bar=65 --spp=40` — starts at bar 65, 40 samples per pixel
- `nidium index.nml --bar=65 --play` — and plays from there
- `nidium index.nml --selftest --shots` — also saves pictures of the window in the private directory of the application

## Keys and mouse

| view | |
|---|---|
| wheel | scroll through the tracks (in time, when it's a horizontal one) |
| shift + wheel | scroll in time |
| ctrl + wheel | zoom around the mouse |
| `G`, `H` | zoom out, zoom in |
| `F` | the view follows the playhead, or not |
| click on a folder | open or close it |

| transport | |
|---|---|
| space | play, stop (stop twice goes back to the start) |
| home | back to the start |
| click or drag on the ruler | move the playhead |
| drag in the top row of the ruler | set the loop; a click on it puts it on and off |
| `L` | loop on and off |
| `P` | the loop around the selection |
| insert | a marker at the playhead; drag a marker to move it |
| `M`, `S`, `R` of a track | mute, solo, record |

| editing | |
|---|---|
| click on a clip | select it (shift or ctrl adds and removes) |
| drag from an empty place | select what the rectangle touches |
| drag a clip | move the selection, in time and to other tracks of the same kind |
| alt + drag | move a copy |
| drag an end of a clip | resize the selection |
| ctrl + `A`, escape | select everything, nothing |
| delete | remove the selection |
| ctrl + `D` | duplicate it, right after itself |
| ctrl + left, right | move it by a step of the grid |
| alt + `X` | cut it at the playhead |
| shift + `M` | mute it |
| ctrl + `Z`, ctrl + `Y` | undo, redo |
| `J` | snap on and off |
| `1`, `3`, `5`, `7` | the tools: select, split, erase, mute |

| automation | |
|---|---|
| `A` of a track | open or close the lane of its volume automation |
| click in a lane | make a point, and hold it |
| drag a point | move it, between its neighbours |
| erase tool (`5`) on a point | remove it |

The snap is to the lines of the grid that are drawn: bars, beats or sixteenths, depending on the zoom, and samples when zoomed in further.

## How it's drawn

A frame has 6 ms at 165 Hz, so each thing that changes at its own pace has its own canvas:

- **The lanes are one WebGL 2 canvas and one draw call** (`arrange-gl.js`). Lanes, grid lines, clips and notes are rectangles with 16 floats each, drawn as instances.
- **Waveforms are computed by the fragment shader.** The samples of all the sounds are in one texture, and their peaks (the minimum and the maximum of every 4, 16, 64... samples) in another (`peaks.js`). A pixel of a clip reads the few texels it covers, at the level whose texels are 1 to 4 pixels wide, and is lit if it's between their minimum and maximum. Under 4 samples per pixel it reads the samples and joins them with lines; from 8 pixels per sample each one gets a dot. Zooming builds no geometry.
- **Positions are doubles, in samples.** What is given to the GPU is relative to the left of the view, so the picture is exact at any zoom of a ten minute song.
- **Text is drawn by the 2D context** on canvases without surface: the names of the clips, the rulers, the headers. They are recorded once and only painted again when the view changes.
- **The playhead is a canvas of one pixel moved by a transformation.** While the song plays and the view stays, a frame draws two columns of pixels and a few digits of the position.
- **The meters of the tracks are one canvas 6 pixels wide**, painted again at each frame while something sounds.
- **Automation curves are in the same draw call.** A piece of a curve between two points is one more kind of rectangle: the shader draws the line that crosses it and tints what is under.
- **Clips held by the mouse are only drawn somewhere else.** While a selection is dragged or resized, the project doesn't change: each selected clip is drawn where it would go, from one move shared by all (`edit.js`). The edit is made once, when the button is released. Dragging the 2000 clips at once costs 0.4 ms of JS per frame.
- **Nothing runs at rest.** A frame is only asked while something moves, and the audio thread reports nothing once the song is stopped.

## The sound

`engine.js` is the only file that knows how the song is played. Today it is an adapter on the audio graph of nidium: one custom source node renders the whole timeline on the audio thread, in JS. It mixes the clips of each track, plays the notes of the MIDI tracks with a small synthesizer, applies gain, pan, mute and solo, and measures the master (peaks, and the loudness of ITU-R BS.1770: momentary, short term and integrated). About 48 times per second it reports its position and the peak of each track. The load shown in the transport bar is the one nidium measures for the whole graph (`dsp.cpuLoad`, `dsp.cpuPeak`).

The automation of the volume of a track is a list of points, [position, value]: the value is a line between two points, and the gain is (value / 0.75) cubed, so 0.75 changes nothing, 1 is +7.5 dB and 0 is silence. The audio thread computes it for each sample.

Nothing clicks. A stop, a jump of the song (a click on the ruler while it plays, the end of the loop), a mute, a solo, a fader and a change of an automation curve under the playhead are fades of 4 ms. After a jump, a clip entered in its middle fades in, and one that starts right there keeps its attack. A clip cut inside its sound fades at that edge.

The playhead doesn't wait for these reports: it runs on the clock of the system, which the reports correct slowly, and it shows the sample that is heard (the position of the audio thread less the latency of the output).

When nidium has a native timeline, this file is what changes; the views only know `play()`, `stop()`, `locate()`, `setLoop()`, `setTrack()`, `setClips()`, `position()` and the meters.

## Editing

Every change of the project is an edit: a plain object that lists the clips it changes with their state before and after, the clips that come and go, and the other values it sets (the loop, the markers, the points of an automation). `DAW.Edits` makes edits and changes nothing, `DAW.History` applies them, forwards or backwards, and tells the engine which tracks have other clips. Clips of a track can overlap: they are all heard.

## The self test

`--selftest` runs in a window like any other (also a silent one, `NIDIUM_BACKGROUND=1`) and checks, by numbers:

- **The picture**: the waveform is drawn at three scales (peaks, samples, dots), read back from the GPU.
- **The sound**: a track played alone gives the same energy as the sum of its clips computed apart; muted, it gives exactly zero. The song advances at the sample rate, the playhead stays close to what is heard, a loop holds, and the time of a block is far under its duration.
- **No click**: the output is captured sample by sample around a stop on a chosen sample, the jumps of a loop, a mute and a jump of the song. The biggest step there must stay under what a fade allows (the biggest step of the music, plus its peak over the length of the fade). The same stop without the fade is run too, and must be seen as a click.
- **The mouse** (`window.simulateMouse()`): the wheel in both directions, the zoom around the mouse, a drag on the ruler, a click on a clip, on a mute button and on the transport.
- **Editing**, with the mouse and the keys (`window.simulateKey()`): move, to another track, resize, copy, duplicate, delete, the tools, the rectangle, the loop, a marker, each one undone. Then the engine is checked against the edited project, and an undo while the song plays must not click.
- **Automation**: a point made, dragged and erased in a lane, undone and redone; a track played through a dip of its automation against the same sum computed apart; its curve replaced while it plays, with and without the fade.
- **The frames** (`document.getFrameRecords()`): nothing runs at rest; while the song plays with the view still, a frame draws about 1% of the window and the WebGL canvas isn't touched; then the time of the frames while the view follows the playhead, scrolls in both directions, zooms from the whole song to the samples and back, and while the 2000 clips are dragged at once.
