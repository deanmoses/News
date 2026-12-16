---
paths:
    - 'api/src/settings/**'
    - 'api/src/routes/settings.ts'
    - 'api/settings.example.json'
    - 'api/test/integration/{settings,sources,preferences}.test.ts'
    - 'shared/src/settings.ts'
---

# Settings

The user's sources and preferences. The database is their only home (deanmoses/News#82 is the design). They change only
through the operations here; add one rather than write to these tables anywhere else.

- **An operation does one thing,** refuses a key it does not know, takes an optional `why` (turning a source off takes a
  required `reason` instead), and stores the change with its `settings_change` row in one batch. It is a function in
  `api/src/settings/` that takes who is acting, so that routes, trials and MCP tools call the same ones.
- **No operation rescores.** A change bears on what is scored after it; see "Scoring again" in `.claude/rules/pipeline.md`.
- **Restore is the way back from a loss,** never the way to make a change (`docs/operations.md`).
- **`preferences_version`** is written only by `scoringVersion()`, as the daily run scores and as a trial is accepted, when
  what the scorer is told differs from the latest version. So a sitting's edits are one version.

## Sources

A feed is everyone's (`source`: name, kind, cadence, Apple Podcasts id); whether a user follows it, why not, and its
priority for them are theirs (`follow`). `feedsOf()` reads the two as one. The rest of the rules head `api/src/settings/sources.ts`.

- A feed's address never changes: one that has moved is added as a new source. Nothing deletes a source, since a source turned
  down is what keeps it from being suggested again.
- A private feed is refused (`private-feed.ts`), since every user is shown every address. Restoring a backup does not check.
  Supporting them is deanmoses/News#121.
- Several feeds can share a name, as a magazine's sections do. A priority, and a rescore, apply to all of that name.
- When in doubt about a cadence, and for evergreen writing, choose the slower: it decides how long an item stays.

## What the scorer is told

- Every user is on one scoring prompt, `api/src/pipeline/prompt.ts`. It is told the text about them (`about.ts`), the
  likes, most liked first, the dislikes, and the `favorite` and `always shown` sources by name,
  whichever of these there are. Everything from an `always shown` source is shown. A like past its `endsOn` is left out.
- There were once style rules, examples, a note on a source's priority, and a strength and a cap on a like. The scorer did no better for
  them, so they were removed: what a user wants said goes in their text.
- A backup of any age still loads: `BACKUP` in `restore.ts` knows the older names. Until December 2026 likes were interests,
  dislikes exclusions, a source's priority its `stance`, and two of its values `favourite` and `exempt`; `settings_change` keeps the names each change was made under.
- **A field of a like or a dislike** is said in `shared/src/settings.ts` and has a column in `api/src/db/schema.ts`. Operations,
  trials, MCP tools, backups and restore follow from those two. The scorer is told it only if `scoring.ts` passes it on.
- A like or a dislike is for every kind of item (`read`, `watch`, `listen`) unless its `kinds` names some, and an item is
  scored by those for its kind alone (`preferencesFor` in `prompt.ts`). What a user wants of a kind is said in their text.
- The order of the dislikes is also the order of the reasons in "Left out", so the most disliked goes last.
- Try a change that could do more than it says, such as to the text or a broad dislike, before making it: the
  `tune-preferences` skill. One whose effect is plain needs no trial.
