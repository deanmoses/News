# News

A personal news reader for one person, Moses. Once a day it collects items from about 80 slow, analytical
sources, has a model score each one against his stated preferences, and serves a page ranked by how much
he would want to read each item. It is opened with morning coffee, mostly on an iPad, also on iPhone and
Mac.

This file is the brief for building the real version. It was written on 2026-12-13 at the end of a
prototyping session. A working Python prototype is in `prototype/`; the real version does not exist yet.

## Standing rules

- **The repo is public, so no personal details in git.** The reader's preferences, interests, health, home and travel details
  stay out of the repo, including seed data, fixtures, docs, tests and this file. They live in
  `private/` (git-ignored) until the database exists, then in D1. He is fine with them in D1, in scoring
  calls, and on the page.
- **Do not delete `prototype/`** without Moses's explicit confirmation. It goes once he is happy with the
  real version, and only on his say-so.
- **Commit when appropriate, without asking, and merge your own pull requests.** `main` is protected: every
  change lands through a pull request whose `merge-ok` check passed, and nobody pushes to `main`. Open the
  pull request and merge it once the check is green; Moses does not review or approve them. The repository's
  settings are `scripts/github-setup.sh`, not the dashboard.
- **Secrets** live in `.env` and `.dev.vars` locally and in Wrangler secrets when deployed. Never print or
  commit them. `ANTHROPIC_API_KEY` is in `.env`.
- **Keep model spend low.** The Anthropic workspace has a small monthly limit. Score only what is new;
  never rescore everything to test a small change. Say what a run will cost before a large one.
- **No dashboard clicking.** Everything about the deployment is in config or a script in the repo.

## What the product is

These came out of testing with the reader and are settled.

1. **Ranked by interest, never by date.** No "newest first" anywhere.
2. **No US national politics,** judged by meaning, not keywords. Showing something unwanted costs far
   more than missing something good.
3. **Slow beats fast.** No breaking news, daily briefings or same-week reactions.
4. **Headline, summary, image and link only.** Articles are read at the source. Never fetch article text,
   and never work around a site that blocks automated requests.
5. **Nothing counts, streaks or rewards.** No unread counts, edition numbers or progress indicators.
6. **Preferences are plain English** that the reader can read and change.
7. **Finding sources is part of the value.** He has not heard of most of them.

## Decisions for the real version

| Area           | Decision                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| Hosting        | One Cloudflare Worker at `news.deanmoses.com`, in its own Cloudflare account. Production only, no staging |
| Web app        | SvelteKit 5 static single-page app, served by the Worker                                                  |
| API            | Hono                                                                                                      |
| Database       | D1 with Drizzle. No IndexedDB; the page loads from the API                                                |
| Schedule       | A daily cron trigger that starts a Workflow                                                               |
| Login          | Passkeys with a signed session cookie, ported from the gallery. Everything requires login, reads included |
| Model          | `claude-haiku-5-5` for scoring and grouping; `claude-opus-5-5` only as an occasional check                |
| Tests          | Unit tests only                                                                                           |
| Tooling        | Full lint and quality setup first, before any application code                                            |
| Infrastructure | `wrangler.jsonc` plus a one-time setup script. No OpenTofu                                                |
| Repo           | This one. Same workspace layout as the gallery: `api/`, `web/`, `shared/`                                 |

The reference for stack, layout and rigour is `~/dev/tacocat-gallery-cloudflare`, Moses's other Cloudflare
project. Read its `CLAUDE.md` and `docs/` before setting anything up, especially `docs/Auth.md`,
`docs/Development.md` and `api/src/auth/`. Copy its approach; do not copy what this project doesn't
need: staging, OpenTofu, R2, Queues, Containers, end-to-end tests, performance tooling.

News runs in a Cloudflare account of its own, apart from the Tacocat account that holds the gallery, so the
two share no Workers list, database, token, zone setting or bill, and removing this experiment never goes
near the gallery. Moses decided this on 2026-12-13. The account holds the `deanmoses.com` zone; the domain
stays registered at DreamHost with its nameservers pointed at Cloudflare. The gallery declares its hostnames in `wrangler.jsonc` as
`"routes": [{ "pattern": "...", "custom_domain": true }]`; do the same here. A passkey is bound to its
origin, so the hostname is settled before one is registered.

## Build order

1. **Clean the git history.** Done 2026-12-13; see the section below.
2. **Tooling.** Done 2026-12-13; see Commands and tooling below.
3. **Schema and seed.** Done 2026-12-13; see The database below.
4. **Pipeline in TypeScript:** fetch, images, score, group. Unit-test it, and check it against the Python
   prototype's output on the same items before trusting it.
5. **API and login.** Login done 2026-12-13; see Login below. The API for the page comes with the page.
6. **The page.** Done 2026-12-13, ahead of the pipeline, on the prototype's items; see The page as built
   below.
7. **Deploy,** with the daily schedule running. The Worker has been deployed since 2026-12-13, answering
   only a health check; see Deploying below. The schedule comes with the pipeline.
8. Moses uses it for a week or two. Then ask him whether `prototype/` can go.

## Commands and tooling

An npm monorepo: one `npm install` at the root, three workspaces. `api/` is the Worker (Hono), `web/` the
SvelteKit app built to static files the Worker serves, `shared/` what both import. Node 26, from `.nvmrc`.

```bash
npm run quality                      # format, lint, type-check, test: what CI runs
npm run lint                         # every lint check, from scripts/lint.sh
npm run check                        # type-check every project
npm test                             # every workspace's tests
npm run dev --workspace api          # the Worker and the built app on localhost:8787
npm run dev --workspace web          # the app with hot reload on localhost:5173
npm run types --workspace api        # regenerate the Worker's binding types
npm run deploy --workspace api       # build the app, migrate the deployed database, deploy the Worker
npm run db:generate --workspace api  # write a migration after changing api/src/db/schema.ts
npm run db:seed:local --workspace api              # load sources and preferences from private/
npm run db:import-prototype:local --workspace api  # load the prototype's items and scores, after the seed
npm run invite --workspace api -- <name> --local   # print a one-time link that creates a passkey; or --remote
```

The configs were derived from the gallery's on 2026-12-13 and keep its comments, which say why each rule is
on or off.

- **Browsers:** the latest release of Safari, Firefox and Chrome, nothing older. Use whatever of the web
  platform all three have; `web/` builds with no lowering for older browsers.
- **Speed of iteration comes first,** Moses decided on 2026-12-13. Rules that only hold a style are off (the
  "taste, off for speed" block in `eslint.config.ts`); turn off another of that kind without asking, and say
  so. The pre-commit hook formats and lints staged files only; the type check and tests run in CI.
- **No `eslint-disable` comments.** Fix the code, or ask Moses whether the rule can go off in
  `eslint.config.ts` with the reason.
- **New checks go in `scripts/lint.sh` or `scripts/test.sh`,** never only in the pre-commit hook or the
  workflow.
- **After editing `api/wrangler.jsonc`, run `npm run types --workspace api`.**
- **Commit subjects are Conventional Commits** (`feat`, `fix`, `docs`, `style`, `refactor`, `test`,
  `chore`); the commit-msg hook refuses anything else.
- The lint's system tools come from `brew install actionlint gitleaks shellcheck shfmt`. Locally a missing
  one is skipped with a warning; in CI it fails.

Left out on purpose, compared with the gallery: the old-browser floor (see Browsers above), Playwright and browser-run component
tests, OpenTofu and Dockerfile checks, and generated agent docs. To add when their
subject arrives: the Worker's layer rules in its `eslint.config.ts` (with the layers).

## Git history and private files

`deanmoses/News` is a **public** repository. It was deleted and recreated on 2026-12-13 from a history
squashed to hold no personal details, so the earlier commits, which held Moses's original notes and
preferences, are gone from GitHub. Everything committed, every pull request and every CI log is public from
here on, which makes the no-personal-details rule a hard one.

- The source list (`feeds.json`), the eval answer key (`scores.py`) and its items and scores
  (`eval_items.json`, `eval_auto_scores.json`) live in `private/` because they reveal interests.
  `prototype/feeds.example.json` shows the source-list format. `private/` on Moses's Mac is the only copy
  of all of these until they are loaded into D1.
- `private/` also holds the original notes (`original-brief.md`) and the real preferences
  (`preferences.md`). Both are worth reading for context. Nothing in `private/` may be committed.

## The database

`api/src/db/schema.ts` is the source of truth, in Drizzle, and every rule about a single row is a check
constraint there. `npm run db:generate --workspace api` writes the migration; never hand-write or edit one,
and lint fails when the migrations and the schema disagree. Migrations only add: a removal says why on a
`-- non-additive: <reason>` line.

No personal row is ever in a migration. Two scripts load them, each taking `--local` or `--remote`:

- `api/scripts/seed.ts` reads `private/feeds.json` and `private/preferences.json`. Run it again after editing
  either: sources are matched by feed URL, the preference rows are replaced, and a new preferences version
  is recorded. `api/preferences.example.json` shows the format. `private/preferences.md` is the prose the JSON
  was converted from, kept for reference; it is no longer what loads.
- `api/scripts/import-prototype.ts` loads the prototype's items, scores, stories and icons, once, after the
  seed. It leaves existing rows alone.

`wrangler dev` applies migrations to the local database on start.

## Deploying

Every push deploys itself to production: `.github/workflows/deploy.yml` runs `npm run deploy --workspace api`
when a pull request's branch is pushed and again when it merges. That builds the web app, applies new
migrations to the deployed database, then deploys the Worker. Moses decided this on 2026-12-13: he is the only
reader, wants to see a change at once, and would rather a broken one be fixed than wait for CI. Never deploy by
hand.

- A pull request's migration reaches the real database when the branch is pushed, before it merges, so take
  the same care with a migration on a branch as on `main`. With two pull requests open, production holds
  whichever was pushed last until one merges.
- The workflow's Wrangler uses the repository secret `CLOUDFLARE_API_TOKEN`, the only credential in GitHub: an
  account API token made in the Cloudflare dashboard from the "Edit Cloudflare Workers" template with D1 Edit
  added, limited to the "deanmoses.com" account, and stored with `gh secret set CLOUDFLARE_API_TOKEN`. Making
  it is the one dashboard step; Wrangler cannot.
- Scripts that load data (`db:seed`, `db:import-prototype`, `invite`) still run from a Mac where
  `wrangler login` allowed the "deanmoses.com" account.
- `scripts/cloudflare-setup.sh` makes what a deploy does not: so far the D1 database. It is idempotent;
  add a step there, not in the dashboard.
- `api/wrangler.jsonc` names the account, so a Wrangler command cannot reach the gallery's.
- The Worker has no `workers.dev` address and no preview URLs, so `news.deanmoses.com` is its only origin.
- The zone does not redirect plain HTTP, and Wrangler's login cannot change zone settings, so the Worker
  redirects it. That is why every request goes through the Worker, the app's files included.
- The deployed database was loaded on 2026-12-13 with the seed and the prototype import. Run the seed with
  `--remote` again after editing `private/feeds.json` or `private/preferences.json`.

## The page as built

- `GET /api/page` answers every eligible item in the page's order, all three tabs together, and what was left
  out. The browser shows the top of each tab (`web/src/lib/page/sections.ts`) and brings the next in as items
  are cleared, with no further request.
- The ordering rules are `api/src/page/layout.ts`. The order is worked out over everything eligible and what
  the reader has cleared is dropped afterwards, so clearing an item never reshuffles the rest.
- Checked against the prototype on the same 819 items: the same 356 items with the same text, and the same
  order except among equal scores, which the prototype breaks by feed order and this breaks by item id.
- `PUT /api/item-state` marks items read or skipped and `DELETE` undoes it. An item carries the ids of every
  version of its story, so clearing it clears them all.
- Site icons are served from `/api/icon/<host>` and cached by the browser for a week, not inlined.
- "Left out" groups by the score's category.
- Swipe, click and trackpad handling is `web/src/lib/page/swipe.ts`, ported from the prototype.

## Login

Passkeys and a signed session cookie, ported from the gallery's `api/src/auth/`; its `docs/Auth.md` explains
the design. What differs here:

- **Everything under `/api/` needs a session,** reads included, except the health check and the login
  endpoints under `/api/auth/`. A new route is behind login without doing anything. The app's files are
  served to anyone: they hold nothing of the reader's.
- **A write must also come from the site's own origin.** Never change state on a GET.
- **No user is in a migration.** `npm run invite --workspace api -- <name> --remote` adds the user if new and
  prints a one-time, 7-day link that creates a passkey. It is also the way back in after losing every passkey.
- **The session is stateless,** 30 days, renewed daily. To log everyone out, replace the secret:
  `openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET` from `api/`.
- **Local development** reads `api/.dev.vars`, which `scripts/cloudflare-setup.sh` writes. Local origins are
  listed only there and in the tests, so a page on localhost cannot log in to the deployed Worker.
- **Server-rendered SvelteKit was considered and rejected** on 2026-12-13: its Cloudflare adapter sets the
  Worker's entry itself, so the cron trigger and Workflow would need a second Worker.

## Data model

As built, with what differs from the first sketch noted.

- **source**: name, feed URL, kind (`read`, `watch`, `listen`), stance (normal, favourite, exempt) with a
  note, active flag. The feed URL identifies it; several feeds can share a name, as a magazine's sections
  do, and the page should treat those as one source.
- **site_icon**: a favicon per host as a data URL, or null where the site had none.
- **item**: source, title, link, summary, published date, image URL, first-seen time. The id is a hash of
  the link.
- **score**: item, score 0 to 100, category, topic, one-line reason, model, preferences version.
- **story**: label; and **story_item** linking items that cover the same event.
- **item_state**: item, `read` or `skipped`, when. This replaces the prototype's browser storage so all
  devices agree.
- **interest**: name, description, strength, optional end date, optional cap ("at most one on the page"),
  how it is fed (feeds, web search, or both), what it wants (an ongoing trickle or a one-time briefing),
  free-text note. Strength is `priority` for the standing subjects, ranked by position, or `boost` for a
  narrower or passing interest. Every preference table has a position, since order carries meaning.
- **exclusion**: name, description.
- **style_rule**: short free text. A handful of rows.
- **example**: a title, liked or disliked, with a note, and the item when it is one the pipeline collected.
  This is where learning from actions would later plug in.
- **preferences_version**: bumped on any change to the four tables above, so scores record what produced
  them and a change can be undone. Each holds a JSON snapshot of the preferences at that version.
- **user**, **passkey**, **invite**, **spent_challenge**: login, as in the gallery. See Login below.

The scoring prompt is assembled from the interest, exclusion, style rule, example and source-stance rows.
Keep the free-text fields: some of the best rules are nuance that will not fit columns ("local good news
beats distant good news"). Moses expects a later version to let him edit interests from the page, because
some interests last only a few weeks.

Layout rules (tabs, nothing counts) are code, not data.

## The pipeline

Each stage should be a retryable Workflow step, so one slow feed does not sink a run.

1. **Fetch** every active source. Keep items from the last 60 days, at most 12 per source per run.
2. **Store** new items only. Items already seen keep their score and state.
3. **Images.** Use the feed's image; otherwise look up `og:image` or `twitter:image` on the article page,
   reading up to 1.5 MB. Resolve once, at collection time. Fetch each site's favicon once and cache it.
4. **Score** new items in batches of 30. Each result has a score, a category (keep, or a reason for
   leaving out), a topic and a one-line reason.
5. **Group** items that cover the same event. The prototype regroups the whole list every run; the real
   version should match new items against existing stories.

Things the prototype learned the hard way:

- Many podcast feeds give every episode the same link, or none. Fall back to the audio enclosure URL, or
  all but one episode per show is silently lost.
- YouTube feeds (`/feeds/videos.xml?channel_id=...`) carry the thumbnail in `media:thumbnail`; the
  `media:content` entry is the player, not an image. Take the channel id from the channel page's canonical
  link, not from the first id in the HTML, which is often a different channel.
- YouTube descriptions are mostly standing links and promos. Cut at the first URL or promo line; if under
  40 characters remain, show no summary.
- Some feeds have stray whitespace before the XML declaration. Trim before parsing.
- Some sites return 403 to automated requests. Show a plain tile where the image would be; do not work
  around it.
- Strip "The post … appeared first on …" from summaries.

## Scoring

The prompt is in `prototype/score.py` (`SYSTEM`): the model is the editor of a one-reader newspaper, told
to leave an item out when in doubt, with score bands 85–100, 70–84, 50–69 and 0–49, today's date, and the
preferences. Port it faithfully, then change it only with evidence.

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%, rank correlation 0.84, at about a twentieth of the cost. A full rescore costs about 8 cents on
  Haiku and about $1.60 on Opus. A daily run of new items is a fraction of a cent.
- Server-side refusal fallback is not offered on Haiku; the prototype omits it for that model. Check
  current Anthropic documentation for request details before porting, since they change.
- After a preference change, rescore only items that could plausibly be affected.
- `private/scores.py` is an answer key for 217 items (`private/eval_items.json`), and
  `prototype/compare.py` reports agreement with it. The key was scored by Claude, not by Moses, and
  predates several preference changes, so treat it as a rough check. The real test of scoring is Moses's
  reaction to what shows on the page and where.

## Laying out the page

Ordering is separate from scoring.

- Items scoring 50 or more are eligible. Each tab shows only the top of its list: 73 articles, 33 videos,
  30 podcasts. Lower-ranked items move in as the reader clears those above. This matters: he expects
  reading the top to reveal what is beneath.
- To keep a mix, an item loses 5 points per same-topic item and 4 per same-source item among those just
  placed (the last six for topic, four for source). This affects order only.
- A story with several versions shows as one item, led by the best-scored version in each tab. The others
  appear in an "Also:" line directly under the title, each a link, with ▶ marking a video and 🎧 a podcast.
  Dismissing the item dismisses every version in every tab.

## How the page behaves

The reader likes this as it is. Match it; `prototype/build.py` is the reference.

- **Header:** today's date at left in small letter-spaced serif capitals. At right, three icon tabs with
  tooltips: Articles (lines of text), Videos (rounded screen with a play triangle), Podcasts
  (headphones). No title, no rule line. The browser tab title is "Mo News".
- **Articles tab:** the top three as cards with a large image, summary and reason; a thin rule; the next
  thirty as rows with a thumbnail; a thin rule; the rest as a compact two-column list. No section labels.
- **Each item:** site favicon and source name, date, title, the "Also:" line when present, and a one-line
  reason in the accent colour. No scores shown.
- **Dates** read "Dec 7", with the year added when it is not the current year.
- **No image:** a plain tile. Never the site's name in it.
- **Swipe right** means "I've read it" (green); **swipe left** means "I won't read it" (red). The label
  shows while swiping. Past about 110 px the item goes; short of that it springs back. Trackpad swipes
  work too, with a lock so one gesture's momentum cannot remove two items.
- **Click** anywhere on an item opens the article in a new tab.
- **On hover-capable devices,** large round ✓ and ✕ buttons float at the right edge without taking layout
  space. Links beneath their backdrop must stay clickable.
- **After removal** everything moves up, and a "Removed · Undo" toast shows for six seconds.
- **There is no "save for later".**
- **Colours** follow the system's light and dark mode. Green is a muted sage (`#4d7c4a` light, `#6b9460`
  dark); red is `#c0392b` light and `#e05a4a` dark, which he likes.
- A "Left out" section at the bottom, collapsed, lists what was excluded, grouped by reason.

## Later, not now

In no fixed order; let use decide.

- **Search-fed interests.** Some interests will never appear in any feed and need a periodic web search
  whose results go through the same scorer. Some should stay silent until something appears.
- **Editing interests from the page.**
- **A "one dry line" channel** for practical rule changes he wants to know about without a story.
- **Chat access** from claude.ai through an MCP endpoint, for tuning preferences by conversation.
- **Learning from read and skip actions.** See `ideas.md`.
- Newsletters as sources; expiry of items that sit unread.
- It might become a product one day. Do not design for that yet, beyond not painting into a corner.
