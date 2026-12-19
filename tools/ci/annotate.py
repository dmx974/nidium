#!/usr/bin/env python3

# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

"""What a log says went wrong, as annotations of the job that runs (GitHub Actions).

    annotate.py --title "Build" build.log

Prints workflow commands: the lines of the log that match (errors, by default) with the
few lines after each (and before, when asked: what a test printed before it failed), then
the end of the log, cut in annotations.

The logs of a run are only given to who is signed in. Its annotations are given to
anyone by the API of a public repository, so this is what a run tells who looks at it
from outside:

    GET /repos/<owner>/<repository>/actions/runs/<run>/jobs
    GET /repos/<owner>/<repository>/check-runs/<id of a job>/annotations

A step gets 10 annotations of each level and a job 50: an excerpt is a few big ones.
"""

import argparse
import re
import sys

ANSI = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]")

# What a compiler, a linker, ninja, cmake, gtest and the tests runner of nidium say
ERRORS = (
    r"\berror\b[: ]|\bError\b[: ]|FAILED|fatal[: ]|undefined (reference|symbol)|Undefined symbols|"
    r"duplicate symbol|ld(\.lld)?: |No such file|not found|cannot find|Permission denied|"
    r"\[ +FAILED +\]|Failure$|Assert|Exception|\[ +ERROR +\]|\[ERROR|\[crash\]|Segmentation|Aborted|"
    r"timed out|Killed|Traceback"
)


def value(text):
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def prop(text):
    return value(text).replace(":", "%3A").replace(",", "%2C")


def read(path, width):
    try:
        with open(path, "rb") as fd:
            text = fd.read().decode("utf-8", "replace")
    except OSError as error:
        return ["(%s: %s)" % (path, error.strerror)]
    lines = []
    for line in ANSI.sub("", text).replace("\r", "\n").split("\n"):
        line = line.rstrip()
        if line:
            lines.append(line if len(line) <= width else line[:width] + " [...]")
    return lines


def excerpt(lines, pattern, before, after, tail, budget):
    """The matching lines with `before` lines and `after` lines each, then the last `tail`
    lines, in `budget` bytes."""
    last = lines[-tail:] if tail > 0 else []
    body = lines[: len(lines) - len(last)]
    room = budget - sum(len(line.encode()) + 1 for line in last) - 200

    picked = []
    seen = set()
    skipped = 0
    index = 0
    # The first line that wasn't given yet
    given = 0
    while index < len(body):
        if not pattern.search(body[index]):
            index += 1
            continue
        start = max(given, index - before)
        stop = min(len(body), index + 1 + after)
        # An error of a header comes once per file that includes it
        key = "\n".join(body[index:stop])
        index = stop
        if key in seen:
            continue
        seen.add(key)
        block = body[start:stop]
        size = sum(len(line.encode()) + 1 for line in block)
        if size > room:
            skipped += 1
            continue
        room -= size
        if before and picked and start > given:
            picked.append("[...]")
        picked.extend(block)
        given = stop

    out = picked
    if skipped:
        out.append("(%d more matches don't fit)" % skipped)
    if last:
        if out:
            out.append("--- the end of the log ---")
        out.extend(last)
    return out


def chunks(lines, size):
    chunk = []
    used = 0
    for line in lines:
        length = len(line.encode()) + 1
        if chunk and used + length > size:
            yield chunk
            chunk = []
            used = 0
        chunk.append(line)
        used += length
    if chunk:
        yield chunk


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("log", nargs="+")
    parser.add_argument("--title", required=True)
    parser.add_argument("--level", default="error", choices=["error", "warning", "notice"])
    parser.add_argument("--match", default=ERRORS, help="regular expression of the lines to keep")
    parser.add_argument("--before", type=int, default=0, help="lines kept before each match")
    parser.add_argument("--after", type=int, default=3, help="lines kept after each match")
    parser.add_argument("--tail", type=int, default=30, help="lines kept from the end of the log")
    parser.add_argument("--chunk", type=int, default=3500, help="bytes of an annotation")
    parser.add_argument("--max", type=int, default=8, help="annotations at most")
    parser.add_argument("--width", type=int, default=300, help="characters kept of a line")
    args = parser.parse_args()

    pattern = re.compile(args.match)
    lines = []
    for path in args.log:
        if len(args.log) > 1:
            lines.append("=== %s" % path)
        lines.extend(read(path, args.width))

    found = excerpt(lines, pattern, args.before, args.after, args.tail, args.chunk * args.max)
    parts = list(chunks(found, args.chunk))
    parts = parts[: args.max]
    for number, part in enumerate(parts, 1):
        title = args.title if len(parts) == 1 else "%s (%d/%d)" % (args.title, number, len(parts))
        sys.stdout.write("::%s title=%s::%s\n" % (args.level, prop(title), value("\n".join(part))))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
