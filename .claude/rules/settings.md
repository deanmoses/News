---
paths:
    - 'api/src/settings/**'
    - 'api/src/routes/settings.ts'
    - 'api/settings.example.json'
    - 'api/test/integration/{all-sources,find-sources,settings,sources,preferences,collisions}.test.ts'
    - 'shared/src/{all-sources,settings}.ts'
---

# Settings

The user's sources and preferences. The database is their only home (deanmoses/News#82 is the design). They change only
through the operations here; add one rather than write to these tables anywhere else.

- **An operation does one thing,** refuses a key it does not know, takes an optional `why` (turning a source off takes a
  required `reason` instead), and records itself in `settings_change`. It is a function in
  `api/src/settings/` that takes who is acting, so that routes, trials and MCP tools call the same ones.
- **An operation is stored by `changeSettings()`** in `save.ts`, and lint refuses any other write to these tables. It reads all the
  settings at one moment and gives them to the operation, which answers the changes to record and the statements that make them.
  All of it is stored or, when anyone's settings changed since the read, none, and the operation is asked again. So decide only by
  what it is given. Do anything slow, such as asking a site, before calling it, and expect it to be out of date by then.
- **Several steps are one `changeSettings()`,** never one after another, so that a failure leaves nothing half done. Share the
  functions that answer a decision (`say`, `listChange`, `aboutChange`), not the operations.
- **Test an operation against another at the same moment** with `interrupted()` in `api/test/collide.ts`, as
  `api/test/integration/collisions.test.ts` does.
- **No operation rescores or starts a run.** The route or the tool that has a user follow something calls `bringIn()` after it ("Following" in `.claude/rules/pipeline.md`), and the bar on `/prefs` asks for a run apart. A change bears on what is scored after it; see "Scoring again" in `.claude/rules/pipeline.md`.
- **Restore is the way back from a loss,** never the way to make a change (`docs/operations.md`). It is one user's: it adds the
  feeds that are missing, and never changes one that is there, since that is everyone's.
- **`preferences_version`** is written only by `versionStatement()`, as a run scores and as a trial is accepted, when
  what the scorer is told differs from the latest version. So a sitting's edits are one version.

## Sources

A source is one feed, told from the rest by its id. The feed is everyone's (`source`: name, section, kind, cadence, address, Apple Podcasts id, description); whether a user follows it, why not, and its
priority for them are theirs (`follow`). `feedsOf()` reads the two as one. The rest of the rules head `api/src/settings/sources.ts`.

- Nothing deletes a source, since a source turned down is what keeps it from being suggested again.
- **A feed that moves keeps its source** (`moveSource()`), and so its followers, priorities and stories. No screen has it, since it is rare: a user
  asks Claude, `change_source_address`. Most sites forward the old address, which the fetch follows, so it is for one that dies.
    - The new address has to carry stories the source has brought, as it is everyone's feed that changes. They are known as a run knows them
      ("Telling items apart" in `.claude/rules/pipeline.md`), and take the links they have there. A feed that changed both its links and its
      guids is refused, and added as new.
    - A feed that only others turned down gives up the address without the user being told: its own gets its id after a `#`.
- **That a user follows a source is for every user to know; what they think of it is not:** its priority for them, that they
  stopped it or turned it down, and why. A feed nobody follows gives the last away by being there, so a user is answered from
  `feedsKnownTo()` or a snapshot's `settings`, which leave it out, and never from its `hidden`. The backup alone holds them
  all. One added again is added as if new. `api/test/integration/all-sources.test.ts` holds this.
- The button on `/sources` follows or stops one source, by its id. It asks for no reason, so one is
  kept that says so, `UNFOLLOWED`. A source stopped so stays on the page for that user alone, though nobody follows it, so that they can
  follow it again.
- **A source's `description` is one short line** saying what it is, for a user who does not know it. Moses chose it over categories.
  `add_source` asks the AI for one.
- **What is at a URL a user pastes** is found by `find-sources.ts`: the feed itself, those a page names, or a show's in Apple Podcasts. It guesses
  no address. The name, section, kind, cadence and description are the feed's own or worked out from it, with no model, and the user is not asked
  for any. A feed that is here is told as it is here, by `feedsKnownTo()`, so one that only others turned down looks new.
- **An import** asks `find-sources.ts` about each feed of the file, and `addSources()` then follows those the user picks, all in one change.
  200 feeds is the most at once: about 15 cents to bring in their news, and 65 at the worst. A feed's name comes from the feed and never from
  the file, since everyone here sees it.
- A private feed is refused (`shared/src/private-feed.ts`), since every user is shown every address. Restoring a backup does not check.
  Supporting them is deanmoses/News#121.
- **Each section of a publication is a source of its own,** with a row, a button and a priority of its own. A feed has the publication's
  `name` and, unless it is of the whole, a `section`, in the publisher's own word for it. Together they are its **title**, "The Daily: Europe"
  (`titleOf()`), which is what lists, the scorer and Claude are given. A story shows the publication alone, and the layout
  spaces stories out by it. Never put a section in the name, in brackets or otherwise.
- **A title is what people call a source, never what identifies it.** Adding, renaming or a new kind is refused when another source of the kind
  that the user may know of has the title. One that only others turned down may have it, since refusing would tell of it, so no
  constraint in the database can hold this and two may come to share one. Only the tools of an AI take a title, and `sourceNamed()` asks
  which is meant. A feed found by URL or in a file whose name is taken is told apart by its site (`toldApart()`).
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
