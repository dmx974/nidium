#!/bin/sh
set -eu
cd "$(dirname "$0")"
npm ci --no-audit --no-fund --cache ./.work/npm-cache
npm run build
node shop/pictures/make.js
node video-wall/clips/make.js
