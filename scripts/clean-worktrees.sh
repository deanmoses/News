#!/usr/bin/env bash
# Removes the worktrees and local branches whose work has reached main, so parallel sessions leave nothing behind. A
# Claude Code hook runs it as each session starts (.claude/settings.json); run it by hand any time.
#
# A branch has landed when it has commits of its own and merging it into origin/main would change nothing, which holds
# for a squash merge too. A worktree is removed only when its branch (or detached commit) has landed, it has no
# uncommitted or untracked changes, it is not locked (the desktop app locks the worktrees of its open sessions), and no
# process is working in it. Never the main checkout. Files git ignores, such as node_modules and copies of private/, go
# with the worktree.
#
# Usage: scripts/clean-worktrees.sh [--dry-run]

set -uo pipefail

DRY=0
case "${1:-}" in
--dry-run) DRY=1 ;;
'') ;;
*)
    echo "Usage: scripts/clean-worktrees.sh [--dry-run]" >&2
    exit 2
    ;;
esac

COMMON="$(git rev-parse --path-format=absolute --git-common-dir)" || exit 1
MAIN_CHECKOUT="$(dirname "$COMMON")"
cd "$MAIN_CHECKOUT" || exit 1

git fetch --quiet --prune origin main 2>/dev/null || {
    echo "clean-worktrees: cannot reach origin; nothing removed"
    exit 0
}
MAIN="$(git rev-parse origin/main)"
MAIN_TREE="$(git rev-parse "$MAIN^{tree}")"

# Whether $1 has commits of its own and all its changes are on main.
landed() {
    [ "$(git rev-list --count "$MAIN..$1")" -gt 0 ] || return 1
    [ "$(git merge-tree --write-tree "$MAIN" "$1" 2>/dev/null)" = "$MAIN_TREE" ]
}

run() {
    if [ "$DRY" = 1 ]; then
        echo "would run: $*"
    else
        "$@"
    fi
}

# The working directories of every process, to leave alone a worktree a session or server is still in.
CWDS="$(lsof -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
in_use() {
    printf '%s\n' "$CWDS" | awk -v p="$1" '$0 == p || index($0, p "/") == 1 { found = 1 } END { exit !found }'
}

path="" head="" branch="" locked=0
consider() {
    [ -n "$path" ] && [ "$path" != "$MAIN_CHECKOUT" ] || return 0
    [ "$locked" = 0 ] || return 0
    landed "$head" || return 0
    [ -z "$(git -C "$path" status --porcelain 2>/dev/null)" ] || return 0
    if in_use "$path"; then
        return 0
    fi
    echo "clean-worktrees: removing $path (${branch:-detached}), which has reached main"
    run git worktree remove "$path" || return 0
    if [ -n "$branch" ]; then run git branch --quiet -D "$branch"; fi
}

while IFS= read -r line; do
    case "$line" in
    "worktree "*) path="${line#worktree }" head="" branch="" locked=0 ;;
    "HEAD "*) head="${line#HEAD }" ;;
    "branch refs/heads/"*) branch="${line#branch refs/heads/}" ;;
    locked*) locked=1 ;;
    "") consider ;;
    esac
done < <(git worktree list --porcelain && echo)

# Branches checked out nowhere whose work has landed.
checked_out="$(git worktree list --porcelain | sed -n 's|^branch refs/heads/||p')"
git for-each-ref --format='%(refname:short)' refs/heads | while IFS= read -r b; do
    [ "$b" = main ] && continue
    printf '%s\n' "$checked_out" | grep -qxF "$b" && continue
    if landed "refs/heads/$b"; then
        echo "clean-worktrees: deleting branch $b, which has reached main"
        run git branch --quiet -D "$b"
    fi
done

run git worktree prune
