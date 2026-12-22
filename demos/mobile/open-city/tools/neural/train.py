"""python3 train.py <clips> <out.pt> [--size small|large] [--steps 6000] [--minutes 50] [--from before.pt] [--go-on]

Shows the network short films, part after part, and corrects it by how far its picture is from the reference: pixel by
pixel, by the edges, and by how it changes from a frame to the next (what flickers isn't in the reference).
"""
import argparse
import os
import queue
import signal
import threading
import time

import numpy as np
import torch

from clips import Clips
from network import Reconstruction, seen


def edges(x):
    return x[..., :, 1:] - x[..., :, :-1], x[..., 1:, :] - x[..., :-1, :]


def distance(a, b):
    return ((a - b) ** 2 + 1e-6).sqrt().mean()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("clips")
    p.add_argument("out")
    p.add_argument("--size", default="small")
    p.add_argument("--steps", type=int, default=6000)
    p.add_argument("--minutes", type=float, default=50)
    p.add_argument("--batch", type=int, default=16)
    p.add_argument("--frames", type=int, default=8)
    p.add_argument("--part", type=int, default=96)
    p.add_argument("--rate", type=float, default=1e-3)
    p.add_argument("--from", dest="before")
    p.add_argument("--go-on", action="store_true", help="from where <out.pt> was left: its steps and its minutes count")
    p.add_argument("--skip", type=int, default=0, help="frames to leave out at the start of each film")
    o = p.parse_args()
    os.nice(10)
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    clips, random = Clips(o.clips, "train", o.skip), np.random.default_rng(int(time.time()))
    model = Reconstruction(o.size).to(device)
    if o.before:
        model.net.load_state_dict(torch.load(o.before, map_location=device, weights_only=True)["weights"])
    optimizer = torch.optim.AdamW(model.parameters(), lr=o.rate, weight_decay=1e-4)
    begun, sums, step = time.time(), np.zeros(3), 0
    if o.go_on:
        left = torch.load(o.out, map_location=device, weights_only=True)
        model.net.load_state_dict(left["weights"])
        step, begun = left["steps"], begun - left.get("seconds", 0)
        if "optimizer" in left:
            optimizer.load_state_dict(left["optimizer"])
    first = step

    def keep():
        # Written apart, then renamed: what stops this meanwhile leaves the one before
        torch.save({"size": o.size, "steps": step, "weights": model.net.state_dict(), "optimizer": optimizer.state_dict(), "seconds": time.time() - begun}, o.out + ".new")
        os.replace(o.out + ".new", o.out)

    # Ctrl+C or kill: ends after the step that runs, with what it learned
    stopped = threading.Event()
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda *_: stopped.set())
    # The parts are read while the GPU works
    ready = queue.Queue(3)
    threading.Thread(target=lambda: [ready.put(clips.batch(random, o.batch, o.frames, o.part)) for _ in range(o.steps)], daemon=True).start()
    print(f"{len(clips.list)} clips, {sum(q.numel() for q in model.parameters())} weights, on {device}", flush=True)
    while step < o.steps and not stopped.is_set():
        # Both ends count: the steps and the minutes, the rate goes down with the closest one
        done = max(step / o.steps, (time.time() - begun) / 60 / o.minutes)
        if done >= 1:
            break
        for g in optimizer.param_groups:
            g["lr"] = float(o.rate * min(1, (step - first + 1) / 200) * (0.5 + 0.5 * np.cos(np.pi * done)) + 1e-5)
        b = {k: v.to(device) for k, v in ready.get().items()}
        before, was, loss, parts = None, None, 0, [0, 0, 0]
        for t in range(o.frames):
            picture, before = model(b["color"][:, t], b["velocity"][:, t], b["depth"][:, t], b["jitter"][:, t], b["exposure"][:, t].view(-1, 1, 1, 1), before)
            mine, true = seen(picture), b["reference"][:, t]
            weight = 0.35 if t < 2 else 1
            parts[0] = parts[0] + distance(mine, true) * weight
            parts[1] = parts[1] + sum(distance(u, v) for u, v in zip(edges(mine), edges(true))) * weight
            if was is not None and t > 1:
                parts[2] = parts[2] + distance(mine - was[0], true - was[1])
            was = (mine, true)
        loss = (parts[0] + 0.7 * parts[1] + 0.5 * parts[2]) / o.frames
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        step += 1
        if step % 50 == 0:
            sums = np.array([float(x) / o.frames for x in parts])
            print(f"{step} {time.time() - begun:.0f} s  {float(loss):.5f}  color {sums[0]:.5f} edges {sums[1]:.5f} time {sums[2]:.5f}", flush=True)
        if step % 250 == 0:
            keep()
    keep()
    print("stopped" if stopped.is_set() else "done", step, flush=True)


if __name__ == "__main__":
    main()
