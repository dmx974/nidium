#!/bin/sh
# An application that another one replaces in its window draws what it draws alone. NIDIUM=<path> selects a build.
cd "$(dirname "$0")/../.." || exit 1
export NIDIUM_MUTE=1 NIDIUM_HIDDEN_WINDOW=1
. tests/platform.sh
log=$(mktemp)
"${NIDIUM:-$nidium_default}" "$PWD/tests/replace/index.nml" $nidium_args > "$log" 2>&1 &
pid=$!
n=0
while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 30 ]; do
    sleep 1; n=$((n + 1))
done
kill "$pid" 2>/dev/null
grep -a REPLACE "$log" || cat "$log"
grep -a -q "REPLACE PASS" "$log"
status=$?
rm -f "$log"
exit $status
