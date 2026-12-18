# Operations

Procedures for when they are needed. Commands run from `api/` unless they name a workspace.

## The pipeline by hand

```bash
npm run pipeline:local                                  # local; needs `npm run dev` running
npx wrangler workflows trigger news-pipeline            # production: the daily run, for everyone
npx wrangler workflows trigger news-pipeline '{"username":"<a user>"}'  # one user's run
npx wrangler workflows instances describe news-pipeline # what the latest run did, step by step; or --local
```

`trigger` takes parameters as JSON, and `--local`:

- `'{"username":"<a user>","rescore":{"sources":["A Source"]}}'` scores that source's items again for them, and
  `'{"username":"<a user>","rescore":{"readingView":true}}'` what their reading view could show. `.claude/rules/pipeline.md` says what scoring costs; say it first.
- `'{"group":true}'` asks for grouping though there is nothing new to group.

- `'{"retry":[3,12]}'` asks those feeds again for everyone who follows them, by id, as the hourly run does.

A run for a user who has one going fails at its first step and does nothing.

Which sources are failing, why and since when, of everyone's: `SELECT * FROM source_retry`. What they answered before that is in
the Worker's logs.

To undo a wrong cluster, delete its row, which is in the table `story`. Its items stand alone again, and the model may group them again:
`npx wrangler d1 execute news --remote --command "DELETE FROM story WHERE id = 7"`.

## Restoring

The whole database, to any minute of the last 30 days: `npx wrangler d1 time-travel restore news --timestamp=<RFC 3339 time>`.

One user's sources and preferences, from the backup the daily run keeps:

```bash
npx wrangler r2 object get news-backup/latest/<user>/settings.json --remote --file ../private/settings.json
npm run db:restore -- <user> ../private/settings.json  # or db:restore:local
```

- They have to be a user there already. Their preferences are replaced, and they no longer follow a source the file does not list.
  Nothing of another user's changes, and only they see the restore in their record of changes.
- Feeds are matched by address, the one in the file or the one a feed has moved to since. One that is missing is added with the details in the file; one that is there stays as it is, so its name,
  kind, cadence and Apple Podcasts id are not put back.
- Into an empty database, restore the newest file first, since its feeds' details are the ones that stay.
- A user who has set nothing has no file.
- For an older copy, put `history/<time>/` in place of `latest/`. Wrangler cannot list a bucket: the times are in the dashboard's view
  of it, and in each run's log line, as `settingsBackedUp`.
- Entries from before 15 December 2026 have no user in the path. Earlier ones still are two files, `feeds.json` and `preferences.json`, which only a script in the repository's history loads.

## Notifications

What notifies Moses, and why, is in `.claude/rules/notifications.md`.

- **To look into one:** it names an issue of the Worker `news`, in its Issues tab in the Cloudflare dashboard, or over the Cloudflare MCP server at
  `/accounts/<account>/workers/observability/issues`. An occurrence is kept for seven days.
- **To test them:** `npx wrangler workflows trigger news-pipeline '{"test":true}'`. The run refuses its parameters before it touches anything.
  Only the first notifies, and then one after twelve hours without another.
- **To make the webhook again:** on the Pushover dashboard, under Your Webhooks, one that sends as the application Mo News, with the title
  `🔴 Mo News` and the body `{{text}}`. Put its URL in `.env` as `PUSHOVER_4_MOSES_WEBHOOK`, delete the webhook `Pushover` and its policy in
  Cloudflare, run `scripts/cloudflare-setup.sh`, and take the line out of `.env` again.

## Worktrees

`scripts/worktree-setup.sh` installs, copies the main checkout's `api/.dev.vars` and local database, and gives the worktree ports of its
own, written in `LOCAL_ORIGINS` in its `api/.dev.vars`. The main checkout keeps 8787 and 5173.

- **`.claude/launch.json` is changed too,** and git told to overlook it. To commit a change to that file, or when a rebase says it would be
  overwritten, undo that first, and run the setup script again afterwards:
  `git update-index --no-skip-worktree .claude/launch.json && git checkout .claude/launch.json`.
- **The desktop app's preview** runs the worktree the session started in. A session that started in the main checkout and made its own
  worktree has to use `npm run dev --workspace api` there instead.
- **A browser shares cookies between all ports of localhost:** logging in at one checkout replaces the session at the others.
- `scripts/clean-worktrees.sh` removes worktrees and branches whose work has reached main. A hook runs it as a new session starts.

## Adding a user

Only when Moses says so. `npm run invite --workspace api -- <name> --remote` answers a link that creates their passkey. The name is for
good, since everything of theirs is kept by it. They start with nothing: once logged in they connect Claude, as below, and ask it to
help them set up. Their first check scores everything their sources have that could still be shown, and takes minutes; `check_now` says
what it costs them, up to about 25 cents for someone who follows most sources.

## How fast the reading view loads

Each load of the page reports when its parts were over (`shared/src/load-time.ts`), and the Worker logs it. `shown` is the one to
hold under a second. To see them as they come, from `api/`:
`npx wrangler tail --format json | jq -c '.logs[].message[] | select(.event? == "load_time")'`

The tail goes quiet within minutes without saying so: start it afresh right before the loads it is to show.

## Connecting Claude to the MCP server

In Claude's settings on the web, under Connectors, add a custom connector with the address `https://news.deanmoses.com/mcp` and nothing
else. The approval page wants the site's passkey and asks whether Claude may make changes or only read. It is then in the phone's app
too. In Claude Code: `claude mcp add --transport http news https://news.deanmoses.com/mcp`, then `/mcp` to sign in. `/assistant` lists
the apps a user has connected and disconnects them.

The connector's icon in Claude is the one Google has for `deanmoses.com`, where the Worker serves a page for it
(`api/src/routes/root-domain.ts`). `https://www.google.com/s2/favicons?domain=deanmoses.com&sz=64` shows what that is. Once it is
right and Claude still shows the old one, remove the connector and add it again.

To try a tool by hand, run the Worker locally and add `http://localhost:8787/mcp`, with the worktree's own port, to Claude Code the same
way. The approval page needs a session, which `npm run session:local` prints. Claude's own apps cannot reach a local address.

## Crawlers

`web/static/robots.txt` turns every crawler away but the search engines, which have to fetch to see the `noindex` that keeps the site out
of their results. Cloudflare's "Enable Bot Preference Sync" is on for the zone, and adds nothing while its AI crawler policies (Search, Agent, Training)
all allow. Leave them so: once one blocks, it puts rules of its own above ours that allow everything to `User-agent: *`, and between that
and our `Disallow: /` a crawler takes the `Allow`.
`deanmoses.com` has no file, so Cloudflare answers there with its default text, which turns nobody away: Google has to fetch the icon.

## A Cloudflare account of its own

`scripts/cloudflare-setup.sh` makes what a deploy does not, and is idempotent: add steps there. `.env` at the root holds
`CLOUDFLARE_API_TOKEN` and `ANTHROPIC_API_KEY`. The token is an account token from the "Edit Cloudflare Workers" template plus D1 Edit;
making it, and turning R2 on, are the two dashboard steps. The account must be on Workers Paid: the free plan's 10 ms of compute per
Workflow step does not fit parsing a feed.

1. Change the names: the account, database and KV ids, hostname and `SITE_ORIGIN` in `api/wrangler.jsonc`; the site's address in
   `api/scripts/invite.ts`, `api/scripts/trial.ts` and `.github/workflows/deploy.yml`; `SUBDOMAIN` in the setup script.
2. Run the setup script, deploy once, and run it again: a secret can be set only on a Worker that exists.
3. Make the token the repository secret `CLOUDFLARE_API_TOKEN`, and run `scripts/github-setup.sh` for the repository's settings.
