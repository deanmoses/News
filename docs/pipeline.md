# The pipeline

Built. It replaced a Python prototype: `prototype/` in the repository's history, removed in December 2026.

A cron trigger starts a Workflow each day at 13:00 UTC: 6am in California in summer, 5am in winter. It runs
these stages:

1. **Fetch** every source that at least one reader follows, sending back the `ETag` and `Last-Modified` of the copy last collected so
   that a feed that has not changed is not sent again. Keep items from the last 60 days, at most 12 per
   source per run.
2. **Store** new items only. Items already seen keep their score and state. An item is stored under the feed that
   brought it in first; any other feed found to carry it is recorded in `item_also_in`, which nothing reads yet.
3. **Score** new items, each in a request of its own: a category (keep, or a reason for leaving out), a topic,
   a one-line reason (what a kept item offers, or why one was left out) and then a score. "Lower ranked" is an
   item with nothing against it but its quality; "Other" is a reason no category names. Repeats are the group
   stage's to find, not the scorer's.
4. **Group** items that repeat one another into stories, which the reading view shows as one. See Grouping.
5. **Apple Podcasts**: give each podcast episode young enough to make the cut its page in Apple Podcasts, the
   only place the reading view links one, so that an iPad or iPhone opens it in the Podcasts app. An episode
   without one is not shown anywhere until it has one (`api/src/reading-view/link.ts`). Feeds do not carry it:
   Apple's directory reads the feeds, and they never learn its ids. A podcast with an id there (the number
   after `id` in its address, in `source.apple_podcasts_id`) is asked of Apple's public lookup once per run,
   one show at a time, for its latest 200 episodes. An episode matches by its audio file, else by its title
   with punctuation and case aside, else by the one title that holds the other. One Apple does not list yet is
   asked about again next run; Apple not answering does not fail the run. The step first finds the id of each
   followed podcast that has none, so a podcast needs only its feed to be added. Apple's public search is asked
   for the podcast's name, and the id is that of the show, among the first three found, that lists the most of
   the podcast's latest ten episodes, and at least two: Apple lists only a few episodes of a show whose
   archive is paid for. The feed's address is not compared, since Apple lists some shows under another address
   and some addresses under several shows. An id that is set is never replaced, so one set by hand stands. An
   id the pipeline finds is recorded in `settings_change` as its own change, which tells it from one set by
   hand. A podcast that is not found is named on the status page and looked for again each run, at a cost of
   four requests; one that is not in Apple Podcasts at all can never be shown, so its followers stop following it,
   with that as the reason.
6. **Images**, only for items scoring 50 or more. Use the feed's image; otherwise look up `og:image` or
   `twitter:image` on the article page, reading up to 1.5 MB. Resolve once. Fetch each site's favicon once.
7. **Back up** the sources and preferences. See Backups.

The stages are in `api/src/pipeline/`: `run.ts` holds the stages, `runs.ts` the record of each run and `workflow.ts` the Workflow,
`news-pipeline`. Its steps are "fetch and store", "score", "group", "apple podcasts", "pictures" and "back up the settings". A failed step is tried again on its
own; scoring and grouping only once, since every try can spend money. Each stage works from what the database holds, so a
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

Health is worked out when it is read, never stored. A run is good only when no step threw, no feed failed,
nothing it meant to score was left unscored and the grouping answer, if one was asked for, could be used: the Workflow says Completed even when the model refused every request.
All is not well when the latest run was not good, when a run has been silent for 10 minutes, or when a scheduled
run is 10 minutes overdue and none has started. The header's warning is amber when the latest run finished with
some part missing, and red when it did not finish or a run is overdue. The schedule is written only in `api/wrangler.jsonc`: each firing
hands the Worker its cron expression, which is kept on the run's row and read from there.

`GET /api/reading-view` carries the latest run's time and health for the reading view's header. `GET
/api/runs` lists the last 30 runs for the status page, and `POST /api/runs` starts a plain run, refused while
one is going.

A daily run never recomputes a stored score, and no change to a setting does either: a change bears on what is
scored after it. Scoring again is asked for, of the run that `POST /api/runs` starts:

- `{"rescore": {"sources": [3, 12]}}` scores every item of those sources again, by id. Right after a change to a
  source's stance.
- `{"rescore": "readingView"}` scores again everything the reading view could still show: every item young
  enough to make the cut that the reader has not closed, the ones left out included. Right after a change to
  an interest, an exclusion or a style rule.

`GET /api/runs/rescore?sources=3,12`, or `?scope=readingView`, answers how many items that would be, so the
cost can be said first: about two cents per hundred items (see Scoring). By hand, the same two are `npx wrangler
workflows trigger news-pipeline '{"rescoreSources":["A Source"]}'`, which names sources, and
`'{"rescoreReadingView":"<a reader>"}'`, with `--local` for the local database.

Feed parsing and the prompt were checked against the prototype and matched it. The script that measured it,
and the one that loaded the prototype's items, are in the repository's history, removed in December 2026:
both read the prototype's output files, which no checkout but the first has.

## Backups

D1 can restore the whole database to any minute of the last 30 days: `npx wrangler d1 time-travel restore news
--timestamp=<RFC 3339 time>`, from `api/`. Past that, only the sources and preferences are kept, since they are
the one part nothing rebuilds: items come back from the feeds and scores from the model, but read marks, stories
and older scores do not.

The last step of each run, `api/src/pipeline/backup.ts`, writes them to the R2 bucket `news-backup`, one file a reader,
`<reader>/settings.json`, when they differ from the copy there. The file is what `GET /api/settings` answers that reader:
every source, whether or not they follow it, the text about them and each list of preferences in its order. `latest/` holds the current one
and `history/<time>/` every one written, never deleted. Beside them is `changes.json`, the changes anyone made, recorded
in `settings_change` since the entry before, the earliest first, so the bucket holds the whole record of who changed
what; restore does not load those back. Trouble writing fails the run, which the status page shows.

To load a copy back, from `api/`:

```bash
npx wrangler r2 object get news-backup/latest/<reader>/settings.json --remote --file ../private/settings.json
npm run db:restore -- <reader> ../private/settings.json
```

`db:restore:local` does the same to the local database. The reader has to be a user there already. Sources are matched by
feed, so their ids and items stay. The file sets every feed's name, kind and cadence, which are everyone's, and what that
reader follows; they no longer follow one it does not list. What other readers follow and prefer stays. The reader's
preference rows are replaced. Restore is for putting a whole
state back, not for making a change.

An older copy is fetched the same way, with `history/<time>/` in place of `latest/`; entries from before 15 December 2026
have no reader in the path, and load for the first. Wrangler cannot list a
bucket: the times are in the dashboard's view of it, and each run's log line names the one it wrote as
`settingsBackedUp`. An interest's `itemCap` is `pageCap` in entries from before 15 December 2026: rename the
key before restoring one. Entries from before December 2026 are two files, `feeds.json` and
`preferences.json`, in the formats of the seed that restore replaced; the seed that loads them is in the
repository's history.

## What the platform needs

- **Workers Paid**, which the account is on. The free plan's 10 ms of compute per Workflow step does not fit
  parsing a feed.
- **`ANTHROPIC_API_KEY` as a Worker secret**, which `scripts/cloudflare-setup.sh` copies from `.env` to the
  Worker and to `api/.dev.vars`. A deploy fails without it.
- **R2**, turned on once for the account in the dashboard, which Wrangler cannot do. `scripts/cloudflare-setup.sh`
  then creates the bucket, which has to exist before a deploy.
- **An honest User-Agent** on every request. The prototype asked article pages and favicons as a browser, so
  it found more pictures than the pipeline does.

## What feeds do

- Many podcast feeds give every episode the same link, or none. Fall back to the audio enclosure URL.
- YouTube feeds (`/feeds/videos.xml?channel_id=...`) carry the thumbnail in `media:thumbnail`;
  `media:content` is the player. Take the channel id from the channel page's canonical link.
- YouTube feeds mix Shorts in with full videos, linked under `/shorts/`. Leave them out: they are made to
  grab attention. The reading view hides any collected before.
- YouTube descriptions are mostly standing links. Cut at the first URL or promo line; if under 40 characters
  remain, show no summary.
- Some feeds have whitespace before the XML declaration. Trim before parsing.
- Some sites return 403 to automated requests. Show a plain tile; do not work around it.
- Several feeds can share a source name, as a magazine's sections do.
- WordPress ends a summary with "The post … appeared first on …" or "first appeared on". Cut it before
  shortening the summary. The reading view cuts it too, for items stored earlier.
- WordPress writes `&#038;` into links and the XML parser leaves it, so the feed code decodes entities.
- A feed may bind `media:` to a namespace of its own. Match tags by their usual prefix.
- A feed's address can start answering with a web page: the feed moved, or the site wants a browser. Anything
  whose root is not `rss`, `rdf:RDF` or `feed` is a failed feed, and so is one with items of which none has a
  title, a link and a date. A feed whose items are all older than 60 days is only quiet.
- Most sites give a feed an `ETag` or `Last-Modified`, kept on the source once its items are stored. After a
  change to the parsing, or to what is stored of a feed, that feeds already read should get, raise `PARSER_VERSION` in `feed.ts`: the next run
  asks for every feed whole.
- A feed that fails is logged with the day it last answered, so a feed that has gone shows as one failing
  since a date further back each day.
- Podcast feeds carry every episode ever made: the largest source is 5 MB. A feed over 10 MB is not read: six are read at once in a Worker with 128 MB, and one that used it up would fail the whole run.

## Scoring

Four things make the order of the reading view, each in a place of its own:

1. **The reader's settings** say who they are: the text about them, what they like in order, what they dislike in order,
   and their favourite sources.
2. **The prompt** (`prompt.ts`) says how to judge, for any reader. It names no reader and no subject; the settings are
   slotted into it. Change it only with evidence, and never to suit one reader: that is what their settings are for.
3. **The model** reads one item at a time and answers, in this order, its form, the dislikes it is an instance of, the
   likes it is about, its topic, a line on why, and then a score. The score comes last so that it rests on the rest.
   All of it is stored, so a score can be traced to what the model took the piece for.
4. **Code** does what needs no judgment. An item that matches a dislike does not make the cut, whatever it scored, and
   one from an `exempt` source always does (`judgeFor` in `score.ts`). Age and the spreading of topics and sources are
   `api/src/reading-view/layout.ts`, outside the score, so neither needs anything scored again.

Each item is asked about three times and the answer with the middle score stands, whole. One asking is not steady: the
same piece could score 66, 28 and 68. An item costs about 0.08 cents, so a day's are a cent or two, and the 900 the
reading view can show are about 70 cents.

This is how a reader with a text about them is scored. One without is still scored by the former prompt (`former.ts`),
asked once, so that nothing moves for them until they accept a trial of a text.

What the prompt rests on, from December 2026: one reader put 30 items in their own order, the prompt was written from
what they said of them, and they then corrected its order of 30 others.

- On the 30 new items its order agreed with theirs at 0.58 (a rank correlation) against the former prompt's 0.29, and it
  was wrong about whether to show three of them against five. They were correcting its own list, which favours it.
- Telling it what they thought of the first 30, as examples, gained nothing on the others: 0.62, with four wrong.
- A long portrait of the reader with shorter lists, and scores adjusted in code for form and source, was worse than the
  former prompt. The reader's own wording of their likes and dislikes carries more than it seems to.
- Form is recorded and does not bear on the score. Whether it should is open, and can be tried without scoring again.

What was learned before that, with the former prompt:

- Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on
  87%. In batches a full rescore cost about 8 cents on Haiku and $1.60 on Opus; one item to a request costs about
  twice that, by the 210-item test below. A daily run is a fraction of a cent either way.
- Two runs of one prompt disagree on about one item in twelve, nearly all near 50. Stored scores keep the
  reading view from flickering, but a rescore will move borderline items.
- Dropping the prompt's "each morning the reader opens a single page" in December 2026 changed nothing beyond that
  noise: on 824 items, two runs of each wording agreed on the show-or-hide decision for 88% to 90% whichever two
  were compared.
- The real test is Moses's reaction to the reading view. The prototype also had an answer key for 217 items,
  scored by Claude, not Moses, and older than several preference changes. Nothing read it, and it is gone.
- The prototype's runs on Opus asked the API to retry a declined batch on a fallback model (the beta
  `server-side-fallback-2026-07-01`), which Haiku does not offer. An item the model stops at (it declines, runs
  out of room, or answers in the wrong shape) is stored as left out, under "Could not be scored". If every item
  asked about together stops, the trouble is not an item's and nothing is stored: the next run tries again. A
  request that throws (the key, the credit, the API being down) scores nothing, and its items wait for the next run.
- The prompt, about 4,000 tokens, is marked for the API to store: the first request of a run stores it and goes
  alone, and the rest read it back at a tenth of the price. It stays stored five minutes from its last use.
- **Each item is scored in a request of its own,** since December 2026. Until then the run scored in batches of 30, so
  an item's score owed something to what it was batched with.
- What that rests on: on the 906 items the reading view could show, two runs of one item to a request disagreed
  on the show-or-hide decision for 71 (8%), nearly all of them scored 50 to 58 by one run and 38 to 45 by the
  other; where both runs listed an item, their scores were a mean of 3 points apart. Two batch runs had disagreed
  on 12% of 210 items, a mean of 6 points apart. It is steadier, not shown to rank better: the reader looked at
  what it left out and was content. An earlier test asked the batch prompt about one item at a time and found
  it no better than batches; the prompt is what changed.
- The first two runs of it left pieces out because a crime, a car or a government agency came up in them, and
  marked one down for having no hopeful angle, which is where the prompt's last two sayings come from. A rule
  that is a bare list of nouns still invites that: say what kind of coverage is meant.
- Effort stays at medium. On the same 210 items in December 2026, low effort cut output tokens by 60% but
  saved only 2 cents. Two runs of the prototype's prompt agreed on the show-or-hide decision for 73% at low,
  against 85% at medium (rank correlation 0.68 against 0.84), and low hid twice as many items the prototype
  showed (39 against 18), good ones among them. Try it again after a change of scoring model, not before.

## Grouping

The reading view shows a story's versions as one item per tab, led by the best-scored, with the others in its
"Also:" line (`api/src/reading-view/layout.ts`). The group stage finds the stories: `group.ts` is the request
and `grouping.ts` what is done with its answer.

Two kinds of repeat make the cut, and the prompt names both. One piece can appear twice, as when a
publisher carries an essay in its magazine's feed and its newsletter's under different headlines, or posts an
episode and its transcript. And several outlets cover one event. In December 2026, among 462 items that
made the cut, there were seven pairs of the first kind and three groups of the second, of 5, 4 and 2 items.
That is 17 items too many, but five of the ten best-scored articles.

- **One request for everything that makes the cut**, read or not, each listed as id, source, format, date,
  headline and the first 200 characters of its summary. About 50,000 tokens in and 3,500 out: 0.7 cents.
- **Only on a run that scored something.** A run started with `'{"group":true}'` asks regardless:
  `npx wrangler workflows trigger news-pipeline '{"group":true}'`.
- **The answer only adds.** An item with no story joins the one story the rest of its group is in, or a
  group with no story starts one. An item never leaves a story or moves to another, and two stories are never
  joined, so the reading view holds still when the model's answers differ from day to day.
- **A wild answer is not used.** One that holds a group of fewer than two items, or would start more than 12
  stories at once, changes nothing. The run then counts as finished with a part missing, the status page says
  why, and the next run that scores something asks again.
- **A story any version of which the reader closed stays closed.** A piece that joins it later is closed with
  it, whatever it scores; the search still finds it.
- **To undo a wrong story,** delete its row; its items go back to standing alone, and the model may group
  them again: `npx wrangler d1 execute news --remote --command "DELETE FROM story WHERE id = 7"`.

What was tried, on those 462 items, two or three runs each:

- The prototype's prompt, which described only several outlets covering one piece of news, found every group
  on one run with one wrong addition. On the other it answered 104 groups, 88 of them of one item or none, and
  7 of the remaining 16 were wrong: two parts of a series, two clips of one interview, two pieces on one field.
- The prompt as it is now gave the same answer twice: all ten groups and nothing else.
- Asking only about the newest items, against the rest as what is already held, grouped nothing wrongly but
  missed between two and five of six. It costs the same, since the whole list is sent either way.
- Matching words without a model finds five of the seven same-piece pairs and no event reliably. One pair
  shares no word at all.
- The scoring request's own "Duplicate" category sees only the 30 items of its batch, and repeats arrive on
  different days: no item has been marked. One essay with one summary scored 66 from one feed and 78 from the
  other, so which of two is "the weaker" is chance.
- A larger topic penalty in the layout cannot part five pieces scoring 82 to 88 without pushing down
  everything else on their topic.
