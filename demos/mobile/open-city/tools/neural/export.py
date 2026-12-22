"""python3 export.py <weights.pt> [<file>] : writes the weights as the game reads them (src/gpu/neural/weights.ts).

Numbers of 16 bits. A layer is matrices of 4 channels to 4, column after column (a column is what an input gives to the 4
outputs), for each of the 9 pixels around, for each 4 inputs, for each 4 outputs; then what is added to the outputs. A layer
that is split starts with the numbers of its first half: for each of the 9 pixels, one per channel.
"""
import os
import sys

import numpy as np
import torch

LAYERS = ("enter", "a0", "down1", "a1", "down2", "a2", "b2", "up1", "b1", "up0", "b0", "leave")


def pack(weights):
    out = []
    for name in LAYERS:
        if name + ".0.weight" in weights:
            each = weights[name + ".0.weight"].cpu().numpy()                     # (channels, 1, 3, 3)
            each = each.reshape(each.shape[0], 9).transpose(1, 0).reshape(-1)
            out.append(np.pad(each, (0, -each.size % 16)))
            name += ".1"
        w, b = weights[name + ".weight"].cpu().numpy(), weights[name + ".bias"].cpu().numpy()
        o, i, rows, columns = w.shape
        w = w.reshape(o // 4, 4, i // 4, 4, rows * columns)
        out.append(w.transpose(4, 2, 0, 3, 1).reshape(-1))
        added = np.zeros(-(-o // 16) * 16, np.float32)
        added[:o] = b
        out.append(added)
    return np.concatenate(out).astype(np.float16)


if __name__ == "__main__":
    kept = torch.load(sys.argv[1], map_location="cpu", weights_only=True)
    path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), f"../../src/gpu/neural/{kept['size']}.weights")
    numbers = pack(kept["weights"])
    assert np.isfinite(numbers).all()
    numbers.tofile(path)
    print(f"{path}: {numbers.size} numbers, {numbers.nbytes / 1024:.0f} KB, trained for {kept['steps']} steps")
