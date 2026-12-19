---
paths:
    - 'api/src/pipeline/**'
    - 'api/src/routes/runs.ts'
    - 'api/test/db/{apple,backup,grouping,pipeline}.test.ts'
    - 'api/test/integration/{retries,runs}.test.ts'
    - 'api/test/unit/{feed,schedule,score}.test.ts'
    - 'api/test/{model,quiet,rss,workflows}.ts'
    - 'shared/src/{health,runs}.ts'
---

# The pipeline

`run.ts` holds the stages, `workflow.ts` the steps of the Workflow `news-pipeline` that run them, `runs.ts` who may start a run
and what is recorded of it, `health.ts` what a user is told of it, and `going.ts` whether one is still going.

**A run is one user's.** It fetches only what they follow, or only what they have just followed (see Following), and scores only for
them, whoever started it. Its stages, in order:

1. **Fetch** the sources they follow: items from the last 60 days. A feed that is new brings its 12 newest, so that nobody is flooded by its
   archive or pays for it; one read before brings all it has had since, up to 50 (`taken()` in `feed.ts`).
2. **Store** new items only. One already seen keeps its scores and state, and takes the headline, summary, link and the rest its feed
   has for it now. See Telling items apart.
3. **Score** for them what has no score of theirs, what the people they follow have read lately included. See Scoring.
4. **Group** items that repeat one another into clusters. See Grouping.
5. **Apple Podcasts**: find each new episode's page there, the only place the reading view links one.
6. **Images**, only for items their score puts at 50 or more.

**The daily run is everyone's.** A cron trigger, `triggers` in `api/wrangler.jsonc`, starts it at 13:00 UTC. It fetches every source
that anyone follows, asks Apple, starts a run for each user, then backs up the settings (see Backups). Those runs find the feeds
fresh and ask no site again.

**The hourly run is for what is left over** (`startScheduledRun`). It does the daily run over when that stopped before it got to the
users. Otherwise it asks the feeds that failed and Apple for the episodes it did not list, those whose time has come, and starts a run
only for the users who follow a feed that brought something. Most hours nothing is due and no run starts. Scoring that failed waits for the daily
run, since every try costs money.

Each stage works from what the database holds, so a run picks up what an earlier one left undone, and a run with nothing new
changes nothing. A failed step is tried again; scoring and grouping only once, since every try can spend money.

- **Trouble belongs to the source, not to the run that met it.** `source_retry` (`retries.ts`) holds, for a feed or for Apple
  Podcasts about a podcast, what went wrong, since when, and when it may be asked again. A good answer deletes the row, so there is no
  history: that is in the Worker's logs. Any run goes by it, so never ask a feed but through `collect`.
- **A feed that answered within the hour is not asked again,** whoever's run asked. One that another `PARSER_VERSION` read is.
- **A feed that failed is asked again each hour for a day, then once a day.** One that refused, such as with a 403 or a 404, is asked once a
  day from the start: asking a site more often after a no is working around it.
- **A user has one run going at a time.** An unfinished row is the claim: a unique index, `run_one_going`, refuses a second, so two starts at
  once cannot both pay to score the same items. Never start the Workflow but through `runs.ts`. Users do not hold one another up.
- **The daily run leaves a user whose own run is going to that run.** It has fetched their feeds within the hour, or found them so. One
  that asked only what they had just followed has not, so it is followed by a whole one (`bringInSince`).
- **A run that died without a word holds its place** until somebody starts another ten minutes or more after it began: then Cloudflare is
  asked, and its row is ended (`settleSilent`). When Cloudflare cannot answer, the run counts as going until an hour is up.

To run one by hand, see `docs/operations.md`. Read `docs/scoring-evidence.md` before changing a prompt, a model, its effort or
how many items go in a request.

**In a test the model and the feeds answer through `api/test/model.ts` and `api/test/rss.ts`.** Never write out a reply of either again.

**In a test no run or trial starts but one that the test watches,** with `watch()` in `api/test/workflows.ts`, so that none goes on into
the next test. An error a test means a run to have is left out of what the tests print by a line in `api/test/quiet.ts`.

## Telling items apart

An item is known by its link, or by what its feed calls it, its guid (`knownAmong()` in `store.ts`). So one whose link changes takes
the new link and keeps its scores, what was closed and its `id`, which is of the first link it had.

- **A guid counts only in its own feed** (`item_guid`). In December 2026 every item of some 110 feeds had one, and no feed had one twice.
- **A guid is not enough alone:** the title or the day has to be the same too, so that a feed that gives old guids to new items does not go
  silent.
- **Every feed that carries an item has its own guid for it,** but only the one it is stored under changes its link, headline or summary.
- **A changed headline is not scored or grouped again, and the old one is not kept.** In December 2026 some 5 of 1,100 stories had another within three days,
  mostly a matter of wording.

## Following

Moses's rule: a user who follows something sees what it has right away, and there is one way to it.

- **Whatever has a user follow a source or a person calls `bringIn()` after it,** over MCP as on the site, whether the feed is new here or
  not. It works out by itself what they followed since their latest run began. Add no other way.
- **It starts an ordinary run told to ask only those feeds** (`feeds` of `RunParams`), so that the rest of the day's news does not come with it.
  It starts none when every one of them answered within the hour and nothing waits for a score.
- **A run takes in what is followed while it fetches and scores,** in further rounds, so that several followed in a row come
  together. What is followed later than that is brought in by another as it ends (`bringInSince`).
- **It costs what the next daily run would have,** which is why a tool that follows does not ask first. Having an AI set a new user's
  preferences before their sources is what keeps their first items from being scored twice.
- A feed whose priority was set since the latest run is taken for one just followed. That costs one request.

## Health

A run's health is worked out when read, never stored. The Workflow says Completed even when the model refused every request, so `isGood` in
`health.ts` decides: every stage finished, nothing was left unscored, and the grouping answer could be used. A feed that failed
is no part of it.

- **The header warns only of what stops the news:** the latest run did not finish, or scored none of what it had to, as when
  Anthropic's spending limit is reached, or the daily run is 10 minutes overdue. A run with a part missing shows on the status page alone.
- **A source is in trouble after three days without an answer** (`troublesFor`). The status page and `get_status` name it to those
  who follow it, and to nobody else.
- **A user is told of their own runs,** in the header, the status page and `get_status`, and of the daily run only while it is going
  and when it failed (`toldTo`). Nobody is told of the hourly one: what it could not do, the next does. New items are the ones
  new to them.
- **A run may go on for an hour,** since it may wait for its turn to group. Its row cannot tell one that died without a word
  from one still going, so the status page and the next run ask Cloudflare about one silent for 10 minutes; the header does not, and
  shows it as going until the hour is up.
- The schedule is written nowhere else: each firing hands the Worker its cron expression, kept on the run's row.

## Scoring

Four things make the order of the reading view, each in a place of its own:

1. **The user's settings** say who they are.
2. **The prompt** (`prompt.ts`) says how to judge, for any user. It names no user, and no subject but the fixed list of
   topics. Change it only with evidence, and never to suit one user: that is what their settings are for.
3. **The model** reads one item at a time and answers its form, the dislikes it is an instance of, the likes it is about, its
   topic, a line on what it is about, and then a score. The score comes last so that it rests on the rest.
4. **Code** does what needs no judgment: an item that matches a dislike does not make the cut, and one from an `always shown` source
   always does (`judgeFor` in `score.ts`). Age and the mix of topics are the layout's, so neither needs a rescore. What is
   stored is the score after this step, not the model's own.

Each item is asked about once. A user who has said nothing of themselves is scored by the same prompt, which
then goes by how good a piece is.

**Cost: about 3 cents per hundred items.** A day's items are a cent or less; everything the reading
view can show, some 900 items, about 25 cents. `CENTS_PER_ITEM` in `api/src/pipeline/scoring.ts` is the
figure the code goes by. This is the one place the docs give it.

- Each item is a Workflow step of its own for each user, from the question to the stored score (`scoreAll`). It is named by both,
  since a Workflow that resumes, or meets a name again, gives the answer it kept for that name. One step for everything was ended by Cloudflare twice at about a
  thousand seconds, and paid for all its items again when it was retried.
- **A score is one user's of one item, and having one is what makes the item theirs** (`scores.ts`). A run scores for a user what
  the feeds they follow carry that has no score of theirs and is young enough to make the cut, so one who comes to follow a feed is
  not charged for its archive. The score stays when they stop following it. Every list joins by `scoreOf(username)`.
- **What the user has through people alone is marked so** (`score.through_people`): they follow no feed that carries it. `scoreOf()` leaves it
  out once nobody they follow has read it, unless they closed it. It is scored so that their dislikes can leave it out.
- **An item is stored under the first feed that brought it, which its user may not follow.** So it is scored as being from the source
  of theirs that carries it and that they regard most highly (`scoredAs` in `scoring.ts`). Every list still names the one it is stored under.
- Grouping, which is done once for everyone, goes by the best score any user gives (`bestScores`).
- An item the model stops at is stored as left out, under "Could not be scored". If it stops at all of them, nothing is
  stored and the next run tries again. A request that throws is tried twice more, unless the API refused it outright, then leaves its item for the next run.
- A dislike that is a bare list of nouns gets pieces left out because a word comes up in them. Say what kind of coverage is meant.

## Scoring again

No change to a setting recomputes a stored score, accepting a trial aside. `POST /api/runs` asks for it, and
`GET /api/runs/rescore` counts the items first, so that the cost can be said:

- `{"rescore": {"sources": [3, 12]}}`, after a change to a source's priority. It covers the items
  those sources carry that are stored under another too.
- `{"rescore": "readingView"}`, after a change to the text about the user, a like or a dislike: every item young enough
  to make the cut that the user has not closed, the ones left out included. It goes by each item's own closing, not its
  cluster's.

- The items a change to one like or dislike bears on, over MCP alone: `find_affected_stories` lists them and their cost, and
  `rescore_stories` takes their ids. `affected.ts` chooses them: those that matched the like or dislike when they were scored, which
  is exact, and those that hold words of the new wording, which can miss some. Choosing is kept apart from scoring so that another
  way of looking, such as by meaning, can take the place of the words. Each item is scored by itself, so scoring a few again leaves
  the rest as they should be. A change to the text about the user bears on everything: use `readingView` or a trial.

## Grouping

`group.ts` is the request, `grouping.ts` what is done with its answer. One request holds everything that makes the cut for any
user, for under a cent. Clusters are everyone's. Two kinds of repeat count: one piece published twice, and several outlets on one event.

- **It asks only when something that made the cut has not been asked about,** which `item.grouping_asked` says, whichever run scored it.
  So a run that never got to group loses nothing, and of several that wait the first does it for all.
- **One run groups at a time,** since two could store one cluster twice. `takeGroupingTurn` gives out the turn; a run waits up to half an
  hour for it, and then finishes with a part missing.
- **The answer only adds.** An item never leaves a cluster or moves to another, and two clusters are never joined, so the reading
  view holds still when the model's answers differ from day to day.
- **An answer that cannot be trusted changes nothing,** the whole of it: cut short or declined, holding more groups of fewer than
  two items than real ones, or starting more clusters at once than `mostNewClusters` allows. The run then counts as finished with a
  part missing. A few groups too small are passed over. An item named in two groups counts in the first, which can leave the
  second too small.
- **A piece that joins a closed cluster is closed with it,** whatever it scores.

## Apple Podcasts

`apple.ts` finds a podcast's show by its name and latest episodes, so adding one takes only its feed. An id that is set is never
replaced, so one set by hand stands. A podcast that is not found is looked for again once a day, and named on the status page after three. One
that is not in Apple Podcasts at all can never be shown: its followers should turn it off, with that as the reason.

- **Apple refuses a Worker whatever it has no copy of.** Its CDN keeps each answer for up to a day, by the exact address. What has to go on
  to Apple's own server gets an empty 403 when Cloudflare asks, whatever the pace or the User-Agent, while another network gets an answer. On
  18 December 2026 all 9 such lookups of one show were refused, and `limit=200`, which others ask for too, was answered for 5 of 10 shows. Most
  likely Apple counts requests by address and all Workers share theirs; Apple does not say.
- **So never vary a lookup's address to get a fresher answer:** every one was refused while the pipeline did. A copy can lack the latest
  episodes, and a show few others look up may have none.
- **An episode it does not list is asked about each hour for two days, then once a day.** After the two days the reading view shows it
  anyway, and opens its show's page (`api/src/reading-view/link.ts`).
- Requests are 3 seconds apart, since Apple asks for no more than about 20 a minute.

## Images

A page that answers is asked once. One with a fault that may pass, such as a timeout, is asked three times in all, by later runs, and one that
refuses never again. Why is kept on the item (`image_error`), for whoever looks into it: no screen shows it. A run's summary
names the first few items that could not be scored and why (`faults`), likewise.

## Feeds

What real feeds do, beyond what `feed.ts` and `fetch.ts` say where they handle it:

- **What a feed says is cleaned once, before it is stored** (`cleaned()` in `clean.ts`), whatever its format. Never clean an item as it is read.
- Some sites return 403 to automated requests. Show a plain tile; do not work around it. Every request goes through `askSite()`
  in `http.ts`, which gives an honest User-Agent and limits the time and the size; lint refuses a bare `fetch`.
- To add a YouTube channel, take the channel id from its page's canonical link, for `/feeds/videos.xml?channel_id=...`.
- **An item's authors, categories and length are kept for a user to be told of their own reading** (deanmoses/News#128), as its feed
  gives them once cleaned (`clean.ts`). No screen shows them and the scorer is not told them: telling it is a change to the prompt,
  which needs evidence. Null is an item whose feed has not been read since they were kept, in December 2026, and an empty list one whose
  feed names none.
- **Authors are kept for articles alone.** A video's feed names its channel and a podcast's mostly its show or its network. Of 78 article
  feeds in December 2026, 58 named an author on most stories. Several in one are told apart at each comma, "and" and "&", which is
  sometimes wrong: a title after a comma, or a firm with "&" in its name, comes out as a person.
- **Categories and keywords are one list, as the feed spells them,** categories first and a dozen at most, since some podcasts list
  hundreds of words to be found by. Under half the feeds have any, and one feed's "News" is not another's: whoever tallies them does it
  within a source, and folds the spellings then. The scorer's topic is what is the same across sources.
- **Not kept, on purpose:** the length of an article in words, which only about a third of feeds could give and by guesswork, and view
  counts, comment counts, episode numbers and dates of updates. A folder of its own for reading feeds, with a reader for each format,
  was turned down too: `feed.ts` has a reader for each already.
- **To change the parsing safely,** save the feeds once and compare what the parser makes of them before and after. That found no
  difference in 1,593 stories when these were added.
- After a change to the parsing, or to what is stored of a feed, raise `PARSER_VERSION` in `feed.ts`. Otherwise feeds that have not
  changed are never read again.
- Six feeds are read at once in a Worker with 128 MB, so the 10 MB limit on one is what keeps a run from failing whole.
- A run holds every feed's items at once, so nothing it holds may keep a feed's text in memory (`parseFeed()`).

## Backups

`backup.ts` writes each user's settings to the R2 bucket `news-backup` when they differ from the copy there, under `latest/` and,
for good, `history/<time>/`, with the changes made since beside them. A user who has set nothing has no file.
D1 itself can be restored to any minute of the last 30 days. Past that only the settings are kept: items come back from the feeds and scores from the model, but what was closed, clusters and
older scores do not. `docs/operations.md` has both restores.
