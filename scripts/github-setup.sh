#!/usr/bin/env bash
# The GitHub repository's settings, applied with the GitHub API so they live here rather than in a browser. Idempotent:
# run it once after creating the repository and again whenever a setting changes. Needs `gh auth login` as an admin of
# the repository.
#
# Usage: scripts/github-setup.sh [owner/repo, default the checkout's origin]

set -euo pipefail

REPO="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
echo "Configuring $REPO"

# Secret scanning covers what push protection lets through and what was there before it was on; push protection
# rejects a push carrying a recognized token before it becomes public.
echo "Repository settings and secret scanning"
gh api --silent -X PATCH "repos/$REPO" --input - <<'JSON'
{
    "has_wiki": false,
    "has_projects": false,
    "delete_branch_on_merge": true,
    "allow_auto_merge": true,
    "allow_update_branch": true,
    "squash_merge_commit_title": "COMMIT_OR_PR_TITLE",
    "squash_merge_commit_message": "COMMIT_MESSAGES",
    "security_and_analysis": {
        "secret_scanning": { "status": "enabled" },
        "secret_scanning_push_protection": { "status": "enabled" }
    }
}
JSON

# Alerts for known-vulnerable dependencies, and pull requests that fix them without waiting for the weekly run.
echo "Dependabot alerts and security updates"
gh api --silent -X PUT "repos/$REPO/vulnerability-alerts"
gh api --silent -X PUT "repos/$REPO/automated-security-fixes"

# The bump skill marks each of Dependabot's merged pull requests once it has read the update's release notes.
echo "Labels"
gh label create deps-read --repo "$REPO" --force --color ededed \
    --description "Release notes read against the code by the bump skill"

# main is guarded by two rulesets rather than branch protection, which cannot let admins push while holding everyone
# else to a pull request. Admins, the sessions included, push to main directly: the pre-push hook has run the checks,
# and the push deploys. Anyone else's change, Dependabot's included, comes by a pull request whose `merge-ok` check
# passed on a branch up to date with main; no approvals, since one person maintains this. A direct push needs no such
# rule: git takes only a push that holds main, and the pre-push hook has checked that very commit. No one, admins
# included, can force-push or delete main.

# Creates the ruleset of that name, or replaces it: `ruleset <name>` with its JSON on stdin.
ruleset() {
    local id body
    body=$(cat)
    id=$(gh api "repos/$REPO/rulesets" --jq ".[] | select(.name == \"$1\") | .id")
    if [ -n "$id" ]; then
        gh api --silent -X PUT "repos/$REPO/rulesets/$id" --input - <<<"$body"
    else
        gh api --silent -X POST "repos/$REPO/rulesets" --input - <<<"$body"
    fi
}

echo "Rulesets on main"
ruleset "main: history" <<'JSON'
{
    "name": "main: history",
    "target": "branch",
    "enforcement": "active",
    "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
    "bypass_actors": [],
    "rules": [{ "type": "deletion" }, { "type": "non_fast_forward" }]
}
JSON
# Repository role 5 is the admin role.
ruleset "main: pull requests" <<'JSON'
{
    "name": "main: pull requests",
    "target": "branch",
    "enforcement": "active",
    "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
    "bypass_actors": [{ "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" }],
    "rules": [
        {
            "type": "pull_request",
            "parameters": {
                "required_approving_review_count": 0,
                "dismiss_stale_reviews_on_push": false,
                "require_code_owner_review": false,
                "require_last_push_approval": false,
                "required_review_thread_resolution": true
            }
        },
        {
            "type": "required_status_checks",
            "parameters": {
                "strict_required_status_checks_policy": true,
                "required_status_checks": [{ "context": "merge-ok", "integration_id": 15368 }]
            }
        }
    ]
}
JSON

# The branch protection the rulesets replaced, which would otherwise still hold admins to a pull request.
echo "Branch protection on main, removed"
if gh api --silent "repos/$REPO/branches/main/protection" 2>/dev/null; then
    gh api --silent -X DELETE "repos/$REPO/branches/main/protection"
fi

echo "Done"
