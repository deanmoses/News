# News

A personal news reader for one person, Moses. Once a day it collects items from about 80 slow, analytical
sources, has a model score each against his stated preferences, and serves a reading view ranked by how much
he would want to read each item. He opens it with morning coffee, mostly on an iPad, also on iPhone and Mac.

Built: the reading view, login, deploy, the daily pipeline, which runs at 13:00 UTC and adds to the items imported
from the Python prototype it replaced, grouping of items that repeat one another, a status page of its runs,
trials of a change to the preferences, and an MCP server with tools for the feeds and for trials. Not built: what is under Later.
`docs/pipeline.md` covers the pipeline and scoring; `docs/mcp.md` the MCP server; `README.md` covers setting up a checkout.

## Standing rules

- **The repo is public, so no personal details in git:** not in code, example data, fixtures, docs, tests,
  commit messages, pull requests or CI logs. The reader's preferences, interests and source list live only in
  D1; `private/` (git-ignored) is where a copy fetched from the backup goes.
- **Commit and push to `main` without asking.** No pull request: sessions push straight to `main`, which is
  explicit permission for a cloud session too, and the push deploys. See Parallel sessions for how. Only
  admins can; anyone else's change comes by a pull request whose `merge-ok` check passed on a branch up to date with `main`. The repository's
  settings are `scripts/github-setup.sh`.
- **Speed of iteration comes first.** A push deploys; see Deploying.
- **Secrets** live in `.env` and `api/.dev.vars` locally, in Wrangler secrets when deployed. Never print or
  commit them.
- **Keep model spend low.** Score only what is new. Say what a run will cost before a large one.
- **No dashboard clicking.** Everything about the deployment is in config or a script in the repo.

## Words

Use these everywhere: code, API, docs and what the reader sees.

- **The reading view** is the screen he reads on: the three tabs, the sections folded under the articles, and
  the search. It is never "the page". A page is a web page: an article's, the status page, the login page.
- **The cut** is a score of 50 (`CUT`). An item that **made the cut** is in a tab until he closes it or it
  ages out.
- **Left out** is what did not make the cut. **Aged out** is what made it and has since faded below it; the
  reading view lists both under "Left out".
- **Closing** an item is saying "I've read it" or "I won't read it".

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
   A source a reader turned down stays in the database, inactive for them, with the reason why; `GET /api/settings`
   lists them. Read those before suggesting sources, and add one whenever a source is rejected or dropped,
   saying who decided.

## Stack

One Cloudflare Worker at `news.deanmoses.com`, production only, in a Cloudflare account of its own
("deanmoses.com"), which `api/wrangler.jsonc` names. Never touch the Tacocat account, which holds Moses's
gallery.

- `api/`: the Worker. Hono, D1 with Drizzle. It serves the app's files too.
- `web/`: SvelteKit 5 static single-page app. Not server-rendered: the Cloudflare adapter takes over the
  Worker's entry, so the cron trigger and Workflow would need a second Worker.
- `shared/`: what both import, mostly valibot schemas of the API.
- Node 26. Browsers: the latest Safari, Firefox and Chrome only.
- Models: `claude-haiku-5-5` for scoring and grouping; `claude-opus-5-5` only as an occasional check.
- Tests are Vitest: the Worker's run inside workerd against a local D1. No browser tests, no staging, no
  OpenTofu. `web/src/routes/render.test.ts` draws every page in happy-dom, a stand-in for a browser, from made-up
  answers of the Worker: give it a new page, and whatever an answer newly holds.
- A date that crosses the API is a `Day` (`2001-06-15`) or a `Moment` (a UTC timestamp), types of their own in
  `shared/src/dates.ts`, so that one given where the other belongs does not type-check. The columns that reach an
  answer are typed the same way. Make one with `momentOf` or `dayOf`; only a test writes `'2001-06-15' as Day`.

`~/dev/tacocat-gallery-cloudflare` is the reference for approach; read it, never change it.

## Commands

```bash
npm run quality                      # format, lint, type-check, test: what CI runs
npm run dev --workspace api          # the Worker and the built app on localhost:8787; a worktree has its own port
npm run dev --workspace web          # the app with hot reload on localhost:5173, likewise
npm run types --workspace api        # after editing api/wrangler.jsonc
npm run db:generate --workspace api  # write a migration after changing api/src/db/schema.ts
npm run db:rebuild --workspace api -- '<reason>'  # then, if it rebuilds a table others point at, or to add `username`
npm run db:restore:local --workspace api -- <name> <file>  # make a user's local settings match a settings backup
npm run db:copy-production --workspace api         # make the local database a copy of production's, logins aside
npm run invite --workspace api -- <name> --local   # print a one-time link that creates a passkey; or --remote
npm run token --workspace api -- <name> <purpose> --local  # print an access token for a script or session; or --remote
npm run remove-user --workspace api -- <name> --local      # take a user's login away for good; or --remote
npm run session:local --workspace api -- <name>    # print a cookie that logs a browser in to the local Worker for a day
npm run pipeline:local --workspace api             # one pipeline run against the local database; needs the dev server
npm run trial --workspace api -- <file>            # try a proposal for the preferences; see Trials
```

- **No `eslint-disable` comments.** A rule that only holds a style can go off in `eslint.config.ts` without
  asking; say so. Ask before turning off one that catches bugs.
- The pre-commit hook formats and lints staged files. The pre-push hook runs the lint, type check and tests
  that CI runs, since a push to `main` deploys before CI finishes; never skip it with `--no-verify`.
- New checks go in `scripts/lint.sh` or `scripts/test.sh`, never only in a hook or workflow.
- Commit subjects are Conventional Commits; the commit-msg hook refuses anything else.
- Lint's system tools: `brew install actionlint gitleaks shellcheck shfmt`.

## Deploying

A push to `main` deploys to production: `.github/workflows/deploy.yml` builds the app, applies new migrations
and deploys the Worker. It runs beside CI, not after it; the pre-push hook has run the same checks. A push that
changes only markdown does not deploy. Never deploy by hand, and nothing else deploys: not a branch, not a pull
request before it merges.

- One deploy runs at a time. A push that lands during one waits, and replaces any older one still waiting:
  the newest commit on `main` holds every older one, so production is never more than a deploy behind.
- A migration reaches the real database when it is pushed to `main`, a moment before the Worker that uses
  it. Migrations only add, so the Worker still running then is unharmed.
- Each deploy tags its Worker version with its commit.
- The workflow uses the repository secret `CLOUDFLARE_API_TOKEN`: an account token from the "Edit Cloudflare
  Workers" template plus D1 Edit. Making it is the one dashboard step.
- Dependabot's weekly pull requests merge themselves when `merge-ok` passes, majors included
  (`.github/workflows/dependabot-auto-merge.yml`). Their merge does not deploy: an update goes out with the
  next push to `main`. One whose check fails waits for a session to fix it.
- Restoring the settings and making invites and tokens run from Moses's Mac, under his `wrangler login`:
  `db:restore` without `:local`, and `invite` and `token` with `--remote`.
- `scripts/cloudflare-setup.sh` makes what a deploy does not (the database, the session secret,
  `api/.dev.vars`). It is idempotent; add steps there.
- The zone does not redirect plain HTTP, so the Worker does. That is why every request goes through it.

## Parallel sessions

Several Claude sessions work at once, each in its own worktree under `.claude/worktrees/`. The main
checkout stays on `main` with no changes of its own.

- **Work in a worktree.** The desktop app makes one for its sessions. A session that starts in the main
  checkout makes its own before changing anything, and works only there:
  `git fetch origin && git worktree add .claude/worktrees/<name> -b <branch> origin/main`.
- **To run a worktree's app locally,** run `scripts/worktree-setup.sh` in it first: it installs, and copies the main
  checkout's `api/.dev.vars` and local database. It also gives the worktree ports of its own, so any number serve at
  once; the main checkout keeps 8787 and 5173. Start the server with the desktop app's preview (`worker`), which runs
  the worktree the session is in, or with `npm run dev --workspace api` there. A session that started in the main
  checkout and made its own worktree uses the command: its preview is the main checkout's.
- **A checkout's ports are written in one place,** `LOCAL_ORIGINS` in its `api/.dev.vars`, and scripts read them through
  `api/scripts/local.ts`: never write a port into one. The preview can only read `.claude/launch.json`, so the setup
  script changes that too, and has git overlook the change in that worktree (`git update-index --skip-worktree`).
  To commit a change to that file, or when a rebase says it would be overwritten, undo that first:
  `git update-index --no-skip-worktree .claude/launch.json && git checkout .claude/launch.json`. Run the setup
  script again afterwards.
- `npm run session:local --workspace api -- <name>` prints a cookie that logs a browser without a passkey in. A browser
  shares cookies between all ports of localhost: logging in at one checkout replaces the session at the others, and
  logging out ends it at all of them. The secret is the same in each, so one login is good wherever that name is a user.
- Never switch branches, stash or commit in another checkout.
- **To land a change,** make it one Conventional Commit on top of the latest `main` and push it there:
  `git fetch origin main && git rebase origin/main`, then `git push origin HEAD:main`. The pre-push hook runs
  the checks first, about a minute. A push refused because another session pushed meanwhile: rebase again
  and push. Push each change as soon as it works rather than holding several: what waits only collides more.
- **When the rebase stops on `api/migrations/meta/_journal.json`,** another session pushed a migration
  first. Settle `api/src/db/schema.ts` to hold both changes, then `npm run db:regenerate --workspace api`
  makes this change's migration again on top of the other's; `git add api && git rebase --continue`. It
  says what to do about a `-- non-additive:` line and the local database.
- **After pushing,** look at CI's run for the commit on `main`. If it fails, fix it forward at once: the
  change is already in production.
- **Then** run `git pull --ff-only` in the main checkout. A session the desktop app did not start removes its
  worktree and local branch from there: `git worktree remove .claude/worktrees/<name>` and
  `git branch -D <branch>`. A desktop-app session leaves its worktree alone: the app locks it while the
  session is open and removes it when the session is archived.
- `scripts/clean-worktrees.sh` removes any worktree and local branch whose work has reached main, unless
  locked, changed or in use. A hook runs it as every session starts.

## Database

`api/src/db/schema.ts` is the source of truth, and its comments describe each table. Never hand-write or
edit a migration; lint fails when migrations and schema disagree. Migrations only add: a removal says why
on a `-- non-additive: <reason>` line.

Every rule about a single row is a check constraint, tested in `api/test/db/constraints.test.ts`. SQLite
cannot add a check to a table that exists, so drizzle-kit rebuilds the table: copy the rows to a new one,
drop the old, rename the new. D1 always enforces foreign keys, which makes that rebuild wrong for a table
others point at, and lint refuses it:

- **`item` and `story` cannot be rebuilt.** Dropping either deletes every score, item state and story
  membership with it. Give a new column its rule in the code that writes it, and say so in its comment.
- **`source`, `user` and `preferences_version`** can be: right after `npm run db:generate`, run
  `npm run db:rebuild --workspace api -- '<reason>'`. It rewrites drizzle-kit's rebuild in the newest migration
  into the order D1 can run (`api/src/db/rebuild.ts` says why) and heads it with `-- non-additive: <reason>`.
  Try it on a local database with rows in every table first.
- **A new table that takes over columns of another for each reader,** as `follow` did of `source`, needs the command
  too, without a reason: it fills the table from those columns for the first user.
- **A table that gains a `username`** is rebuilt too, and needs the same command: drizzle-kit copies the new column
  from the old table, which has none, and the command gives the rows to the first user instead. Give the table
  `readerCheck()` in the schema, or drizzle-kit adds the column in place, which SQLite refuses.

No personal row is in a migration. The sources and preferences are the reader's settings, and the database is
their only home: `shared/src/settings.ts` describes each field once, `GET /api/settings` answers them all, and
everything that reads or changes them is in `api/src/settings/` (deanmoses/News#82 is the design). The daily
run backs them up as one file a reader (`docs/pipeline.md`), and `npm run db:restore --workspace api -- <name> <file>`
makes that reader's settings match such a file: the way back from a loss, never the way to make a change.
`api/settings.example.json` shows the file. Preferences are rows (interest, exclusion, style rule, example, and the text
about the reader), each one reader's,
and each change to a setting is a row in `settings_change`; `GET /api/settings/changes` lists a reader's own, with the
pipeline's and restores. A
`preferences_version` is written only by scoring, when what it is about to tell the scorer differs from the
latest version (`api/src/settings/version.ts`), so scores know what produced them and a sitting's edits are
one version.

## Settings

The reader's sources and preferences change only through operations under `/api/settings/`, each of which
does one thing, refuses a body with a key it does not know, takes an optional `why`, and stores the change
with its `settings_change` row in one batch. Paths are in `shared/src/api.ts`, bodies in
`shared/src/settings.ts`, routes in `api/src/routes/settings.ts`, and the logic in `api/src/settings/`, as
functions that take who is acting, so that another way in calls the same ones. Add an operation there, never
a write to these tables anywhere else.

- **Sources** (`sources.ts`): a feed is everyone's, in `source`; whether a reader follows it, why not, and their stance
  on it are theirs, in `follow`. `feedsOf()` in `feeds.ts` reads the two as one `Source`, the feed as that reader has it.
    - `POST /api/settings/sources` adds one, which the reader then follows, asking its feed once and refusing what is not a
      feed; with `inactiveReason` it is recorded as turned down, unasked. A feed another reader added is followed as it is.
    - Under `/api/settings/sources/:id`, PUT `name`, `kind` or `cadence` changes that one thing for everyone, as PUT and
      DELETE `apple-podcasts-id` do; PUT and DELETE `inactive` (PUT needs `reason`) and `stance` are the reader's own.
    - A feed's address never changes, for anyone: one that has moved is added as a new source. Nothing deletes a source.
    - The pipeline collects a feed while any reader follows it, removed users aside.
    - Setting a stance sets it on every feed the reader has of that name. Renaming a feed changes nobody's stance.
- **About the reader** (`about.ts`): PUT `about` sets the text the scorer is told before the lists, who they are as a
  reader and how they mean to be served, and DELETE takes it away. Try a change to it first, as to any preference. Having
  one is also what puts a reader on the scoring prompt (`api/src/pipeline/prompt.ts`), whose own words name no reader and
  no subject. One without is scored by the former prompt, kept to the letter in `api/src/pipeline/former.ts`; that file
  goes once every reader has a text.
- **What the scoring prompt is told** (`docs/pipeline.md`): the text, the interests as likes, most liked first, the
  exclusions as dislikes, and the favourite sources. A reader's dislikes, in their order, are also the reasons "Left
  out" is grouped by, so put the most disliked last. Everything from an `exempt` source is shown. Style rules, examples,
  a stance's note, and an interest's `strength` and `itemCap` reach only the former prompt, and go with it.
- **Preferences** (`lists.ts`), each list one reader's and its names unique to it: `interests`, `exclusions`, `style-rules` and `examples` each have POST to
  add a row at the end, PATCH `/:id` to edit the fields given (null clears one), DELETE `/:id`, and PUT
  `order` with every id of the list, each once.
- No operation rescores: a change bears on what is scored after it. `POST /api/runs` takes `rescore`, the ids
  of sources or `readingView`, to score again what a change bears on, and `GET /api/runs/rescore` counts it
  first (`docs/pipeline.md`).

## Trials

A change to the preferences is tried before it is made (deanmoses/News#96 is the design). A trial is a
proposal, the scores it gives what the reading view could show, and nothing else: no setting and no live score
changes until it is accepted. The code is `api/src/trial/`, the shapes `shared/src/trial.ts`.

- `POST /api/trial` takes `about`, the text about the reader or null for none, and any of `interests`, `exclusions`, `styleRules` and `examples`, each the whole list as it would
  be, in the shape `GET /api/settings` answers: a row with an `id` is that row, one without is new, one left out is
  removed. It replaces a trial that has finished and is refused while one is scoring. A reader has at most one.
- A Workflow of its own, `news-trial`, scores what a rescore of the reading view would, into `trial_score`. It
  is not a run: it is not on the status page. About eight cents per hundred items, and a quarter of an hour for all of
  them; two cents for a reader still scored the former way.
- `GET /api/trial` answers how it stands and, once scored, what would now make the cut, no longer make it and
  move, with both scores of each. Scores are in that answer for whoever is tuning; the reading view still
  shows none.
- `GET /api/trial/reading-view` is `GET /api/reading-view` under the trial. Every read of the reading view
  goes through `scoredRows()` in `api/src/reading-view/read.ts`, which takes a trial's judgment of an item
  where it has one and the live score where it has not, as for an item the reader closed or one collected
  since.
- A trial scores as the daily run does, by the same code (`judgeOf` and `scoreEach` in `api/src/pipeline/scoring.ts`).
- `POST /api/trial/accept` makes the proposed text and lists the reader's, through the settings' own operations with the
  trial's note as their `why` (`matchRows` in `api/src/settings/lists.ts`), copies the trial's scores over the
  live ones and removes the trial, so the reading view is the one the trial showed and nothing is scored
  twice. It is refused once the preferences differ from what they were as the trial started. `DELETE
/api/trial` rejects it.
- **From a session:** `npm run trial --workspace api -- settings private/proposal.json` writes the preferences as they are;
  edit that file, then `npm run trial --workspace api -- private/proposal.json --note='<why>'` starts a trial, waits
  and prints what it would change, each item with its score now and under the trial. `-- show`, `-- accept` and
  `-- reject` do those; `--local` talks to the local Worker. It sends `NEWS_TOKEN`, an access token, from the
  environment or `.env`. What it prints is personal: never paste it into anything git or GitHub keeps.
- **From Claude over MCP:** `get_preferences`, `try_preferences` and `get_trial` (`api/src/mcp/tools/trial.ts`) do the same
  without a token.
- **Say what a trial costs before starting one,** and never accept one the reader has not seen: accepting is his.
- **The preview:** `/?trial=<id>` is the reading view under the trial, with a bar over it that names the trial
  and has Accept and Reject (`web/src/lib/reading-view/TrialBar.svelte`); either loads the reading view afresh
  as it then is. The route's loader reads `trial` from the address without depending on it, and every place in
  the reading view keeps it (`web/src/lib/reading-view/place.ts`). Without it the reading view says nothing of
  a trial; an address naming one that is gone says so.

## Login

Passkeys and a signed, stateless session cookie, ported from the gallery's `api/src/auth/`.

- Everything under `/api/` needs a session except the health check and `/api/auth/`. A new route is behind
  login without doing anything. Outside it, `/mcp` takes only tokens of its own (see MCP).
- Anything that is not a browser sends an access token in place of a session, as `Authorization: Bearer <token>`
  (`api/src/auth/tokens.ts`). A token is a user's, and is `full` or only reads. The `token` command prints one once
  and the database keeps its hash; `--read` and `--days=<count>` narrow it, `--revoke` deletes it, `--list` shows
  every token with when it was last used, and making one for a purpose that has one replaces it. Keep a token where secrets are kept, never in the repo.
- A write must come from the site's own origin. Never change state on a GET.
- No user is in a migration. The `invite` command adds a user and prints a 7-day link that creates a
  passkey; it is also the way back in after losing every passkey.
- A name that is not a user's gets no further than a missing session, however good its cookie: `isUser`
  (`api/src/auth/users.ts`) is asked on every request, at `/mcp` too. The `remove-user` command marks a user removed,
  which ends their sessions and connected apps at once, and deletes their passkeys, invites and tokens. It cannot be
  undone: the row stays for the record of changes, and no command gives the name a login again.
- To log everyone out, replace `SESSION_SECRET`. Apps connected through MCP stay connected: the status
  page ends those.
- Local origins are listed only in `api/.dev.vars` and the tests.

## MCP

Claude and apps like it connect at `/mcp`, sign in by OAuth on a page of the Worker's own, `/oauth/authorize`, and are
given tools (`api/src/mcp/`). Read `docs/mcp.md` before touching it or adding a tool: its rules keep it fit for several
readers. A connection is a user's, reads or also changes, and is ended from the status page
(`GET` and `DELETE /api/connections`).

## The reading view

The reader likes how it behaves; change it only when he asks.

- `GET /api/reading-view` answers every item that made the cut in order, all three tabs, plus what was left
  out, reading only items young enough to make the cut. The browser shows the top of each tab
  (`web/src/lib/reading-view/sections.ts`) and brings the next in as items are cleared.
- Ordering is `api/src/reading-view/layout.ts`: items that made the cut, with a penalty for repeating a topic
  or source, one item per story per tab. It is worked out before cleared items are dropped, so clearing never
  reshuffles the rest.
- Where an item stands (made the cut, left out, aged out, read or not) is `api/src/reading-view/standing.ts`,
  which the reading view and the search both ask. A story closes as one: closing any version closes every
  version, whether or not it made the cut, including one that joins later, and restoring one restores them
  all. Add no second answer elsewhere.
- Nothing expires outright: a score fades with age instead. An item keeps its full score for 10, 21 or 90
  days from when it was first seen, by its source's cadence (daily, weekly or monthly),
  then loses 2 points a day until it drops below 50. When in doubt about a cadence, and for evergreen
  writing, choose the slower.
- `PUT` and `DELETE /api/item-state` mark and unmark. An item carries the ids of every version of its story.
- What a reader closes is theirs alone: `item_state` is keyed by reader and item, and everything that reads it joins by
  `closedBy(reader)` in `api/src/reading-view/link.ts` or names the reader itself. Test a change to it with two readers,
  as `api/test/integration/two-readers.test.ts` does. Preferences are each reader's own too, but scores are
  still everyone's, made by the first user's preferences (deanmoses/News#74).
- Under the articles tab's items are three folded sections. "Left out" holds what did not make the cut or has
  aged out and was never closed, grouped by reason: "Lower ranked" first, then "Aged out", which is what made
  the cut and faded below it, best scored first with no reason line, then the reader's dislikes in their order. A
  left-out item swipes away as one in the tabs does.
- "I've read" and "I won't read" follow it: what the reader closed each way, latest first, with a quiet
  heading per day. A swipe either way restores an item, as does the ↩ a mouse's hover shows, to wherever it
  now belongs: the tabs, or "Left out" if it did not make the cut or has aged out. `GET /api/closed` answers
  either list a hundred at a time, one row per story, when its section is first opened. Neither shows a count,
  and no row carries a ✓ or ✕.
- The magnifier at the header's far right, after the tabs, opens a search over every scored item, whatever
  became of it. `GET /api/search` matches each word in a title, summary or source name, and what it finds is
  laid out as the reading view is, by the reading view's own components: what made the cut, then "Left out"
  with its reasons, "I've read" and "I won't read" with their days, at most a hundred in each. A section with
  nothing found is not shown, the rest start open, and the search does not remember what was folded. A found
  item swipes as it would where it lives.
- The tabs' compact list, Left out, the two closed lists and the search all draw their rows with
  `web/src/lib/reading-view/Line.svelte`, so each swipes, shows its buttons on hover and opens on a click the
  same way. Keep it so.
- Swipe left or ✓ means "I've read it", swipe right or ✕ means "I won't read it": say it that way wherever the
  reader sees it, and "Restore" for undoing either. `web/src/lib/reading-view/Swipe.svelte` makes the element
  it is put in swipeable and draws the overlay and buttons; `swipe.ts` is the gesture alone.
- `web/src/lib/reading-view/reading.svelte.ts`, which has tests, alone holds what the server answered: the
  reading view, the two closed lists and what a search found. It closes an item, undoes that and restores one,
  and every list is the server's answer with what the reader has done since laid over it, so a move shows at
  once in every section. The route and the components only draw it: give none a copy of its own to keep in
  step.
- When an item leaves a list or comes back to one, what is under it slides into place over 180 ms:
  `web/src/lib/reading-view/closeUp.ts`, attached to each list's container. Cards and the lines of the
  two-column list do not, and nothing moves for a reader who asked their device for less motion.
- The address holds the tab and the search (`/?tab=watch`, `/?q=tea`; `web/src/lib/reading-view/place.ts`),
  and the route reads both from it. The articles are where the reading view starts: leaving them for another
  tab, and opening the search, are each a step the browser's Back undoes, so Back from either other tab is the
  articles. Going between the other two tabs, and typing, replace the current step. Keep neither in state of
  its own.
- A podcast episode opens only in Apple Podcasts, and one the pipeline has not found there is not shown
  anywhere. The pipeline finds each podcast's show there itself, by its name and latest episodes, so adding a
  podcast takes only its feed; one it cannot find is named on the status page (`docs/pipeline.md`). Every list
  reads its items through `shownItems()` in `api/src/reading-view/link.ts`, which holds that rule; the reading view alone reads every version, for where a story stands, and drops what `canOpen` says it cannot show.
  On a Mac the browser follows the episode's `podcasts://` address so the Podcasts app opens it
  (`web/src/lib/reading-view/opening.ts`); every link and click goes through that file.
- No scores shown, no section labels, no site name in an image's place. Dates read "Dec 7".
- The M at the top left has a warning beside it when all is not well, and no date: its tooltip names the day of
  the pipeline's latest run. It links to `/status`, which lists the latest runs with what went wrong in each and has a "Run now" button. Errors
  show there, never in the reading view. `docs/pipeline.md` says what counts as well.

## Later

Ideas for future work live in GitHub issues, free of personal details. To give a sense of future direction:

- [#74](https://github.com/deanmoses/News/issues/74) Several end users, each with their own feed selection and preferences.
- [#75](https://github.com/deanmoses/News/issues/75) Read and skip actions teach the ranker, which proposes
  preference changes in plain English for the reader to accept.
- [#76](https://github.com/deanmoses/News/issues/76) Search-fed interests: a periodic web search for interests no
  feed covers, scored like feed items.
- [#77](https://github.com/deanmoses/News/issues/77) Edit interests from the app, each change a preferences
  version.
- [#78](https://github.com/deanmoses/News/issues/78) A "one dry line" channel for practical rule changes the
  reader may have to act on.
- [#79](https://github.com/deanmoses/News/issues/79) Tools for tuning preferences by conversation, on the MCP server,
  after #74.
- [#80](https://github.com/deanmoses/News/issues/80) Newsletters as sources.
- [#97](https://github.com/deanmoses/News/issues/97) Embeddings-based grouping of articles, when the pool outgrows one request.
