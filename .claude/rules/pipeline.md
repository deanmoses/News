---
paths:
    - 'api/src/pipeline/**'
    - 'api/src/routes/runs.ts'
    - 'api/test/db/{apple,backup,grouping,pipeline}.test.ts'
    - 'api/test/integration/runs.test.ts'
    - 'api/test/unit/{feed,health,score}.test.ts'
    - 'shared/src/{health,runs}.ts'
---

# The pipeline

`run.ts` holds the stages, `workflow.ts` the steps of the Workflow `news-pipeline` that run them, `runs.ts` who may start a run
and what is recorded of it, `health.ts` what a user is told of it, and `going.ts` whether one is still going.

**A run is one user's.** It fetches only what they follow, or only what they have just followed (see Following), and scores only for
them, whoever started it. Its stages, in order:

1. **Fetch** the sources they follow: items from the last 60 days, at most 12 a source.
2. **Store** new items only. One already seen keeps its scores and state.
3. **Score** for them what has no score of theirs, what the people they follow have read lately included. See Scoring.
4. **Group** items that repeat one another into stories. See Grouping.
5. **Apple Podcasts**: find each new episode's page there, the only place the reading view links one.
6. **Images**, only for items their score puts at 50 or more.

**The daily run is everyone's.** A cron trigger, `triggers` in `api/wrangler.jsonc`, starts it at 13:00 UTC. It fetches every source
that anyone follows, asks Apple, starts a run for each user, then backs up the settings (see Backups). It hands each of those runs
what became of the user's feeds and podcasts, so that no site is asked twice and each user is told on a run of their own.

Each stage works from what the database holds, so a run picks up what an earlier one left undone, and a run with nothing new
changes nothing. A failed step is tried again; scoring and grouping only once, since every try can spend money.

- **A feed that answered within the hour is not asked again,** whoever's run asked (`collect`). One that failed is, and so is one that
  another `PARSER_VERSION` read. What waits from it is still scored.
- **A user has one run going at a time.** An unfinished row is the claim: a unique index, `run_one_going`, refuses a second, so two starts at
  once cannot both pay to score the same items. Never start the Workflow but through `runs.ts`. Users do not hold one another up.
- **The daily run leaves a user whose own run is going to that run.** It has fetched their feeds within the hour, or found them so. One
  that asked only what they had just followed has not, so it is followed by a whole one (`bringInSince`).
- **A run that died without a word holds its place** until somebody starts another ten minutes or more after it began: then Cloudflare is
  asked, and its row is ended (`settleSilent`). When Cloudflare cannot answer, the run counts as going until an hour is up.

To run one by hand, see `docs/operations.md`. Read `docs/scoring-evidence.md` before changing a prompt, a model, its effort or
how many items go in a request.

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

Worked out when read, never stored. The Workflow says Completed even when the model refused every request, so `isGood` in
`health.ts` decides: every stage finished, no feed failed, no request was stopped, nothing was left unscored, the grouping
answer could be used, and Apple answered for every podcast. The header's warning is amber when the latest run finished with a
part missing, red when it did not finish, scored none of what it had to, as when Anthropic's spending limit is reached, or a
scheduled run is 10 minutes overdue.

- **A user is told of their own runs,** in the header, the status page and `get_status`, and of the daily run only while it is going
  and when it failed (`toldTo` in `health.ts`). It names only the feeds they follow (`didFor`). New items are the ones
  new to them.
- **A check of what was just followed** (`justFollowed` in its summary) says nothing of the user's other feeds. So when it goes well the
  header goes by the run before it.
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

- `{"rescore": {"sources": [3, 12]}}`, after a change to a source's priority. It covers every feed that shares those sources' names,
  and the items they carry that are stored under another.
- `{"rescore": "readingView"}`, after a change to the text about the user, a like or a dislike: every item young enough
  to make the cut that the user has not closed, the ones left out included. It goes by each item's own closing, not its
  story's.

- The items a change to one like or dislike bears on, over MCP alone: `find_affected_items` lists them and their cost, and
  `rescore_items` takes their ids. `affected.ts` chooses them: those that matched the like or dislike when they were scored, which
  is exact, and those that hold words of the new wording, which can miss some. Choosing is kept apart from scoring so that another
  way of looking, such as by meaning, can take the place of the words. Each item is scored by itself, so scoring a few again leaves
  the rest as they should be. A change to the text about the user bears on everything: use `readingView` or a trial.

## Grouping

`group.ts` is the request, `grouping.ts` what is done with its answer. One request holds everything that makes the cut for any
user, for under a cent. Stories are everyone's. Two kinds of repeat count: one piece published twice, and several outlets on one event.

- **It asks only when something that made the cut has not been asked about,** which `item.grouping_asked` says, whichever run scored it.
  So a run that never got to group loses nothing, and of several that wait the first does it for all.
- **One run groups at a time,** since two could store one story twice. `takeGroupingTurn` gives out the turn; a run waits up to half an
  hour for it, and then finishes with a part missing.
- **The answer only adds.** An item never leaves a story or moves to another, and two stories are never joined, so the reading
  view holds still when the model's answers differ from day to day.
- **An answer that cannot be trusted changes nothing,** the whole of it: cut short or declined, holding more groups of fewer than
  two items than real ones, or starting more stories at once than `mostNewStories` allows. The run then counts as finished with a
  part missing. A few groups too small are passed over. An item named in two groups counts in the first, which can leave the
  second too small.
- **A piece that joins a closed story is closed with it,** whatever it scores.

## Apple Podcasts

`apple.ts` finds a podcast's show by its name and latest episodes, so adding one takes only its feed. An id that is set is never
replaced, so one set by hand stands. A podcast that is not found is named on the status page and looked for again each run. One
that is not in Apple Podcasts at all can never be shown: its followers should turn it off, with that as the reason.

**Apple answers the same address from a copy for up to a day.** On 16 December 2026, of 24 popular shows, 9 had an episode of that day
missing from the copy, and the same lookup with another `limit` had nearly all of them. So each hour's lookup has a `limit` of its own.

## Feeds

What real feeds do, beyond what `feed.ts` and `fetch.ts` say where they handle it:

- Some sites return 403 to automated requests. Show a plain tile; do not work around it. Every request has an honest User-Agent.
- To add a YouTube channel, take the channel id from its page's canonical link, for `/feeds/videos.xml?channel_id=...`.
- After a change to the parsing, or to what is stored of a feed, raise `PARSER_VERSION` in `feed.ts`. Otherwise feeds that have not
  changed are never read again.
- Six feeds are read at once in a Worker with 128 MB, so the 10 MB limit on one is what keeps a run from failing whole.

## Backups

`backup.ts` writes each user's settings to the R2 bucket `news-backup` when they differ from the copy there, under `latest/` and,
for good, `history/<time>/`, with the changes made since beside them. A user who has set nothing has no file.
D1 itself can be restored to any minute of the last 30 days. Past that only the settings are kept: items come back from the feeds and scores from the model, but what was closed, stories and
older scores do not. `docs/operations.md` has both restores.
