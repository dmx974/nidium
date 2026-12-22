# 30 videos that play and seek together

A wall of 30 videos, 1280 by 720 at 60 pictures per second, on nidium and in Chrome: the same files, the same places at each moment (`shared/wall.js`), and the same script that drives them (`shared/show.js`). Every video moves and changes its size at each frame, and one of them comes to the middle.

The show lasts 9 seconds:

1. **They play** for 3 seconds, all from the same picture. Each clip has its number and its time written in it, so what isn't together is seen.
2. **A hand scrubs them** for 3 seconds, back and forth: each video is asked for a time, and for the next one as soon as it has its picture.
3. **They play again** for 3 seconds, together, from the first second.

## Run

[Install the benchmarks](../README.md#installation) once: Chrome draws and encodes the clips in `clips/mp4` (155 MB, some 20 seconds, nothing is downloaded). Then, from the `benchmarks` folder:

```sh
node run.js --bench=video-wall
node picture.js --bench=video-wall --live=5000      # what both show after 5 seconds (Windows)
```

nidium alone: double-click `video-wall/nidium/index.nml`, or run `nidium index.nml` from its folder.

## What its table has more

- **Pictures shown**: out of the 1800 the clips have each second while they play.
- **Between the first video and the last**: how far the times of the pictures on the screen are from each other. One picture lasts 16.7 ms.
- **Until all of them play again**: from the end of the scrub to the moment where the 30 have their first picture and start.
- **Seeks per second, each video**, and **time of a seek**: from the time that is asked to the picture that is there.

## Where the work goes

A GPU has one or two units that decode video, for all of them together. Playing is within its reach. Seeking isn't: a seek decodes from the keyframe before, up to 30 pictures for one to show. nidium gives the GPU three seeks at a time, has the CPU decode the others at the same time, and comes back to the GPU at the next keyframe once the videos play. So it uses several cores while it scrubs, and more memory: its table says both.
