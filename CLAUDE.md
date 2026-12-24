# News

## What the project is

This is a **slow newsreader** service. Traditional feed readers show everything, newest first. News apps attempt to keep
you clicking regardless of whether it's healthy. This one's different: it tries to give you only what you will most want
to read, regardless of how new it is, and then stops.

### Principles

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

### Users

Users are invited by Moses.

- **Per-user:** which sources they follow and the priority of each, which other users they follow, preferences, scores,
  trials, what they opened and closed and the record of their changes.
- **Globally shared:** the feeds and their details, the stories, their clusters, the pictures and the runs.

## Words

Use these everywhere: code, API, docs and what the user sees.

- **A user** is a person who reads here. **The reader** is this product, a feed reader: never call a person that. Code calls
  the name that says whose something is `username`. The prompts alone still say reader of a person, since their wording is
  measured.
- **The reading view** is the screen a user reads on: the tabs, the sections folded under each of them, and
  the search. Never "the page": a page is a web page, such as an article's, the status page or the login page.
- **A story** is one article, video or podcast episode. Say it on screen and to Claude over MCP, never "item"; "article" is only
  for a written one. Code, and the fields of what the API answers, call a story an `item`.
- **A cluster** is several stories that repeat one another. No screen names it. The database alone calls it by an older word:
  the tables `story` and `story_item`.
- **The cut** is a score of 50 (`CUT`). A story that **made the cut** is in a tab until the user closes it or it ages out.
- **Left out** is what did not make the cut. **Aged out** is what made it and has since faded below it; the
  reading view lists both under "Left out".
- **Likes** and **dislikes** are the two lists of preferences, beside the text about the user. A source's **priority** is
  **favorite**, **always shown** or normal. The scoring prompt alone keeps some older words (`api/src/pipeline/prompt.ts`).
- **Closing** a story is marking it one of two ways, `read` or `skipped` in the code, the API and these docs. What the user sees
  them called, "Like" and "Nope" for now, is in `web/src/lib/wording.ts` alone and will change again.

## Standing rules

### Product

- Show the headline, summary, image and link only, never the article's text: reading happens on the publisher's site.
  Never work around a site that blocks automated requests or a paywall.
- Finding sources is part of the value. Before suggesting any, read the ones already turned down, with their reasons, in
  `GET /api/settings`. Record each one rejected or dropped, saying who decided.

### Safety and money

- **The repo is public, so no personal details in git:** not in code, example data, fixtures, docs, tests,
  commit messages, pull requests, issues or CI logs. A user's news preferences and news source list live only in
  D1, but for the ready-made ones Moses chose to share; `private/` (git-ignored) is where a copy goes.
- **Secrets** live in `.env` and `api/.dev.vars` locally, in Wrangler secrets when deployed. Never print or commit them.
- **Keep model spend low.** Score only what is new. Say what a run or a trial will cost before starting a large one.
- **Never write to the sources or preferences tables directly.** They change only through `/api/settings/`.

### Code

- **Speed of iteration comes first.**
- **Never mix users' data.** Any query on per-user data must filter by user. Test it with two users, `ada` and `grace`, to
  prove that neither sees or changes the other's. The one exception: everyone is told what a user marked
  `read`, and nothing else (`.claude/rules/reading-view.md`).
- **No dashboard clicking.** Everything about the deployment is in config or a script in the repo.
- **Never hand-write or edit a migration.**
- **No `eslint-disable` comments.** A rule that only holds a style can go off in `eslint.config.ts` without
  asking; say so. Ask before turning off one that catches bugs.
- New checks go in `scripts/lint.sh` or `scripts/test.sh`, never only in a hook or workflow.
- A date that crosses the API is a `Day` (`2001-06-15`) or a `Moment` (a UTC timestamp), distinct types in
  `shared/src/dates.ts`. Make one with `momentOf` or `dayOf`; only a test writes `'2001-06-15' as Day`.

## Where things are

Rules for an area are in `.claude/rules/`. Each loads by itself when a file it covers is opened with the Read tool or a plain
`cat`, but not by a search, a pipe or several commands in one. **So read the area's file yourself before planning or changing
anything there, unless it is already in context.**

| Area                                                                             | Code                                | Rules                            |
| -------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------- |
| Schema, migrations, constraints                                                  | `api/src/db/`, `api/migrations/`    | `.claude/rules/database.md`      |
| Daily and hourly runs: fetch, score, group, images, backup                       | `api/src/pipeline/`                 | `.claude/rules/pipeline.md`      |
| Sources and preferences                                                          | `api/src/settings/`                 | `.claude/rules/settings.md`      |
| Trying a change to the preferences                                               | `api/src/trial/`                    | `.claude/rules/trials.md`        |
| Passkeys, sessions, access tokens                                                | `api/src/auth/`                     | `.claude/rules/login.md`         |
| MCP server                                                                       | `api/src/mcp/`                      | `.claude/rules/mcp.md`           |
| What notifies Moses of a failure                                                 | `scripts/cloudflare-setup.sh`       | `.claude/rules/notifications.md` |
| Reading view, search, and the status, sources, people, prefs and assistant pages | `api/src/reading-view/`, `web/src/` | `.claude/rules/reading-view.md`  |
| Svelte components and CSS                                                        | `web/src/`                          | `.claude/rules/svelte.md`        |

- `shared/src/`: what the Worker and the app both import, mostly valibot schemas. `shared/src/api.ts` lists every endpoint.
- `docs/operations.md`: running the pipeline by hand, restoring a backup, worktree trouble, a new Cloudflare account.
- `docs/scoring-evidence.md`: what was measured about scoring and grouping. Read it before changing a prompt or a model.
- The `tune-preferences` skill: changing what the user is shown, through a trial.

## Stack

One Cloudflare Worker at `news.deanmoses.com`, production only, in an account of its own ("deanmoses.com"), which
`api/wrangler.jsonc` names. Never touch the Tacocat account, which holds Moses's gallery.

- `api/`: the Worker. Hono, D1 with Drizzle, two Workflows. It serves the app's files too.
- `web/`: a static single-page app in SvelteKit with Svelte 5. Not server-rendered: the Cloudflare adapter takes over the
  Worker's entry, so the cron trigger and Workflows would need a second Worker.
- Node 26. Browsers: the latest Safari, Firefox and Chrome only.
- Models: `claude-haiku-5-5` for scoring and grouping; `claude-opus-5-5` only as an occasional check.
- Tests are Vitest; the Worker's run inside workerd against a local D1, but for `api/test/unit/`, in Node. No browser tests, no staging, no OpenTofu.

`~/dev/tacocat-gallery-cloudflare` is the reference for approach; read it, never change it.

## Commands

Each script's header says what it does and its flags.

```bash
npm run quality                             # format, lint, type-check, test: what CI runs
npm run dev --workspace api                 # the Worker and the built app; localhost:8787, or a worktree's own port
npm run dev --workspace web                 # the app with hot reload; localhost:5173, likewise
npm run types --workspace api               # after editing api/wrangler.jsonc
npm run db:generate --workspace api         # write a migration after changing api/src/db/schema.ts
npm run db:copy-production --workspace api  # make the local database a copy of production's, logins aside
npm run session:local --workspace api -- <name>  # print a cookie that logs a browser in to the local Worker
npm run pipeline:local --workspace api      # one pipeline run on the local database; needs the dev server, costs money
npm run trial --workspace api -- <file> --note="<why>"  # try a proposal for the preferences
npm run invite --workspace api -- <name> --local             # a link that creates a passkey; or --remote
npm run token --workspace api -- <name> <purpose> --local    # an access token for a script; or --remote
npm run remove-user --workspace api -- <name> --local        # take a login away for good; or --remote
```

- `invite`, `token` and `session:local` make a user of a name that is not one yet, so a typo makes a stray user.
- What reaches production from a terminal (`--remote`, `db:restore`, `db:copy-production`) runs on Moses's Mac, under
  his `wrangler login`.

## Landing a change

**Commit and push to `main` without asking,** once the work is done. No pull request: that is explicit permission, for
a cloud session too. The push deploys.

Several Claude sessions work at once, each in its own worktree under `.claude/worktrees/`. The main checkout stays on
`main` with no changes of its own. Never switch branches, stash or commit in another checkout.

1. **Work in a worktree.** The desktop app makes one for its sessions. A session that starts in the main checkout makes
   one first: `git fetch origin && git worktree add .claude/worktrees/<name> -b <branch> origin/main`.
2. **To run the app there,** run `scripts/worktree-setup.sh` first. Then start the desktop app's preview (`worker`), or, in a
   worktree the session made itself, `npm run dev --workspace api`. Never write a port into a script:
   `api/scripts/local.ts` reads the checkout's own.
3. **Push each change as soon as it works,** as one commit on the latest `main`:
   `git fetch origin main && git rebase origin/main`, then `git push origin HEAD:main`. The pre-push hook runs the
   checks, about a minute; never skip it with `--no-verify`. Refused because another session pushed: rebase and push again.
   Commit subjects are Conventional Commits of type feat, fix, docs, style, refactor, test or chore, at most 72 characters.
4. **Look at CI's run** for the commit on `main`. If it fails, fix it forward at once: the change is already live.
5. **Run `git pull --ff-only` in the main checkout.** A desktop-app session leaves its worktree alone; any other removes its
   own from there, with `git worktree remove` and `git branch -D`.

A push to `main` is the only way to deploy (`.github/workflows/deploy.yml`): it applies new migrations, then deploys the
Worker. It runs beside CI, not after it, and a push of only markdown deploys nothing. Never deploy by hand.

Dependabot's minor and patch pull requests, and its GitHub Actions ones, merge themselves when CI passes on a branch that
holds `main`, which is often not until the weekly session asks Dependabot to catch up, and go out with the next push. A major, a minor of a package at 0.x, or one that fails, waits for the `bump` skill, which a weekly session runs: it reads each update's release notes against the code.
Use it for any dependency update.

## Docs

Only Claude reads them. Keep them true, short and in one place each.

- Say here only what every session needs. An area's rules go in its file in `.claude/rules/`, procedures in `docs/` or a skill.
- Write what code cannot say: decisions, reasons, traps, what not to do. What a comment, a type or a script's header says
  well is left there, and not repeated.
- Change the doc in the commit that makes it wrong. Lint fails on a path or npm script that is not there.
- Future work is in GitHub issues, free of personal details; list them with `gh issue list`. Close one when it is built.
