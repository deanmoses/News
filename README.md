# News

A news reader for one person. Once a day it collects items from slow, analytical feeds, has a model score
each against the reader's preferences, written in plain English, and serves a reading view ranked by interest rather
than date.

One Cloudflare Worker (Hono, D1, a Workflow on a cron trigger) that also serves a SvelteKit single-page app.
`CLAUDE.md` describes the product, the stack and the rules for changing it; `docs/mcp.md` the MCP server; `docs/pipeline.md` the daily run
and scoring. Deferred work is in GitHub issues.

## Setting up a checkout

Needs Node 26. The source list and preferences are personal and not in the repo: they live in the database.
`api/settings.example.json` holds made-up ones to start from, in the shape of a settings backup.

`api/.dev.vars` holds what the local Worker reads:

```text
SESSION_SECRET=<openssl rand -hex 32>
LOCAL_ORIGINS=http://localhost:8787,http://localhost:5173
ANTHROPIC_API_KEY=<a key, which pays for scoring>
```

Then:

```bash
npm install
npm run dev --workspace api                       # migrates the local database; serves localhost:8787
npm run invite --workspace api -- <name> --local  # in a second terminal; prints a link that creates a passkey
npm run db:restore:local --workspace api -- <name> api/settings.example.json  # gives that reader sources to follow
npm run pipeline:local --workspace api            # fetch and score; a first run of 80 feeds costs about 10 cents
```

Once a deployment of your own has run, `npm run db:copy-production --workspace api` makes the local database a
copy of its database instead, without the login tables: no files, and nothing to score.

A git worktree has none of that. `scripts/worktree-setup.sh`, run in one, installs, copies `api/.dev.vars` and
the local database from the main checkout, and gives the worktree ports of its own, so that several can serve at once.
`LOCAL_ORIGINS` in its `api/.dev.vars` says which: the Worker's, then Vite's.

## Deploying your own

`api/wrangler.jsonc` names one Cloudflare account, database and hostname; change all three. The account must
be on Workers Paid. `.env` at the root holds `CLOUDFLARE_API_TOKEN` and `ANTHROPIC_API_KEY`.
`scripts/cloudflare-setup.sh` makes what a deploy does not, and its header gives the order for a new account;
`scripts/github-setup.sh` applies the repository's settings. With the token as the repository secret
`CLOUDFLARE_API_TOKEN`, every push deploys.
