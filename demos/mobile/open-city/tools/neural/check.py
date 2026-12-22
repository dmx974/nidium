"""python3 check.py <clips> <weights.pt> : is what the shaders make what network.py makes? On the clips capture.cjs --live
films with the network in the game, which start without a picture before. The first frames only, and the middle of the
crops: what comes from further than a crop isn't known here."""
import sys

import torch

from clips import CROPS, Clips
from network import Reconstruction, seen

kept = torch.load(sys.argv[2], map_location="cpu", weights_only=True)
model = Reconstruction(kept["size"]).eval()
model.net.load_state_dict(kept["weights"])
with torch.no_grad():
    for clip in Clips(sys.argv[1], "live").list:
        for crop in range(CROPS):
            d, before, line = Clips.read(None, clip, crop, 0, 4), None, []
            for t in range(4):
                picture, before = model(d["color"][t:t + 1], d["velocity"][t:t + 1], d["depth"][t:t + 1], d["jitter"][t:t + 1], d["exposure"][t].view(1, 1, 1, 1), before)
                off = (seen(picture) - d["temporal"][t:t + 1]).abs()[:, :, 128:256, 128:256] * 255
                line.append(f"{float(off.mean()):.3f} (most {float(off.max()):.0f})")
            print(clip["file"], crop, "of 255:", ", ".join(line))
