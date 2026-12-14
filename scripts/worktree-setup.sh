#!/usr/bin/env bash
# Readies a worktree to run the app locally, which a new one cannot: git gives it the code and nothing git ignores.
# Run it in the worktree. It takes from the main checkout what a local run needs:
#
#   - node_modules, installed afresh, so that @news/shared is this worktree's and not the main checkout's;
#   - api/.dev.vars, copied;
#   - the local database, copied, so that what is tried here leaves the main checkout's rows alone;
#   - private/, linked, for the commands that load from it.
#
# Idempotent: it leaves alone whatever is already there. To start over with the main checkout's database as it is
# now, remove api/.wrangler/state and run it again.
#
# Then `npm run dev --workspace api` serves this worktree on localhost:8787, and
# `npm run session:local --workspace api -- <name>` prints a cookie that logs a browser in to it. Every checkout serves
# on that one port, so only one runs at a time. The Browser pane's own launcher (.claude/launch.json) starts the main
# checkout's server whichever worktree asks, so start a worktree's from a terminal.
#
# Usage: scripts/worktree-setup.sh

set -euo pipefail

HERE="$(git rev-parse --show-toplevel)"
MAIN="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
if [ "$HERE" = "$MAIN" ]; then
    echo "This is the main checkout, which needs no setting up from itself." >&2
    exit 2
fi
cd "$HERE"

echo "node_modules"
if [ -d node_modules ]; then
    echo "  already there"
else
    npm ci --silent
    echo "  installed"
fi

echo "api/.dev.vars"
if [ -f api/.dev.vars ]; then
    echo "  already there"
elif [ -f "$MAIN/api/.dev.vars" ]; then
    cp "$MAIN/api/.dev.vars" api/.dev.vars
    echo "  copied"
else
    echo "  the main checkout has none: scripts/cloudflare-setup.sh writes it" >&2
    exit 1
fi

echo "The local database"
if [ -d api/.wrangler/state ]; then
    echo "  already there"
elif [ -d "$MAIN/api/.wrangler/state" ]; then
    mkdir -p api/.wrangler
    cp -R "$MAIN/api/.wrangler/state" api/.wrangler/state
    echo "  copied"
else
    echo "  the main checkout has none: the dev server will make an empty one"
fi

echo "private/"
if [ -e private ]; then
    echo "  already there"
elif [ -d "$MAIN/private" ]; then
    ln -s "$MAIN/private" private
    echo "  linked"
else
    echo "  the main checkout has none"
fi
