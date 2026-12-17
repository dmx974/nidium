#!/usr/bin/env python3
# Copyright 2026 Nidium. Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.
"""
Renames what libapenetwork named in the files given (or in the files of the
directories given): the event loop and the network layer of nidium came from it
(src/Loop), with the same functions and types under another prefix.

    APE_socket_write   -> NL_socket_write
    ape_global         -> nl_global
    _ape_seed          -> _nl_seed
    <ape_netlib.h>     -> <nl_netlib.h>

The variables and members named "ape" (ape_global *ape, socket->ape) keep their
name. For a branch made before the move:

    python3 tools/loop/rename_ape.py src tests
"""

import os
import re
import sys

RULES = [
    (re.compile(r"\b(_*)APE_"), r"\1NL_"),
    (re.compile(r"\b(_*)ape_"), r"\1nl_"),
]

EXTENSIONS = {".c", ".h", ".cpp", ".mm", ".m", ".inc"}


def rename(path):
    with open(path, "r", encoding="utf-8", newline="") as f:
        text = f.read()
    new = text
    for pattern, replacement in RULES:
        new = pattern.sub(replacement, new)
    if new != text:
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(new)
        return True
    return False


def files(args):
    for arg in args:
        if os.path.isdir(arg):
            for root, _, names in os.walk(arg):
                for name in names:
                    if os.path.splitext(name)[1] in EXTENSIONS:
                        yield os.path.join(root, name)
        else:
            yield arg


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    changed = [path for path in files(sys.argv[1:]) if rename(path)]
    for path in changed:
        print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
