#!/bin/bash

# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# Runs a step of the CI and keeps what it prints.
#
#   tools/ci/run.sh <name> <command> [arguments]
#
# What the command prints goes to $CI_LOGS/<name>.log as well (the logs are an artifact of
# the run). When it fails, what this log says went wrong is given as annotations of the job
# (annotate.py says why), with the log named by CI_EXTRA_LOG if there is one: the newest file
# of that directory, or that file.
#
# CI_ALWAYS=1 gives the end of the log as a notice when the command succeeds too: what a
# step that never fails the job (continue-on-error) found. CI_TAIL is how many lines of
# the end of the log are given (30): the report of a suite of tests is longer. CI_BEFORE
# is how many lines are given before each one that says something went wrong (0): what a
# test printed before it failed, and its name.
#
# CI_CORES is a directory the system writes the memory of a process that crashes in, under
# a name that has the path of its executable ("core.%E.%p" as kernel.core_pattern, Linux).
# When the command is ended by a signal, gdb reads the one it left: the stack of the thread
# that crashed is an annotation of its own, and the stacks of all the threads are in
# <name>.crash.log.

name=$1
shift

here=$(cd "$(dirname "$0")" && pwd -P)
logs=${CI_LOGS:-$PWD/ci-logs}
mkdir -p "$logs"
log=$logs/$name.log

if [ -n "$CI_CORES" ] && [ -d "$CI_CORES" ]; then
    rm -f "$CI_CORES"/core.*
    ulimit -c unlimited
fi

"$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

if [ "$status" -gt 128 ] && [ -n "$CI_CORES" ] && command -v gdb > /dev/null; then
    core=$(ls -t "$CI_CORES"/core.* 2> /dev/null | head -1)
    if [ -n "$core" ]; then
        # core.!home!runner!bin!nidium.1234 is the memory of /home/runner/bin/nidium
        program=$(basename "$core")
        program=${program#core.}
        program=${program%.*}
        program=${program//\!//}
        crash=$logs/$name.crash.log
        {
            echo "$program, ended by signal $((status - 128))"
            gdb -batch -ex "bt 48" "$program" "$core" 2>&1 \
                | grep -v -E '^\[New LWP|^warning: |^Download|^\[Thread debugging|^Using host|^Core was|^$'
        } > "$crash"
        python3 "$here/annotate.py" --title "$name: the stack of the crash" --match '^$' --tail 80 \
            --width 220 --max 2 "$crash"
        {
            echo "--- every thread ---"
            gdb -batch -ex "thread apply all bt 24" "$program" "$core" 2>&1 | grep -v -E '^\[New LWP|^warning: '
        } >> "$crash"
        rm -f "$core"
    fi
fi

if [ "$status" != 0 ]; then
    python3 "$here/annotate.py" --title "$name: exit $status" --tail "${CI_TAIL:-30}" \
        --before "${CI_BEFORE:-0}" "$log"
    extra=$CI_EXTRA_LOG
    if [ -d "$extra" ]; then
        extra=$(ls -t "$extra"/* 2>/dev/null | head -1)
    fi
    if [ -n "$extra" ] && [ -f "$extra" ]; then
        python3 "$here/annotate.py" --level warning --title "$name: $(basename "$extra")" --tail 60 "$extra"
    fi
elif [ -n "$CI_ALWAYS" ]; then
    python3 "$here/annotate.py" --level notice --title "$name" --max 2 --tail "${CI_TAIL:-30}" "$log"
fi

exit "$status"
