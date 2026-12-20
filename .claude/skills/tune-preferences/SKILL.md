---
name: tune-preferences
description: Change what the user is shown in News by trying a change to their preferences (the text about them, likes, dislikes) as a trial, before it is made. Use when they say something was ranked too high or too low, should not have been shown, or was wrongly left out, or ask to add, reword, reorder or remove a preference.
---

# Tuning the preferences

A change is tried on what the reading view could show now, looked at by the user, and only then made. What you read and print here is
personal: never paste it into anything git or GitHub keeps.

One whose effect is plain, such as two likes made one or a date moved, needs no trial. Over MCP, show the user the wording, save it with
`save_like` or the tools beside it, then offer to score again only what `find_affected_stories` finds.

1. **Find the cause.** `find_stories` over MCP says how an item was scored and why. Is it the preferences, or the item's source, age or repeats? A single source is better stopped, or made a
   favorite or always shown (`set_source_priority` over MCP), than worded around.
2. **Write the preferences as they are:** `npm run trial --workspace api -- settings private/proposal.json`.
3. **Edit that file.** Each list is the whole list as it would be: a row with an `id` is that row, one without is new, one left out is
   removed. A row that stays keeps what it has of a field left out; null clears it. Likes go most liked first, dislikes most disliked last.
    - Keep the user's own words: they carry more than a polished portrait does.
    - A like or dislike that is only for articles, videos or podcasts names those in `kinds`: `["read", "watch"]`.
    - Say what kind of coverage a dislike means. A bare list of nouns gets pieces left out because a word comes up in them.
4. **Say what the trial will cost** and get a yes. `.claude/rules/pipeline.md` has the figure, under Scoring.
5. **Start it:** `npm run trial --workspace api -- private/proposal.json --note='<why>'`. It waits, up to a quarter of an hour, and prints
   the four lists the trial's page shows: Now Left Out, No Longer Left Out, Most Moved Up and Most Moved Down.
6. **Read the result with care.** The model does not score twice alike, so some of every list is chance, and what moved less than ten is in none. Look for what the change was
   meant to do, and for good pieces lost.
7. **Give the user the trial's address,** which it prints: its page lists what would change and leads to the reading view as it
   would be. Accepting is theirs: run `-- accept` only when they have looked and said so. `-- reject` removes it, and `-- show` prints it again.

It talks to production with `NEWS_TOKEN`, an access token, from the environment or `.env`; `--local` talks to the local Worker. Over MCP,
`get_preferences`, `try_preferences` and `get_trial` do the same without a token, and the user accepts or rejects on the trial's page.
