# The reconstruction network

The game draws a quarter of the pixels it shows. The rest comes from the frames before: that is what `src/gpu/neural` does,
with a small network that learned it from the game itself. Nothing here runs when the game is played.

At each frame the network looks at what was just drawn, at the picture before moved to where things are now, at the depth
and at four numbers per place it wrote for itself. It draws nothing: for each pixel it tells the shape of the filter that
adds up the new samples, how much of the picture before is to be corrected, and how much of the new frame to take. What it
gets wrong is therefore a blur or a little noise, never something that isn't there.

## Installation

Python 3.11 or later with `torch` (2.5 or later: Metal, CUDA or the processor), `numpy` and `pillow` (for `--pictures`),
Node 22 or later, and `nidium` built from this repository. Nothing is installed by the scripts.

## Run

To play, nothing here is needed. Without its weights (`src/gpu/neural/*.weights`) the game makes the picture from the frames
before, and its settings don't offer the network. Double-click `index.nml` in the directory of the demo,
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
minutes it had. `--from build/small.pt` starts a new training from what was learned: after a change of the look of the game, capture again and train for
a while from the last weights.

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
