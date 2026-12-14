# The pipeline

Built, except grouping. It replaced a Python prototype: `prototype/` in the repository's history, removed in
December 2026. What the prototype knew about grouping is under Grouping.

A cron trigger starts a Workflow each day at 13:00 UTC: 6am in California in summer, 5am in winter. It runs
these stages:

1. **Fetch** every active source, sending back the `ETag` and `Last-Modified` of the copy last collected so
   that a feed that has not changed is not sent again. Keep items from the last 60 days, at most 12 per
   source per run.
2. **Store** new items only. Items already seen keep their score and state.
3. **Score** new items in batches of 30: a score, a category (keep, or a reason for leaving out), a topic and
   a one-line reason: what a kept item offers, or why one was left out. "Duplicate" marks the weaker of two
   items in a batch that cover one story and names the other, which the left-out list links to; "Lower ranked"
   is an item with nothing against it but its quality; "Other" is a reason no category names.
4. **Images**, only for items scoring 50 or more. Use the feed's image; otherwise look up `og:image` or
   `twitter:image` on the article page, reading up to 1.5 MB. Resolve once. Fetch each site's favicon once.
5. **Group** items that cover the same event, matching new items against existing stories. Leave it until
   daily runs show it matters: the prototype found 2 groups among 360 kept items. See Grouping.

Stages 1 to 4 are in `api/src/pipeline/`: `run.ts` holds the stages, `runs.ts` the record of each run and `workflow.ts` the Workflow,
`news-pipeline`. Its steps are "fetch and store", "score" and "pictures". A failed step is tried again on its
own; scoring only once, since every try can spend money. Each stage works from what the database holds, so a
run picks up what an earlier one left undone and a run with nothing new changes nothing. A feed that fails is
asked again the next day.

Running one by hand, from `api/`:

```bash
npm run pipeline:local                                  # local; needs `npm run dev` running
npx wrangler workflows trigger news-pipeline            # production
npx wrangler workflows instances describe news-pipeline # what the latest run did, step by step; or --local
```

## What a run leaves behind

Every run has a row in `run`: who started it, when it ended, what its stages did and why it stopped if it did.
Whoever starts a run writes the row first (`startRun` in `api/src/pipeline/runs.ts`), so a run that dies before any
of its code runs is still on record; one started by the command above writes its own. A row that never gets an
ending is settled by the next run, which asks Cloudflare what became of it while Cloudflare still remembers (7
days). Rows are kept 90 days.

Health is worked out when it is read, never stored. A run is good only when no step threw, no feed failed and
nothing it meant to score was left unscored: the Workflow says Completed even when the model refused every request.
All is not well when the latest run was not good, when a run has been silent for 10 minutes, or when a scheduled
run is 10 minutes overdue and none has started. The header's warning is amber when the latest run finished with
some part missing, and red when it did not finish or a run is overdue. The schedule is written only in `api/wrangler.jsonc`: each firing
hands the Worker its cron expression, which is kept on the run's row and read from there.

`GET /api/page` carries the latest run's time and health for the page's header. `GET /api/runs` lists the last 30
runs for the status page, and `POST /api/runs` starts a plain run, refused while one is going.

A daily run never recomputes a stored score. After a preference change, name the sources it bears on, and
only those, and the run scores their items again: `npx wrangler workflows trigger news-pipeline
'{"rescoreSources":["A Source"]}'`, with `--local` for the local database.

Feed parsing and the prompt were checked against the prototype and matched it. To check the prompt again
after a change: `npm run score:compare --workspace api`, which scores a sample of the prototype's items
(`private/prototype/items.json`) and compares with the scores it gave them (`auto_scores.json` beside it).

## What the platform needs

- **Workers Paid**, which the account is on. The free plan's 10 ms of compute per Workflow step does not fit
  parsing a feed.
- **`ANTHROPIC_API_KEY` as a Worker secret**, which `scripts/cloudflare-setup.sh` copies from `.env` to the
  Worker and to `api/.dev.vars`. A deploy fails without it.
- **An honest User-Agent** on every request. The prototype asked article pages and favicons as a browser, so
  it found more pictures than the pipeline does.

## What feeds do

- Many podcast feeds give every episode the same link, or none. Fall back to the audio enclosure URL.
- YouTube feeds (`/feeds/videos.xml?channel_id=...`) carry the thumbnail in `media:thumbnail`;
  `media:content` is the player. Take the channel id from the channel page's canonical link.
- YouTube feeds mix Shorts in with full videos, linked under `/shorts/`. Leave them out: they are made to
  grab attention. The page hides any collected before.
- YouTube descriptions are mostly standing links. Cut at the first URL or promo line; if under 40 characters
  remain, show no summary.
- Some feeds have whitespace before the XML declaration. Trim before parsing.
- Some sites return 403 to automated requests. Show a plain tile; do not work around it.
- Several feeds can share a source name, as a magazine's sections do.
- WordPress ends a summary with "The post … appeared first on …" or "first appeared on". Cut it before
  shortening the summary. The page cuts it too, for items stored earlier.
- WordPress writes `&#038;` into links and the XML parser leaves it, so the feed code decodes entities.
- A feed may bind `media:` to a namespace of its own. Match tags by their usual prefix.
- A feed's address can start answering with a web page: the feed moved, or the site wants a browser. Anything
  whose root is not `rss`, `rdf:RDF` or `feed` is a failed feed, and so is one with items of which none has a
  title, a link and a date. A feed whose items are all older than 60 days is only quiet.
- Most sites give a feed an `ETag` or `Last-Modified`, kept on the source once its items are stored. After a
  change to the parsing that feeds already read should get, raise `PARSER_VERSION` in `feed.ts`: the next run
  asks for every feed whole.
- A feed that fails is logged with the day it last answered, so a feed that has gone shows as one failing
  since a date further back each day.
- Podcast feeds carry every episode ever made: the largest source is 5 MB. A feed over 10 MB is not read: six are read at once in a Worker with 128 MB, and one that used it up would fail the whole run.

## Scoring

The model is the editor of a one-reader newspaper, told to leave an item out when in doubt. `prompt.ts`
writes the preferences out from the rows and leaves out an interest whose end date has passed. Change the
prompt only with evidence. Keep the free-text fields: some of the best rules are nuance that fits no column.

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%. A full rescore costs about 8 cents on Haiku and $1.60 on Opus; a daily run is a fraction of a cent.
- Two runs of one prompt disagree on about one item in five, nearly all near 50. Stored scores keep the page
  from flickering, but a rescore will move borderline items.
- The real test is Moses's reaction to the page. The prototype also had an answer key for 217 items
  (`private/scores.py`), scored by Claude, not Moses, and older than several preference changes. Nothing
  reads it now.
- The prototype's runs on Opus asked the API to retry a declined batch on a fallback model (the beta
  `server-side-fallback-2026-07-01`), which Haiku does not offer. When the model stops a whole batch (it
  declines, runs out of room, or answers in the wrong shape), the pipeline asks each of its items alone in the
  same run. An item the model stops at even alone is stored as left out, under "Could not be scored". If every
  item stops alone too, the trouble is not an item's and nothing is stored: the next run tries again. A request
  that throws (the key, the credit, the API being down) is never split.
- The prompt, about 4,000 tokens, is marked for the API to store: the first request of a run stores it and goes
  alone, and the rest read it back at a tenth of the price. It stays stored five minutes from its last use.
- Batches of 30 stay. On 210 items in December 2026, one item per request agreed with a batch run on the
  show-or-hide decision for 84%, where two batch runs agreed with each other on 88%; its scores sat a little
  further off (a mean gap of 9 points against 6) and it showed one politics item the batches hid. It cost twice
  as much, 4 cents against 2. Close enough to be the fallback for a stopped batch, not better enough to replace
  batches. `npm run score:compare --workspace api -- --singly` measures it again.
- Effort stays at medium. On the same 210 items in December 2026, low effort cut output tokens by 60% but
  saved only 2 cents. Two runs of the prototype's prompt agreed on the show-or-hide decision for 73% at low,
  against 85% at medium (rank correlation 0.68 against 0.84), and low hid twice as many items the prototype
  showed (39 against 18), good ones among them. Try it again after a change of scoring model, not before:
  `npm run score:compare --workspace api -- --effort=low`.

## Grouping

Not built. The page already shows a story's versions as one item per tab, led by the best-scored, with the
others in its "Also:" line (`api/src/page/layout.ts`); the two stories in the database came from the
prototype. What is missing is the stage that finds them. The prototype did it this way, and it worked:

- One request for every item scoring 50 or more, each listed as id, source, format, date, headline and the
  first 200 characters of its summary, under "Here are N items." It asked again for everything on each run;
  the real stage should match new items against existing stories instead.
- The scoring model at medium effort, answering as JSON held to a schema: `groups`, each a `story` label and
  a list of `ids`. Streamed, with room for 32,000 tokens.
- From the answer it dropped ids it had not sent, kept an item only in the first group that named it, and
  dropped any group left with fewer than two. An answer that stopped early changed nothing.

The system prompt:

```text
You are helping lay out a one-reader newspaper. Several sources often cover the same piece of news, and the
reader wants those shown together as one entry rather than scattered down the page.

You will get a list of items (id, source, format, date, headline, summary). Return groups of items that are
about the same underlying news: the same event, announcement, discovery, study, release or decision. For
example, three outlets covering one telescope's first images are one group, and a video about those same
images belongs with them.

Sharing a topic is not enough. Two different pieces about housing policy, or two unrelated AI results, are
not a group. Two instalments of one author's ongoing series are not a group. When unsure, leave the items
ungrouped: a missed group costs little, but a wrong one hides something the reader wanted.

Only return groups with two or more items. Each item may appear in at most one group. Give each group a
short plain label for the story.
```
