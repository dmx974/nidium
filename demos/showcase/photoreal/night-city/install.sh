#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node ../../../../tools/fetch-assets.js night-city "$@"
