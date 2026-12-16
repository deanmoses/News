# News

This is a **slow newsreader** service. Traditional feed readers show everything, newest first. News apps attempt to keep
you clicking regardless of whether it's healthy. This one's different: it tries to give you only what you will most want
to read, regardless of how new it is, and then stops.

## Principles

- **Rank by interest not date.** Oldies but goodies beat newer but less good.
- **No gamification.** No counts, streaks, rewards, progress indicators. No `Save for Later` that gives you yet another
  inbox of tasks.
- **Take you at your word.** You say what you want, in plain English. Doesn't infer preferences from your clicks, which
  often gets you snack food you didn't want.
- **Prioritize getting rid of the unwanted.** If you say you don't like a type of content, it's left out. Promos, op-eds,
  political news, whatever you don't want. It might get rid of too much, but that's better than not taking enough away.
  Your attention is too valuable to be spent on triggering crap.
- **Ethical content consumption.** You do your reading on the actual publisher's site, where they can monetize your
  eyeball.

## How it is built

It is one Cloudflare Worker that also serves a SvelteKit single-page app.

This project is currently optimized to be developed only with Claude Code, no other AI, no humans. `CLAUDE.md` describes the product, the stack and the rules for changing it, and says where the rest is.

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
