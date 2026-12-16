# News

A news reader for a few invited people. Once a day it collects items from slow, analytical feeds, has a model score each against
each reader's preferences, written in plain English, and serves every reader a reading view of their own, ranked by interest rather
than date. One Cloudflare Worker that also serves a SvelteKit single-page app.

`CLAUDE.md` describes the product, the stack and the rules for changing it, and says where the rest is.

## Setting up a checkout

Needs Node 26, and for lint `brew install actionlint gitleaks shellcheck shfmt`. A git worktree of a checkout that is set up needs only
`scripts/worktree-setup.sh`.

`api/.dev.vars` holds what the local Worker reads:

```text
SESSION_SECRET=<openssl rand -hex 32>
LOCAL_ORIGINS=http://localhost:8787,http://localhost:5173
ANTHROPIC_API_KEY=<a key, which pays for scoring>
```

The sources and preferences are personal and not in the repo. `api/settings.example.json` holds made-up ones to start from:

```bash
npm install
npm run dev --workspace api                       # migrates the local database; serves localhost:8787
npm run invite --workspace api -- <name> --local  # in a second terminal; prints a link that creates a passkey
npm run db:restore:local --workspace api -- <name> api/settings.example.json  # gives that reader sources to follow
npm run pipeline:local --workspace api            # fetch and score, for a few cents
```

Where a deployment has run, `npm run db:copy-production --workspace api` makes the local database a copy of its database instead.

To deploy your own, see `docs/operations.md`.
