---
paths:
    - 'api/src/settings/**'
    - 'api/src/routes/settings.ts'
    - 'api/settings.example.json'
    - 'api/test/integration/{settings,sources,preferences}.test.ts'
    - 'shared/src/settings.ts'
---

# Settings

The reader's sources and preferences. The database is their only home (deanmoses/News#82 is the design). They change only
through the operations here; add one rather than write to these tables anywhere else.

- **An operation does one thing,** refuses a key it does not know, takes an optional `why` (turning a source off takes a
  required `reason` instead), and stores the change with its `settings_change` row in one batch. It is a function in
  `api/src/settings/` that takes who is acting, so that routes, trials and MCP tools call the same ones.
- **No operation rescores.** A change bears on what is scored after it; see "Scoring again" in `.claude/rules/pipeline.md`.
- **Restore is the way back from a loss,** never the way to make a change (`docs/operations.md`).
- **`preferences_version`** is written only by `scoringVersion()`, as the daily run scores and as a trial is accepted, when
  what the scorer is told differs from the latest version. So a sitting's edits are one version.

## Sources

A feed is everyone's (`source`: name, kind, cadence, Apple Podcasts id); whether a reader follows it, why not, and their
stance are theirs (`follow`). `feedsOf()` reads the two as one. The rest of the rules head `api/src/settings/sources.ts`.

- A feed's address never changes: one that has moved is added as a new source. Nothing deletes a source, since a source turned
  down is what keeps it from being suggested again.
- Several feeds can share a name, as a magazine's sections do. A stance, and a rescore, apply to all of that name.
- To the reader a stance is "favorite" or "always shown"; `favourite` and `exempt` are only how those are stored.
- When in doubt about a cadence, and for evergreen writing, choose the slower: it decides how long an item stays.

## What the scorer is told

- A reader with a text about them (`about.ts`) is on the scoring prompt, `api/src/pipeline/prompt.ts`. It is told that text,
  the interests as likes, most liked first, the exclusions as dislikes, and the favourite and `exempt` sources by name.
  Everything from an `exempt` source is shown. An interest past its `endsOn` is left out.
- A reader without one is on the former prompt, `api/src/pipeline/former.ts`, which is not to be improved and goes once every
  reader has a text. Style rules, examples, a stance's note, and an interest's `strength` and `itemCap` reach only that one, and
  go with it.
- An interest or an exclusion is for every kind of item (`read`, `watch`, `listen`) unless its `kinds` names some, and an item is
  scored by those for its kind alone (`preferencesFor` in `prompt.ts`). What a reader wants of a kind is said in their text.
- The order of the dislikes is also the order of the reasons in "Left out", so the most disliked goes last.
- Try a change to any of it before making it: the `tune-preferences` skill.
