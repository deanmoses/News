#!/usr/bin/env bash
# Decides what a deploy run puts in production, so that sessions working in parallel never undo each other's deploys.
# Every deploy tags its Worker version with its commit (api's `deploy -- --tag <sha>`), which is how this knows what
# production runs. The rules, in order:
#
# 1. A pull request's branch deploys when it holds everything on main and production runs nothing it lacks: main, an
#    earlier push of the same branch, or a branch whose changes have since reached main. A branch behind main would undo
#    what main has gained; one that does not hold another branch's live deploy would undo that, and waits until the
#    other merges.
# 2. Otherwise production gets main, unless it already has it: it runs main, or a branch that holds main.
# 3. When a pull request closes without merging and production runs it, production goes back to main.
#
# Runs are serialized by the workflow, and the rules look at main and production as they are when the run starts, not
# when it was queued. So a run whose push came later, or one that was cancelled while it waited, changes nothing: each run
# brings production to the best state available.
#
# Usage: scripts/deploy-gate.sh push <sha>    a push of main, or of a pull request's branch
#        scripts/deploy-gate.sh closed <sha>  a pull request closed without merging, with its branch's last commit
#
# Prints why, and writes `deploy=true|false` and `sha=<commit to deploy>` to $GITHUB_OUTPUT when that is set. LIVE_COMMIT
# in the environment stands in for asking Cloudflare, for trying the rules out; "none" means an untagged version.

set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ $# -ne 2 ] || { [ "$1" != push ] && [ "$1" != closed ]; }; then
    echo "Usage: scripts/deploy-gate.sh push|closed <sha>" >&2
    exit 2
fi
EVENT="$1"
CANDIDATE="$(git rev-parse --verify --quiet "$2^{commit}")" || {
    echo "Unknown commit $2" >&2
    exit 2
}

decide() {
    echo "$2"
    if [ -n "${GITHUB_OUTPUT:-}" ]; then
        if [ "$1" = none ]; then
            echo "deploy=false" >>"$GITHUB_OUTPUT"
        else
            {
                echo "deploy=true"
                echo "sha=$1"
            } >>"$GITHUB_OUTPUT"
        fi
    fi
    exit 0
}

# The commit tagged on the version that serves all of production's traffic, or "none".
live_commit() {
    if [ -n "${LIVE_COMMIT:-}" ]; then
        echo "$LIVE_COMMIT"
        return
    fi
    local version
    version="$(cd "$DIR/api" && npm exec --no -- wrangler deployments status --json |
        node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); const v = d.versions.find((x) => x.percentage === 100); console.log(v ? v.version_id : "")')"
    if [ -z "$version" ]; then
        echo none
        return
    fi
    (cd "$DIR/api" && npm exec --no -- wrangler versions view "$version" --json) |
        node -e 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(v.annotations?.["workers/tag"] || "none")'
}

# Whether $1 is part of $2's history.
contains() { git merge-base --is-ancestor "$2" "$1" 2>/dev/null; }

# Whether merging $1 into main would change nothing: its changes are all on main, squash-merged or not.
landed() {
    local merged
    merged="$(git merge-tree --write-tree "$MAIN" "$1" 2>/dev/null)" || return 1
    [ "$merged" = "$(git rev-parse "$MAIN^{tree}")" ]
}

git fetch --quiet --no-tags origin main
MAIN="$(git rev-parse FETCH_HEAD)"
LIVE="$(live_commit)"
# Whether the live commit is one this checkout has: a deleted branch's may be gone.
KNOWN=false
if [ "$LIVE" != none ] && git cat-file -e "$LIVE^{commit}" 2>/dev/null; then
    KNOWN=true
fi
echo "main is $MAIN; production runs ${LIVE}"

if [ "$EVENT" = closed ]; then
    if [ "$KNOWN" = true ] && contains "$CANDIDATE" "$LIVE" && ! contains "$MAIN" "$LIVE"; then
        decide "$MAIN" "Production runs this closed pull request; putting main back."
    fi
    decide none "Production does not run this closed pull request; nothing to do."
fi

if [ "$CANDIDATE" != "$MAIN" ] && ! contains "$CANDIDATE" "$MAIN"; then
    if ! contains "$MAIN" "$CANDIDATE"; then
        echo "::warning::Not deployed: this commit is behind main. Merge main into the branch and push."
    fi
elif [ "$CANDIDATE" = "$MAIN" ]; then
    : # main itself is decided below
elif [ "$KNOWN" = false ] || contains "$CANDIDATE" "$LIVE" || landed "$LIVE"; then
    decide "$CANDIDATE" "This branch holds main and everything production runs; deploying it."
else
    echo "::warning::Not deployed: production runs $LIVE, another pull request's branch that this one does not hold. It deploys once that one merges: then merge main into this branch and push."
fi

if [ "$KNOWN" = true ] && contains "$LIVE" "$MAIN"; then
    decide none "Production already has everything on main."
fi
decide "$MAIN" "Production lacks main; deploying main."
