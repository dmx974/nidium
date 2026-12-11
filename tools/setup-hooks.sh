#!/bin/sh
# Enables Nidium's opt-out Git hooks in this repository clone.
# Usage: sh tools/setup-hooks.sh

set -e

REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || (cd "$(dirname "$0")/.." && pwd))
git -C "$REPO_ROOT" config core.hooksPath .githooks
chmod +x "$REPO_ROOT/.githooks/pre-commit" 2>/dev/null || true

echo "Git hooks enabled: core.hooksPath = .githooks"
echo ""
echo "Opt-out options:"
echo "  Skip once:               NIDIUM_NO_HOOKS=1 git commit ..."
echo "  Skip once (git flag):    git commit --no-verify ..."
echo "  Skip sanity tests only:  NIDIUM_SKIP_TESTS=1 git commit ..."
echo "  Disable in this clone:   git config --unset core.hooksPath"
