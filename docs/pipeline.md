# The pipeline

Not built yet. This is the brief; `prototype/` is the working reference.

A daily cron trigger starts a Workflow. Each stage is a retryable step, so one slow feed does not sink a run.

1. **Fetch** every active source. Keep items from the last 60 days, at most 12 per source per run.
2. **Store** new items only. Items already seen keep their score and state.
3. **Images.** Use the feed's image; otherwise look up `og:image` or `twitter:image` on the article page,
   reading up to 1.5 MB. Resolve once. Fetch each site's favicon once.
4. **Score** new items in batches of 30: a score, a category (keep, or a reason for leaving out), a topic and
   a one-line reason.
5. **Group** items that cover the same event, matching new items against existing stories.

Check its output against the prototype's on the same items before trusting it.

## What the prototype learned

- Many podcast feeds give every episode the same link, or none. Fall back to the audio enclosure URL.
- YouTube feeds (`/feeds/videos.xml?channel_id=...`) carry the thumbnail in `media:thumbnail`;
  `media:content` is the player. Take the channel id from the channel page's canonical link.
- YouTube descriptions are mostly standing links. Cut at the first URL or promo line; if under 40 characters
  remain, show no summary.
- Some feeds have whitespace before the XML declaration. Trim before parsing.
- Some sites return 403 to automated requests. Show a plain tile; do not work around it.
- Strip "The post … appeared first on …" from summaries.
- Several feeds can share a source name, as a magazine's sections do.

## Scoring

The prompt is `SYSTEM` in `prototype/score.py`: the model is the editor of a one-reader newspaper, told to
leave an item out when in doubt, with bands 85–100, 70–84, 50–69 and 0–49, today's date, and the
preferences. Port it faithfully, assembling the preferences from the database rows, then change it only with
evidence. Keep the free-text fields: some of the best rules are nuance that fits no column.

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%, rank correlation 0.84. A full rescore costs about 8 cents on Haiku and $1.60 on Opus; a daily run is
  a fraction of a cent.
- Before trusting the row-assembled prompt, compare it with the prototype's scores on a sample.
- After a preference change, rescore only items that could plausibly be affected.
- Check current Anthropic documentation for request details before porting.
- `private/scores.py` is an answer key for 217 items, and `prototype/compare.py` reports agreement with it.
  Claude scored it, not Moses, and it predates several preference changes: a rough check. The real test is
  Moses's reaction to the page.
