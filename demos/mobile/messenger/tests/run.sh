#!/bin/sh
# Runs tests/server/run.ts against a server of its own (port 9411, a directory of its own), which it kills with SIGKILL and starts
# again when the test asks. NIDIUM_SERVER names the executable when it isn't in the PATH.
cd "$(dirname "$0")/.." || exit 1
BIN=${NIDIUM_SERVER:-nidium-server}
PORT=${PORT:-9411}
# Everything it writes is here, and goes away with it (build/ is ignored by git)
DIR=$PWD/build/test-$$
mkdir -p "$DIR/data/media"
start() {
    "$BIN" server.ts --port="$PORT" --data="$DIR/data" >>"$DIR/server.log" 2>&1 &
    PID=$!
}
# The parent only watches: the worker is the one that serves, both go
stop() { WORKER=$(pgrep -P "$PID"); kill -9 "$PID" $WORKER 2>/dev/null; wait "$PID" 2>/dev/null; }
start
trap 'stop; rm -rf "$DIR"' EXIT INT TERM
sleep 1
mkfifo "$DIR/out"
"$BIN" tests/server/run.ts --port="$PORT" >"$DIR/out" 2>&1 &
TEST=$!
while IFS= read -r line; do
    case "$line" in
        @kill) stop; echo "     (server killed with SIGKILL)" ;;
        @start) start; echo "     (server started again)" ;;
        *) echo "$line" ;;
    esac
done <"$DIR/out"
wait "$TEST"
STATUS=$?
cat "$DIR/server.log" | grep -v "listening\|open index" | sed 's/^/     server: /'
exit $STATUS
