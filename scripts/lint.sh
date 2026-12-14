#!/usr/bin/env bash
# Every lint check in the repo. CI and `npm run lint` run it over the whole repo; .husky/pre-commit runs it with
# --staged, which gives each per-file check only the staged files. The checks are the same either way, so a commit is
# held to the standard CI enforces. Add a check here, never in the hook or a workflow.
#
# Usage: scripts/lint.sh [--staged | --docs]
#
# --staged is the fast early warning, not the gate: typed ESLint rules look across files, so a type changed in a
# staged file can make an unstaged one fail, and only the full run in CI sees that. Type errors anywhere are still
# caught locally, because `npm run check` always covers the whole project.
#
# --docs runs only the checks that can fail on a change to markdown, for a CI run in which nothing else changed.

set -uo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR" || exit 1
PATH="$DIR/node_modules/.bin:$PATH"
FAILED=0

STAGED=0
DOCS=0
case "${1:-}" in
--staged) STAGED=1 ;;
--docs) DOCS=1 ;;
'') ;;
*)
    echo "Usage: scripts/lint.sh [--staged | --docs]" >&2
    exit 2
    ;;
esac

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
NC='\033[0m'

# CI is not a TTY but GitHub Actions renders ANSI, so keep color there.
if [ ! -t 1 ] && [ -z "${CI:-}" ]; then
    GREEN='' RED='' YELLOW='' NC=''
fi

# A missing system tool is fatal in CI and a warning locally: a fresh clone should still be able to commit, but CI
# silently skipping a check is how a check stops existing. Install them with
# `brew install actionlint gitleaks shellcheck shfmt`; CI gets the same versions from
# scripts/install-lint-tools.sh.
require() {
    command -v "$1" >/dev/null 2>&1 && return 0
    if [ -n "${CI:-}" ]; then
        echo -e "${RED}FAIL${NC} ($1 not installed)"
        FAILED=1
    else
        echo -e "${YELLOW}SKIP${NC} ($1 not installed)"
    fi
    return 1
}

report() {
    if [ "$1" = "0" ]; then
        echo -e "${GREEN}PASS${NC}"
    else
        echo -e "${RED}FAIL${NC}"
        [ -n "${2:-}" ] && echo "$2"
        FAILED=1
    fi
}

# The files a check covers. Staged: added, copied, modified or renamed in the index, so a deletion is not linted.
# Full: tracked files plus new ones not yet added, so a file is linted before its first commit, less any deleted in
# the working tree and not yet staged, which the index still lists.
files() {
    if [ "$STAGED" = "1" ]; then
        git diff --cached --name-only --diff-filter=ACMR -- "$@"
    else
        comm -23 <(git ls-files --cached --others --exclude-standard -- "$@" | sort) <(git ls-files --deleted -- "$@" | sort)
    fi
}

# Runs a command over the files matched by the pathspecs after `--`. In a full run, a pathspec that matches nothing
# means the repo changed shape, so it fails rather than passing forever; in a staged run it just means none of those
# files changed.
over_files() {
    local command=()
    while [ "$1" != "--" ]; do
        command+=("$1")
        shift
    done
    shift
    local matched
    matched=$(files "$@")
    if [ -z "$matched" ]; then
        if [ "$STAGED" = "1" ]; then
            echo "none staged"
        else
            report 1 "Matched no files for: $* -- has the repo changed shape?"
        fi
        return
    fi
    local output
    # shellcheck disable=SC2086 # word splitting is how the file list is passed
    output=$("${command[@]}" $matched 2>&1)
    report "$?" "$output"
}

check() {
    local output
    output=$("$@" 2>&1)
    report "$?" "$output"
}

finish() {
    echo "================================================="
    if [ "$FAILED" = "1" ]; then
        echo -e "${RED}Lint FAILED${NC}"
        exit 1
    fi
    echo -e "${GREEN}Lint PASSED${NC}"
}

if [ "$STAGED" = "1" ]; then
    echo "Running lint checks on staged files"
elif [ "$DOCS" = "1" ]; then
    echo "Running lint checks on markdown"
else
    echo "Running lint checks"
fi
echo "================================================="

if [ "$DOCS" = "1" ]; then
    echo -n "Format: Prettier (Markdown)... "
    over_files prettier --check --log-level warn -- '*.md'
else
    echo -n "Format: Prettier (code, JSON, Markdown)... "
    over_files prettier --check --log-level warn --ignore-unknown -- ':(glob)**/*'
fi

echo -n "Lint: Markdown (markdownlint)... "
over_files markdownlint-cli2 --no-globs -- '*.md'

if [ "$DOCS" = "1" ]; then
    finish
    exit 0
fi

echo -n "Lint: ESLint (code, Svelte and JSON)... "
over_files eslint --max-warnings 0 --no-warn-ignored -- '*.ts' '*.mjs' '*.js' '*.svelte' '*.json' '*.jsonc'

echo -n "Lint: Stylelint (CSS and Svelte styles)... "
over_files stylelint --max-warnings 0 -- '*.css' '*.svelte'

# Whole project either way, since the package.json files and the lockfile are read together.
echo -n "Dependencies: one copy across workspaces... "
check node scripts/check-dependency-versions.ts

# Whole project either way: an unused export is a fact about the files that don't import it.
echo -n "Lint: unused files, exports and dependencies (knip)... "
check knip --no-progress

# .env and api/.dev.vars hold real keys, and one pasted into a file is public once pushed. A staged run scans what is about
# to be committed; a full run scans every commit, since a token in any of them is as public as one in the newest.
echo -n "Secrets: none committed (gitleaks)... "
if require gitleaks; then
    if [ "$STAGED" = "1" ]; then
        check gitleaks git --pre-commit --staged --no-banner --redact .
    else
        check gitleaks git --no-banner --redact .
    fi
fi

echo -n "Lint: GitHub Actions workflows (actionlint)... "
if require actionlint; then
    over_files actionlint -- '.github/workflows/*.yml'
fi

# A tag can be moved to different code after review; a commit id cannot. Dependabot moves the ids and keeps the version
# comment beside each one current. Actions in this repo (`./`) have no version. Covers the composite actions under
# .github/actions too, which actionlint does not read.
pinned_actions() {
    local unpinned
    unpinned=$(grep -nE '^[[:space:]]*(- )?uses:' "$@" |
        grep -vE 'uses:[[:space:]]*(\./|[^[:space:]@]+@[0-9a-f]{40}([[:space:]]|$))')
    if [ -n "$unpinned" ]; then
        echo "Pin each action to a full commit id, with the version as a comment, e.g. actions/checkout@<40 hex> # v7:"
        echo "$unpinned"
        return 1
    fi
}
echo -n "Workflows: actions pinned to a commit... "
over_files pinned_actions -- '.github/*.yml'

echo -n "Lint: shell scripts (shellcheck)... "
if require shellcheck; then
    over_files shellcheck -- '*.sh' .husky/pre-commit .husky/commit-msg
fi

echo -n "Format: shell scripts (shfmt)... "
if require shfmt; then
    over_files shfmt --diff -- '*.sh' .husky/pre-commit .husky/commit-msg
fi

finish
