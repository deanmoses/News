# The pipeline

Partly built. This is the brief; `prototype/` is the working reference.

A daily cron trigger starts a Workflow. Each stage is a retryable step, so one slow feed does not sink a run.

1. **Fetch** every active source. Keep items from the last 60 days, at most 12 per source per run.
2. **Store** new items only. Items already seen keep their score and state.
3. **Score** new items in batches of 30: a score, a category (keep, or a reason for leaving out), a topic and
   a one-line reason.
4. **Images**, for items scoring 50 or more only, as the prototype does: an item left out never has its page
   asked for. Use the feed's image; otherwise look up `og:image` or `twitter:image` on the article page,
   reading up to 1.5 MB. Resolve once. Fetch each site's favicon once.
5. **Group** items that cover the same event, matching new items against existing stories. Leave this until
   daily runs show it matters: the prototype found 2 groups among 360 kept items, and it regrouped the whole
   list each run, so matching against existing stories is untried.

Built so far: the scoring prompt (`api/src/pipeline/prompt.ts`), the scorer (`api/src/pipeline/score.ts`) and
feed fetching and parsing (`api/src/pipeline/feed.ts`). Build order from here: store, score and images
against D1; then the cron trigger and Workflow.

`npm run feeds:compare --workspace api` fetches every feed and compares each item with the prototype's. Run
right after the prototype's fetch, 805 of 820 items were identical and the rest were differences in this
code's favour or items published between the two runs. All 79 feeds answered the honest User-Agent.

## What the platform needs

- **Workers Paid.** On the free plan a Workflow step gets 10 ms of compute and 50 outside requests, which
  parsing feeds and looking up images does not fit. Paid gives 30 seconds and 10,000. Upgrading the account
  is a dashboard step, needed before the schedule is wired up.
- **`ANTHROPIC_API_KEY` as a Worker secret**, set by a step in `scripts/cloudflare-setup.sh`.
- **An honest User-Agent** on page requests too, as feed requests have. The prototype's looked like a browser's.

## What the prototype learned

- Many podcast feeds give every episode the same link, or none. Fall back to the audio enclosure URL.
- YouTube feeds (`/feeds/videos.xml?channel_id=...`) carry the thumbnail in `media:thumbnail`;
  `media:content` is the player. Take the channel id from the channel page's canonical link.
- YouTube descriptions are mostly standing links. Cut at the first URL or promo line; if under 40 characters
  remain, show no summary.
- Some feeds have whitespace before the XML declaration. Trim before parsing.
- Some sites return 403 to automated requests. Show a plain tile; do not work around it.
- Several feeds can share a source name, as a magazine's sections do.
- WordPress feeds end a summary with "The post … appeared first on …" (or "first appeared on"). Cut it before
  shortening the summary, or half of it survives. The page also cuts it when read, for items stored before.
- WordPress writes `&#038;` into links, and the XML parser leaves it; the feed code decodes entities itself.
- A feed may bind `media:` to a namespace of its own. Match tags by their usual prefix.

## Scoring

The prompt is `SYSTEM` in `prototype/score.py`: the model is the editor of a one-reader newspaper, told to
leave an item out when in doubt, with bands 85–100, 70–84, 50–69 and 0–49, today's date, and the
preferences. It is ported in `api/src/pipeline/prompt.ts`, which writes the preferences out from the rows
and leaves out an interest whose end date has passed; change it only with evidence. Keep the free-text fields: some of the best rules are nuance that fits no column.

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%, rank correlation 0.84. A full rescore costs about 8 cents on Haiku and $1.60 on Opus; a daily run is
  a fraction of a cent.
- The prompt written from the rows was checked against the prototype's scores on 210 items with
  `npm run score:compare --workspace api`, beside the prototype's own document scored again as a yardstick.
  From the rows: the same show-or-hide decision on 82%, rank correlation 0.81. The document again: 80% and
  0.77. So the rows lose nothing, and two runs of one prompt disagree about one item in five, nearly all
  within a few points of 50. A stored score is never recomputed, so the page does not flicker; a rescore
  will move borderline items.
- After a preference change, rescore only items that could plausibly be affected.
- Check current Anthropic documentation for request details before porting.
- `private/scores.py` is an answer key for 217 items, and `prototype/compare.py` reports agreement with it.
  Claude scored it, not Moses, and it predates several preference changes: a rough check. The real test is
  Moses's reaction to the page.
