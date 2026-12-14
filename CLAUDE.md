# News

A personal news reader for one person, Moses. Once a day it will collect items from about 80 slow, analytical
sources, have a model score each against his stated preferences, and serve a page ranked by how much he would
want to read each item. He opens it with morning coffee, mostly on an iPad, also on iPhone and Mac.

The page, login and deploy are built. The daily pipeline runs by hand against the local database, but nothing
triggers it yet, so the deployed page shows items imported from the Python prototype in `prototype/`.
`docs/pipeline.md` is the brief for the pipeline and scoring, and says what is built.

## Standing rules

- **The repo is public, so no personal details in git:** not in code, seed data, fixtures, docs, tests,
  commit messages, pull requests or CI logs. The reader's preferences, interests and source list live in
  `private/` (git-ignored) and in D1.
- **Do not delete `prototype/`** without Moses's explicit confirmation.
- **Commit, open pull requests and merge them without asking.** `main` is protected: every change lands
  through a pull request whose `merge-ok` check passed. GitHub deletes a branch when its pull request
  merges, so only the local copy is left to delete. The repository's settings are `scripts/github-setup.sh`.
- **Speed of iteration comes first.** Every push deploys; see Deploying.
- **Secrets** live in `.env` and `api/.dev.vars` locally, in Wrangler secrets when deployed. Never print or
  commit them.
- **Keep model spend low.** Score only what is new. Say what a run will cost before a large one.
- **No dashboard clicking.** Everything about the deployment is in config or a script in the repo.

## What the product is

Settled with the reader.

1. **Ranked by interest, never by date.**
2. **No US national politics,** judged by meaning, not keywords. Showing something unwanted costs far more
   than missing something good.
3. **Slow beats fast.** No breaking news, daily briefings or same-week reactions.
4. **Headline, summary, image and link only.** Never fetch article text, and never work around a site that
   blocks automated requests.
5. **Nothing counts, streaks or rewards.** No unread counts or progress indicators. No "save for later".
6. **Preferences are plain English** that the reader can read and change.
7. **Finding sources is part of the value.**

## Stack

One Cloudflare Worker at `news.deanmoses.com`, production only, in a Cloudflare account of its own ("deanmoses.com").
`api/wrangler.jsonc` names the account. The pipeline needs the account on Workers Paid; see `docs/pipeline.md`. Never touch the Tacocat account, which holds Moses's gallery.

- `api/`: the Worker. Hono, D1 with Drizzle. It serves the app's files too.
- `web/`: SvelteKit 5 static single-page app. Not server-rendered: the Cloudflare adapter takes over the
  Worker's entry, so the cron trigger and Workflow would need a second Worker.
- `shared/`: what both import, mostly valibot schemas of the API.
- Node 26. Browsers: the latest Safari, Firefox and Chrome only.
- Models: `claude-haiku-5-5` for scoring and grouping; `claude-opus-5-5` only as an occasional check.
- Unit tests only. No staging, no OpenTofu.

`~/dev/tacocat-gallery-cloudflare` is the reference for approach; read it, never change it.

## Commands

```bash
npm run quality                      # format, lint, type-check, test: what CI runs
npm run dev --workspace api          # the Worker and the built app on localhost:8787
npm run dev --workspace web          # the app with hot reload on localhost:5173
npm run types --workspace api        # after editing api/wrangler.jsonc
npm run db:generate --workspace api  # write a migration after changing api/src/db/schema.ts
npm run db:seed:local --workspace api              # load sources and preferences from private/
npm run db:import-prototype:local --workspace api  # load the prototype's items and scores, after the seed
npm run invite --workspace api -- <name> --local   # print a one-time link that creates a passkey; or --remote
npm run pipeline:local --workspace api             # one pipeline run against the local database; needs the dev server
npm run score:compare --workspace api              # score a sample with the prompt, against the prototype's; 4 cents
npm run feeds:compare --workspace api              # fetch every feed and compare items with the prototype's
```

- **No `eslint-disable` comments.** A rule that only holds a style can go off in `eslint.config.ts` without
  asking; say so. Ask before turning off one that catches bugs.
- The pre-commit hook formats and lints staged files. The type check and tests run in CI.
- New checks go in `scripts/lint.sh` or `scripts/test.sh`, never only in a hook or workflow.
- Commit subjects are Conventional Commits; the commit-msg hook refuses anything else.
- Lint's system tools: `brew install actionlint gitleaks shellcheck shfmt`.

## Deploying

Every push deploys to production: `.github/workflows/deploy.yml` builds the app, applies new migrations and
deploys the Worker, when a pull request's branch is pushed and again when it merges. It runs beside CI, not
after it. Never deploy by hand.

- A branch's migration reaches the real database when the branch is pushed, before it merges.
- The workflow uses the repository secret `CLOUDFLARE_API_TOKEN`: an account token from the "Edit Cloudflare
  Workers" template plus D1 Edit. Making it is the one dashboard step.
- Loading data and making invites run from Moses's Mac with `--remote`, under his `wrangler login`.
- `scripts/cloudflare-setup.sh` makes what a deploy does not (the database, the session secret,
  `api/.dev.vars`). It is idempotent; add steps there.
- The zone does not redirect plain HTTP, so the Worker does. That is why every request goes through it.

## Database

`api/src/db/schema.ts` is the source of truth, and its comments describe each table. Never hand-write or
edit a migration; lint fails when migrations and schema disagree. Migrations only add: a removal says why
on a `-- non-additive: <reason>` line.

No personal row is in a migration. `api/scripts/seed.ts` loads `private/feeds.json` and
`private/preferences.json`; run it again after editing either. `api/preferences.example.json` shows the
format. Preferences are rows (interest, exclusion, style rule, example), each change recorded as a
preferences version, so scores know what produced them.

## Login

Passkeys and a signed, stateless session cookie, ported from the gallery's `api/src/auth/`.

- Everything under `/api/` needs a session except the health check and `/api/auth/`. A new route is behind
  login without doing anything.
- A write must come from the site's own origin. Never change state on a GET.
- No user is in a migration. The `invite` command adds a user and prints a 7-day link that creates a
  passkey; it is also the way back in after losing every passkey.
- To log everyone out, replace `SESSION_SECRET`.
- Local origins are listed only in `api/.dev.vars` and the tests.

## The page

The reader likes how it behaves; change it only when he asks.

- `GET /api/page` answers every eligible item in order, all three tabs, plus what was left out. The browser
  shows the top of each tab (`web/src/lib/page/sections.ts`) and brings the next in as items are cleared.
- Ordering is `api/src/page/layout.ts`: items scoring 50 or more, with a penalty for repeating a topic or
  source, one item per story per tab. It is worked out before cleared items are dropped, so clearing never
  reshuffles the rest.
- `PUT` and `DELETE /api/item-state` mark and unmark. An item carries the ids of every version of its story.
- Swipe right or ✓ means read, swipe left or ✕ means won't read; `web/src/lib/page/swipe.ts`.
- No scores shown, no section labels, no site name in an image's place. Dates read "Dec 7".

## Later

Let use decide the order: search-fed interests; editing interests from the page; a "one dry line" channel
for practical rule changes; chat access through an MCP endpoint; learning from read and skip actions (see
`ideas.md`); newsletters as sources; expiry of unread items. Once Moses has used the real version for a week
or two, ask whether `prototype/` can go.
