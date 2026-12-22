# The reconstruction network

The game draws a quarter of the pixels it shows. The rest comes from the frames before: that is what `src/gpu/neural` does,
with a small network that learned it from the game itself. Nothing here runs when the game is played.

At each frame the network looks at what was just drawn, at the picture before moved to where things are now, at the depth
and at four numbers per place it wrote for itself. It draws nothing: for each pixel it tells the shape of the filter that
adds up the new samples, how much of the picture before is to be corrected, and how much of the new frame to take. What it
gets wrong is therefore a blur or a little noise, never something that isn't there.

**The game comes without weights, and doesn't offer the network.** It is closer to the reference than the temporal
antialiasing on the films of the test, but it isn't steady enough: with a still camera the picture shimmers. The numbers are
under "Why it isn't in the game".

## Installation

Python 3.11 or later with `torch` (2.5 or later: Metal, CUDA or the processor), `numpy` and `pillow` (for `--pictures`),
Node 22 or later, and `nidium` built from this repository. Nothing is installed by the scripts.

## Run

To play, nothing here is needed. Without its weights (`src/gpu/neural/*.weights`) the game makes the picture from the frames
before, and its settings don't offer the network; with a file of weights there they do. Double-click `index.nml` in the directory of the demo,
or run `nidium index.nml` there, in Windows Command Prompt, macOS Terminal or a Linux shell.

To train again, from the same directory, on any of the three (`python` instead of `python3` on Windows). It was only done
on macOS, with the GPU of the Mac:

```text
node tools/neural/capture.cjs                                       # 14 films to test with, 90 to learn from: build/data, 7 GB, 9 minutes
python3 tools/neural/train.py build/data build/small.pt --minutes 50
python3 tools/neural/train.py build/data build/large.pt --minutes 60 --size large
python3 tools/neural/compare.py build/data build/small.pt build/large.pt --pictures build
python3 tools/neural/export.py build/small.pt                       # writes src/gpu/neural/small.weights
node tools/neural/capture.cjs build/data --train 0 --test 0 --live 14   # the films of the test again, with the shaders of the game
python3 tools/neural/check.py build/data build/small.pt             # do the shaders make what PyTorch makes?
```

Ctrl+C stops the training and keeps what it learned; the same command with `--go-on` takes it up again, with the steps and the
minutes it had. `--from build/small.pt` starts a new training from what was learned: after a change of the look of the
game, capture again and train for a while from the last weights.

## The two networks

| | Meant for | Numbers | File |
|---|---|---|---|
| small | Phone and High | 20,212 | 40 KB |
| large | Cinema | 86,848 | 170 KB |

What the large one gives after 1,014 steps, with `compare.py`, on 14 films it didn't learn from (two parts of each),
against the reference of 64 pictures per frame. PSNR and SSIM: more is better. Flicker, of 255: less is better.

| | PSNR | SSIM | Flicker |
|---|---|---|---|
| Bicubic, one frame | 34.79 dB | 0.9326 | 3.67 |
| Temporal | 34.54 dB | 0.9298 | 2.95 |
| Large network | 37.79 dB | 0.9610 | 2.20 |

## Why it isn't in the game

Measured in the game itself at 15:24, in a world that is stopped, with a camera that doesn't move: whatever changes from a
frame to the next is then made by the reconstruction. Of 255, on a Mac with an M3 Max, 1280x800 with 2 pixels per point.

| | Place | Mean change | Pixels that change by more than 2 |
|---|---|---|---|
| Cinema, temporal | first | 0.11 | 0.5% |
| Cinema, large network | first | 0.99 | 12.5% |
| Cinema, temporal | second | 0.13 | 0.5% |
| Cinema, large network | second | 1.19 | 16.5% |
| High, temporal | three | 0.13 to 0.15 | 0.6 to 0.7% |
| High, small network (500 steps) | three | 1.20 to 1.38 | 16 to 19% |

It would be offered again once a still picture changes no more than twice as much as with the temporal antialiasing. The films
of the test hardly show this: on the one where nothing moves, the change is 0.26 against 0.03.

| File | What it does |
|---|---|
| `capture.cjs`, `capture.ts` | Launches a hidden game and films it: what is drawn, the picture of the temporal antialiasing, and the reference (32 pictures per frame, 64 for the test, drawn at the size of the output at as many places in the pixels, and averaged) |
| `clips.py` | Reads the films |
| `network.py` | The network and what is done with what it tells, exactly as the shaders do it |
| `train.py` | Teaches it |
| `compare.py` | PSNR, SSIM and flicker against bicubic and the temporal antialiasing |
| `export.py` | Writes the weights for the game |
| `check.py` | Compares the shaders with `network.py` |

The films of the test are in the part of the city south of `z = 200` and at other hours, where nothing is learned from.
