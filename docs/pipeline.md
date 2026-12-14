# The pipeline

Built, except grouping. `prototype/` is the working reference.

A cron trigger starts a Workflow each day at 13:00 UTC: 6am in California in summer, 5am in winter. It runs
these stages:

1. **Fetch** every active source, sending back the `ETag` and `Last-Modified` of the copy last collected so
   that a feed that has not changed is not sent again. Keep items from the last 60 days, at most 12 per
   source per run.
2. **Store** new items only. Items already seen keep their score and state.
3. **Score** new items in batches of 30: a score, a category (keep, or a reason for leaving out), a topic and
   a one-line reason.
4. **Images**, only for items scoring 50 or more. Use the feed's image; otherwise look up `og:image` or
   `twitter:image` on the article page, reading up to 1.5 MB. Resolve once. Fetch each site's favicon once.
5. **Group** items that cover the same event, matching new items against existing stories. Leave it until
   daily runs show it matters: the prototype found 2 groups among 360 kept items.

Stages 1 to 4 are in `api/src/pipeline/`: `run.ts` holds the stages and `workflow.ts` the Workflow,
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

A daily run never recomputes a stored score. After a preference change, name the sources it bears on, and
only those, and the run scores their items again: `npx wrangler workflows trigger news-pipeline
'{"rescoreSources":["A Source"]}'`, with `--local` for the local database.

Feed parsing and the prompt were checked against the prototype and matched it. To check again after a change:
`npm run feeds:compare --workspace api` and `npm run score:compare --workspace api`.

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
  change to the parsing that old copies should be read with, set `feed_etag` and `feed_last_modified` to
  null.
- Podcast feeds carry every episode ever made: the largest source is 5 MB. A feed over 20 MB is not read.

## Scoring

The model is the editor of a one-reader newspaper, told to leave an item out when in doubt. `prompt.ts`
writes the preferences out from the rows and leaves out an interest whose end date has passed. Change the
prompt only with evidence. Keep the free-text fields: some of the best rules are nuance that fits no column.

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%. A full rescore costs about 8 cents on Haiku and $1.60 on Opus; a daily run is a fraction of a cent.
- Two runs of one prompt disagree on about one item in five, nearly all near 50. Stored scores keep the page
  from flickering, but a rescore will move borderline items.
- `private/scores.py` is an answer key for 217 items, and `prototype/compare.py` reports agreement with it.
  Claude scored it, not Moses, and it predates several preference changes: a rough check. The real test is
  Moses's reaction to the page.
