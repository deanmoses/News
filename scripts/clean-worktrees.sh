#!/usr/bin/env bash
# Removes the worktrees and local branches whose work has reached main, so parallel sessions leave nothing behind. A
# Claude Code hook runs it as each session starts (.claude/settings.json); run it by hand any time.
#
# A branch has landed when merging it into origin/main would change nothing, which holds for a squash merge too. One
# with no commits of its own has landed only once main has moved past it; a worktree like that must also be a day old,
# so a session that has just made one and not committed yet keeps it. A worktree is removed only when its branch (or
# detached commit) has landed, it has no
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

# Whether all of $1's changes are on main: it is behind main, or merging it would change nothing.
landed() {
    if [ "$(git rev-list --count "$MAIN..$1")" = 0 ]; then
        [ "$(git rev-parse "$1")" != "$MAIN" ]
    else
        [ "$(git merge-tree --write-tree "$MAIN" "$1" 2>/dev/null)" = "$MAIN_TREE" ]
    fi
}

# Whether the worktree at $1, on commit $2, has no commits of its own and was made less than a day ago, by the age of its HEAD file.
fresh() {
    [ "$(git rev-list --count "$MAIN..$2")" = 0 ] || return 1
    [ -n "$(find "$(git -C "$1" rev-parse --absolute-git-dir)/HEAD" -mtime -1 2>/dev/null)" ]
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
    if fresh "$path" "$head"; then
        return 0
    fi
    # private/ is ignored, but a worktree on a commit from before .gitignore said so sees its symlink to it as new.
    [ -z "$(git -C "$path" status --porcelain -- . ':!private' 2>/dev/null)" ] || return 0
    if in_use "$path"; then
        return 0
    fi
    echo "clean-worktrees: removing $path (${branch:-detached}), which has reached main"
    # The link alone goes, never what it points to.
    if [ -L "$path/private" ]; then run rm "$path/private"; fi
    run git worktree remove "$path" || return 0
    if [ -n "$branch" ]; then run git branch --quiet -D "$branch"; fi
}

while IFS= read -r line; do
    case "$line" in
    "worktree "*) path="${line#worktree }" head="" branch="" locked=0 ;;
    "HEAD "*) head="${line#HEAD }" ;;
    "branch refs/heads/"*) branch="${line#branch refs/heads/}" ;;
    locked*) locked=1 ;;
    "")
        consider
        path=""
        ;;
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
