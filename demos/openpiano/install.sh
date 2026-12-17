#!/bin/sh
set -eu
cd "$(dirname "$0")"
npm ci --prefix tools --ignore-scripts --no-audit --no-fund --cache ./build/npm-cache
exec node tools/install.mjs "$@"
