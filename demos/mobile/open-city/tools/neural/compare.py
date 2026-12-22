"""python3 compare.py <clips> [weights.pt ...] [--pictures directory]

What each way of making the picture is worth on the clips of the test, which are in a part of the city and at hours the
network never saw: bicubic, the temporal antialiasing of the game (its own pictures, taken while it ran), the networks.
PSNR and SSIM of what is seen, from the 9th frame on, and the flicker: how much the change from a frame to the next is
away from the one of the reference.
"""
import argparse
import os

import numpy as np
import torch
import torch.nn.functional as F

from clips import CROPS, Clips
from network import Reconstruction, seen, tone

FIRST = 8


def ssim(a, b):
    k = torch.exp(-((torch.arange(11, device=a.device) - 5.0) ** 2) / (2 * 1.5 ** 2))
    k = (k / k.sum()).view(1, 1, -1)
    w = (k.transpose(1, 2) @ k).unsqueeze(0).expand(3, 1, 11, 11)
    f = lambda x: F.conv2d(x, w, groups=3)
    ma, mb = f(a), f(b)
    va, vb, ab = f(a * a) - ma * ma, f(b * b) - mb * mb, f(a * b) - ma * mb
    return (((2 * ma * mb + 1e-4) * (2 * ab + 9e-4)) / ((ma * ma + mb * mb + 1e-4) * (va + vb + 9e-4))).mean((1, 2, 3))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("clips")
    p.add_argument("weights", nargs="*")
    p.add_argument("--kind", default="test")
    p.add_argument("--pictures")
    p.add_argument("--skip", type=int, default=0, help="frames to leave out at the start of each film")
    o = p.parse_args()
    # Not on the GPU of a Mac: PyTorch 2.5 now and then gives something else there for a part of a tensor
    device = "cpu"
    models = {}
    for name in o.weights:
        kept = torch.load(name, map_location=device, weights_only=True)
        m = Reconstruction(kept["size"]).to(device).eval()
        m.net.load_state_dict(kept["weights"])
        models[os.path.splitext(os.path.basename(name))[0]] = m
    clips, sums, per = Clips(o.clips, o.kind), {}, []
    with torch.no_grad():
        for clip in clips.list:
            for crop in range(CROPS):
                d = {k: v.to(device) for k, v in clips.read(clip, crop, o.skip, len(clip["frames"]) - o.skip).items()}
                e, true = d["exposure"].view(-1, 1, 1, 1), d["reference"]
                made = {"bicubic": F.interpolate(seen(tone(d["color"], e)), scale_factor=2, mode="bicubic", align_corners=False).clamp(0, 1), "temporal": d["temporal"]}
                for name, m in models.items():
                    before, out = None, []
                    for t in range(len(e)):
                        picture, before = m(d["color"][t:t + 1], d["velocity"][t:t + 1], d["depth"][t:t + 1], d["jitter"][t:t + 1], e[t:t + 1], before)
                        out.append(seen(picture))
                    made[name] = torch.cat(out)
                line = {}
                for name, x in made.items():
                    x, y = x[FIRST:, :, 8:-8, 8:-8].contiguous(), true[FIRST:, :, 8:-8, 8:-8].contiguous()
                    psnr = (-10 * torch.log10(((x - y) ** 2).mean((1, 2, 3)).clamp_min(1e-9))).mean()
                    flicker = ((x[1:] - x[:-1]) - (y[1:] - y[:-1])).abs().mean() * 255
                    line[name] = (float(psnr), float(ssim(x, y).mean()), float(flicker))
                    sums.setdefault(name, []).append(line[name])
                per.append((clip["kind"], clip["hour"], clip["weather"], line))
                if o.pictures:
                    from PIL import Image
                    row = torch.cat([made[n][-1] for n in made] + [true[-1]], 2)
                    Image.fromarray((row.clamp(0, 1).permute(1, 2, 0).cpu().numpy() * 255).astype(np.uint8)).save(os.path.join(o.pictures, f"{clip['file'][:-4]}_{crop}.png"))
    for kind, hour, weather, line in per:
        print(f"{kind:6} {hour:5.1f} h {'clear cloud rain'.split()[weather]:6}", "  ".join(f"{n} {v[0]:.2f}/{v[1]:.4f}/{v[2]:.2f}" for n, v in line.items()))
    print(f"\n{'':12} PSNR (dB)   SSIM   flicker (of 255)")
    for name, values in sums.items():
        m = np.mean(values, 0)
        print(f"{name:12} {m[0]:8.2f} {m[1]:8.4f} {m[2]:8.3f}")


if __name__ == "__main__":
    main()
