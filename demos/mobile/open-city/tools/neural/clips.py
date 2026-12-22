"""Reads the clips tools/neural/capture.ts makes."""
import glob
import json
import os

import numpy as np
import torch

SMALL, CROPS = 192, 2
PART = SMALL * SMALL * 16


class Clips:
    def __init__(self, directory, kind, skip=0):
        self.list, self.skip = [], skip
        for name in sorted(glob.glob(os.path.join(directory, f"{kind}_*.json"))):
            for clip in json.load(open(name)):
                data = np.memmap(os.path.join(directory, clip["file"]), np.uint8, "r")
                if data.size == len(clip["frames"]) * CROPS * PART * 3:
                    clip["data"] = data.reshape(len(clip["frames"]), CROPS, 3, PART)
                    self.list.append(clip)

    def read(self, clip, crop, first, count, x=0, y=0, size=SMALL):
        """count frames of a part of a crop: color, movement in pixels, depth, reference and temporal (seen), jitter, exposure"""
        data = clip["data"][first:first + count, crop]
        rows = slice(y, y + size)
        small = np.ascontiguousarray(data[:, 0].reshape(count, SMALL, SMALL, 16)[:, rows, x:x + size])
        half = small[..., :12].copy().view(np.float16).astype(np.float32)
        color, velocity = half[..., :3], half[..., 4:6] * np.float32([clip["width"], clip["height"]])
        depth = small[..., 12:].copy().view(np.float32)
        big = data[:, 1:].reshape(count, 2, SMALL * 2, SMALL * 2, 4)[:, :, y * 2:(y + size) * 2, x * 2:(x + size) * 2, :3].astype(np.float32) / 255
        frames = clip["frames"][first:first + count]
        jitter = np.float32([[f["jx"] * clip["width"], f["jy"] * clip["height"]] for f in frames])
        exposure = np.float32([f["exposure"] for f in frames])
        t = lambda a: torch.from_numpy(np.ascontiguousarray(a)).permute(0, 3, 1, 2)
        return {"color": t(color), "velocity": t(velocity), "depth": t(depth), "reference": t(big[:, 0]), "temporal": t(big[:, 1]),
                "jitter": torch.from_numpy(jitter), "exposure": torch.from_numpy(exposure)}

    def batch(self, random, count, frames, size):
        """Parts taken at random, turned over at random: (B, T, ...)"""
        out = []
        for _ in range(count):
            clip = self.list[random.integers(len(self.list))]
            first = self.skip + int(random.integers(len(clip["frames"]) - self.skip - frames + 1))
            x, y = (int(random.integers((SMALL - size) // 8 + 1)) * 8 for _ in range(2))
            part = self.read(clip, int(random.integers(CROPS)), first, frames, x, y, size)
            for axis in (3, 2):
                if random.random() < 0.5:
                    for name in ("color", "velocity", "depth", "reference"):
                        part[name] = part[name].flip(axis)
                    side = 0 if axis == 3 else 1
                    part["velocity"][:, side] *= -1
                    part["jitter"][:, side] *= -1
            del part["temporal"]
            out.append(part)
        return {name: torch.stack([p[name] for p in out]) for name in out[0]}
