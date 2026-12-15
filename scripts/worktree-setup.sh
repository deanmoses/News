#!/usr/bin/env bash
# Readies a worktree to run the app locally, which a new one cannot: git gives it the code and nothing git ignores.
# Run it in the worktree. It takes from the main checkout what a local run needs:
#
#   - node_modules, installed afresh, so that @news/shared is this worktree's and not the main checkout's;
#   - api/.dev.vars, copied, but with ports of this worktree's own, so that several worktrees can serve at once;
#   - .claude/launch.json, given the same port, so that the desktop app's preview starts this worktree's server;
#   - the local database, copied, so that what is tried here leaves the main checkout's rows alone, and brought up
#     to this branch's migrations;
#   - private/, linked, for the commands that load from it.
#
# Idempotent: it leaves alone whatever is already there. To start over with the main checkout's database as it is
# now, remove api/.wrangler/state and run it again.
#
# Then `npm run dev --workspace api` serves this worktree, as does the desktop app's preview in a session of this
# worktree, and `npm run session:local --workspace api -- <name>` prints a cookie that logs a browser in to it.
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

# A node_modules folder alone says nothing: Vite, Vitest and ESLint each make one for their caches when run before this
# script, finding their packages in the main checkout's, which Node reaches as a parent folder. What says an install
# finished is npm's own record of it, and it is current while no older than the lockfile. `npm ci` also runs web's
# prepare script, which writes the types SvelteKit generates and lint needs.
echo "node_modules"
if [ -f node_modules/.package-lock.json ] && [ ! package-lock.json -nt node_modules/.package-lock.json ]; then
    echo "  already there"
else
    npm ci --silent || {
        echo "  npm ci failed: run it by hand to see why" >&2
        exit 1
    }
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

# The main checkout serves on 8787, and 5173 for Vite. A worktree takes the first pair above those that no other
# worktree has, running or not, and keeps it. LOCAL_ORIGINS is where the pair is written down: the Worker reads it to
# know which origins are its own, and everything else through api/scripts/local.ts.
echo "Ports"
worker_port() {
    sed -n 's|^LOCAL_ORIGINS=http://localhost:\([0-9]*\),.*|\1|p' "$1/api/.dev.vars" 2>/dev/null || true
}
port=$(worker_port "$HERE")
if [ -n "$port" ] && [ "$port" != 8787 ]; then
    echo "  already $port"
else
    taken=$(git worktree list --porcelain | sed -n 's/^worktree //p' | while IFS= read -r tree; do worker_port "$tree"; done)
    port=8788
    while grep -qx "$port" <<<"$taken"; do port=$((port + 1)); done
    origins="http://localhost:$port,http://localhost:$((port - 8787 + 5173))"
    vars=$(grep -v '^LOCAL_ORIGINS=' api/.dev.vars)
    printf '%s\nLOCAL_ORIGINS=%s\n' "$vars" "$origins" >api/.dev.vars
    echo "  $port"
fi
# The preview reads the port from this tracked file and nowhere else. Git is told to overlook this worktree's copy, so
# the change is never committed or counted as one.
if ! grep -q "\"port\": $port," .claude/launch.json; then
    launch=$(sed "s/\"port\": [0-9]*/\"port\": $port/" .claude/launch.json)
    printf '%s\n' "$launch" >.claude/launch.json
    git update-index --skip-worktree .claude/launch.json
fi

echo "The local database"
if [ -d api/.wrangler/state ]; then
    echo "  already there"
elif [ -d "$MAIN/api/.wrangler/state" ]; then
    mkdir -p api/.wrangler
    cp -R "$MAIN/api/.wrangler/state" api/.wrangler/state
    echo "  copied"
else
    echo "  the main checkout has none: starting empty"
fi
# The main checkout's database has only the migrations it had when its dev server last started, and this branch may
# hold newer ones. The dev server applies them as it starts; the loading scripts do not.
if ! output=$(cd api && npm exec --no -- wrangler d1 migrations apply DB --local --force 2>&1); then
    echo "$output" >&2
    exit 1
fi
echo "  migrations applied"

echo "private/"
if [ -e private ]; then
    echo "  already there"
elif [ -d "$MAIN/private" ]; then
    ln -s "$MAIN/private" private
    echo "  linked"
else
    echo "  the main checkout has none"
fi
