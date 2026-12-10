#!/usr/bin/env python3
# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

"""
Checks the WAV files written by tools/sound/render.js (32 bits float, stereo) :

    python tools/sound/analyze.py sound-out [--png] [--segments]

For each file : peak and RMS level (dBFS), DC offset, invalid samples, samples at or over full scale, the
biggest jump between two samples (a click), the spectral centroid, the energy per band and the correlation
between left and right. A file fails when it has an invalid sample, a peak over -6 dBFS, a DC offset over
-60 dB or (but for the scene named "silence") no sound at all.

--png writes a spectrogram next to each file, --segments prints the level of each part of the scenes that
have marks (one line per hit, per loop).
"""

import json
import os
import struct
import sys

import numpy as np


def read_wav(path):
    with open(path, "rb") as f:
        data = f.read()
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE", path
    pos, fmt, samples = 12, None, None
    while pos + 8 <= len(data):
        cid, size = data[pos:pos + 4], struct.unpack("<I", data[pos + 4:pos + 8])[0]
        if cid == b"fmt ":
            fmt = struct.unpack("<HHIIHH", data[pos + 8:pos + 24])
        elif cid == b"data":
            samples = data[pos + 8:pos + 8 + size]
        pos += 8 + size + (size & 1)
    assert fmt[0] == 3 and fmt[5] == 32, "expected 32 bits float"
    x = np.frombuffer(samples, dtype="<f4").reshape(-1, fmt[1])
    return x, fmt[2]


def db(v):
    return 20 * np.log10(max(float(v), 1e-12))


BANDS = [(20, 60), (60, 250), (250, 1000), (1000, 4000), (4000, 12000), (12000, 22000)]


def spectrum(mono, rate):
    n = 1 << 14
    if len(mono) < n:
        mono = np.pad(mono, (0, n - len(mono)))
    hop, win = n // 2, np.hanning(n)
    acc = np.zeros(n // 2 + 1)
    count = 0
    for start in range(0, len(mono) - n + 1, hop):
        acc += np.abs(np.fft.rfft(mono[start:start + n] * win)) ** 2
        count += 1
    return np.fft.rfftfreq(n, 1 / rate), acc / max(count, 1)


def analyze(path, name):
    x, rate = read_wav(path)
    finite = np.isfinite(x)
    bad = int((~finite).sum())
    x = np.where(finite, x, 0).astype(np.float64)
    peak = np.abs(x).max()
    rms = np.sqrt((x ** 2).mean())
    dc = np.abs(x.mean(axis=0)).max()
    over = int((np.abs(x) >= 1.0).sum())
    jump = np.abs(np.diff(x, axis=0)).max() if len(x) > 1 else 0
    mono = x.mean(axis=1)
    freqs, power = spectrum(mono, rate)
    total = power.sum() + 1e-30
    centroid = float((freqs * power).sum() / total)
    bands = [db(np.sqrt(power[(freqs >= lo) & (freqs < hi)].sum() / total)) for lo, hi in BANDS]
    l, r = x[:, 0], x[:, 1]
    corr = float((l * r).sum() / (np.sqrt((l ** 2).sum() * (r ** 2).sum()) + 1e-30))
    # loudness over time : the loudest and the quietest 400 ms
    win = int(rate * 0.4)
    whole = len(mono) // win
    e = np.sqrt((mono[:whole * win] ** 2).reshape(whole, win).mean(axis=1)) if whole else np.array([rms])
    problems = []
    if bad:
        problems.append("%d invalid samples" % bad)
    if peak > 1.0:
        problems.append("peak over full scale")
    elif peak > 0.5012:
        problems.append("peak over -6 dBFS : %.1f dB" % db(peak))
    if dc > 1e-3:
        problems.append("DC offset %.1f dB" % db(dc))
    if name != "silence" and peak < 1e-4:
        problems.append("silent")
    if name == "silence" and peak > 1e-6:
        problems.append("not silent : peak %.1f dB" % db(peak))
    return {
        "name": name, "seconds": len(x) / rate, "rate": rate, "peak": db(peak), "rms": db(rms), "dc": db(dc), "invalid": bad, "over": over,
        "jump": float(jump), "centroid": centroid, "bands": bands, "corr": corr, "loud": db(e.max()), "quiet": db(e.min()),
        "problems": problems, "x": x
    }


def segments(info, marks):
    x, rate = info["x"], info["rate"]
    out = []
    for i, (t, label) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(x) / rate
        seg = x[int(t * rate):int(end * rate)]
        if not len(seg):
            continue
        mono = seg.mean(axis=1)
        freqs, power = spectrum(mono, rate)
        cen = float((freqs * power).sum() / (power.sum() + 1e-30))
        # time for the level to fall 40 dB under its peak
        env = np.abs(mono)
        pk = env.max()
        above = np.nonzero(env > pk * 0.01)[0]
        length = (above[-1] - above[0]) / rate if len(above) else 0
        out.append((label, db(pk), db(np.sqrt((seg ** 2).mean())), cen, length, float(np.abs(np.diff(seg, axis=0)).max())))
    return out


def png(info, path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    x, rate = info["x"], info["rate"]
    fig, ax = plt.subplots(2, 1, figsize=(14, 7), gridspec_kw={"height_ratios": [1, 3]})
    t = np.arange(len(x)) / rate
    step = max(1, len(x) // 20000)
    ax[0].plot(t[::step], x[::step, 0], lw=0.4, color="#2a6")
    ax[0].plot(t[::step], x[::step, 1], lw=0.4, color="#26a", alpha=0.6)
    ax[0].set_ylim(-1, 1)
    ax[0].set_xlim(0, t[-1])
    ax[0].set_title("%s   peak %.1f dBFS   rms %.1f dBFS   centroid %.0f Hz" % (info["name"], info["peak"], info["rms"], info["centroid"]))
    ax[1].specgram(x.mean(axis=1) + 1e-9, NFFT=2048, Fs=rate, noverlap=1536, cmap="magma", vmin=-130, vmax=-30)
    ax[1].set_yscale("symlog", linthresh=200)
    ax[1].set_ylim(20, rate / 2)
    ax[1].set_yticks([50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000])
    ax[1].set_yticklabels(["50", "100", "200", "500", "1k", "2k", "5k", "10k", "20k"])
    fig.tight_layout()
    fig.savefig(path, dpi=70)
    plt.close(fig)


def main():
    args = sys.argv[1:]
    want_png, want_seg = "--png" in args, "--segments" in args
    only = None
    if "--only" in args:
        only = args[args.index("--only") + 1].split(",")
        del args[args.index("--only"):args.index("--only") + 2]
    dirs = [a for a in args if not a.startswith("--")]
    d = dirs[0] if dirs else "sound-out"
    report = {}
    rp = os.path.join(d, "report.json")
    if os.path.exists(rp):
        with open(rp) as f:
            report = {s["name"]: s for s in json.load(f)["scenes"]}
    failed = 0
    print("%-20s %6s %7s %7s %7s %5s %6s %7s  %s   %5s" % ("scene", "s", "peak", "rms", "dc", "over", "jump", "centr.", "20-60 -250  -1k  -4k -12k -22k", "L/R"))
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".wav"):
            continue
        name = fn[:-4]
        if only and not any(name == o or name.startswith(o + "-") for o in only):
            continue
        info = analyze(os.path.join(d, fn), name)
        print("%-20s %6.1f %7.1f %7.1f %7.1f %5d %6.3f %7.0f  %s   %5.2f  %s" % (
            name, info["seconds"], info["peak"], info["rms"], info["dc"], info["over"], info["jump"], info["centroid"],
            " ".join("%4.0f" % b for b in info["bands"]), info["corr"], ("  ** " + ", ".join(info["problems"])) if info["problems"] else ""))
        failed += len(info["problems"])
        marks = report.get(name, {}).get("marks")
        if want_seg and marks:
            for label, pk, rms, cen, length, jump in segments(info, marks):
                print("    %-26s peak %6.1f  rms %6.1f  centroid %6.0f Hz  length %5.2f s  jump %.3f%s" % (
                    label, pk, rms, cen, length, jump, "   ** silent" if pk < -60 else ""))
        if want_png:
            png(info, os.path.join(d, name + ".png"))
    print("%d problem(s)" % failed)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
