---
paths:
    - 'api/src/trial/**'
    - 'api/src/routes/trial.ts'
    - 'api/src/mcp/tools/preferences.ts'
    - 'api/scripts/trial.ts'
    - 'api/test/integration/trial.test.ts'
    - 'shared/src/trial.ts'
    - 'web/src/lib/trial/TrialTabs.svelte'
    - 'web/src/lib/trial/**'
    - 'web/src/routes/trial/**'
---

# Trials

A trial is a proposal for the preferences and the scores it gives what the reading view could show. No setting and no live
score changes until it is accepted. deanmoses/News#96 is the design and holds what is still proposed; the
`tune-preferences` skill is how a session runs one.

- **Accepting is the user's.** Never accept a trial they have not seen. No MCP tool accepts or rejects one, since the server
  cannot tell a person's yes from Claude's.
- **A user has at most one.** A new one replaces one that has finished, and is refused while one is scoring. Over MCP it is also
  refused while one waits to be accepted or rejected, until the user agrees to lose it. One silent for an hour counts as failed.
  Its row, one to a user, is stored before its Workflow is created, so of two started at once only one is paid for.
- **It scores as the daily run does, by the same code** (`scoreAll` in `api/src/pipeline/scoring.ts`), in a
  Workflow of its own, `news-trial`. It is not a run, and not on the status page.
- **Every read of the reading view goes through `scoredRows()`** in `api/src/reading-view/read.ts`, which takes the trial's
  judgment of an item where there is one and the live score otherwise.
- **Accepting** makes the proposal the user's, recorded as the settings' own operations, copies the trial's scores over the live
  ones and removes the trial, in one `changeSettings()`: all of it or nothing. It is refused once the preferences differ from what
  they were as the trial started.
- **A trial has a page of its own, `/trial/<id>`,** where the address Claude and the command give leads
  (`web/src/routes/trial/`). While it is scored the page shows no story, only what is tried, about how long it takes and that the
  user's live news has not changed, and it becomes what the trial would change by itself. Before, the preview showed
  the user's own reading view under "Still scoring", which passed for the result. Moses chose a plain page over a dialog on a
  blurred reading view.
- **What a trial would change is four lists** (`web/src/lib/trial/Changes.svelte`, from `compare.ts`), Moses's own, each
  under a sentence of his and each folding: "Now Left Out" and "No Longer Left Out", every story with the dislike under it,
  since he judges the story first and wants the reason only when he disagrees; and "Most Moved Up" and "Most Moved Down",
  the ten furthest each way, whether or not they cross the cut. A smaller move is shown nowhere: it cannot be told from
  chance, which both of those lists say. No score, no count, no like, and nothing can be closed there.
- **What is tried is said in the strip's box, on the trial's page and over its reading view, and never over the live
  news:** Moses would not have it on the front door, where it describes nothing. On the trial's page the two ways out stay
  at the foot of the window, with the lists going under them.
- **A trial gives the user three places, and a strip of three tabs under the header of each leads between them**
  (`web/src/lib/trial/TrialTabs.svelte`): "Live news", the user's own reading view; "Trial news", `/?trial=<id>`, the
  reading view as it would be; and "Trial details", the trial's page. Moses wanted to go back and forth between the live
  news and the trial's. A bar over the top of the window, with the trial's note and "Ready" over live news that showed
  neither, read as being about the stories under it; and a switch beside a "See trial" button left it unclear which did
  what. The strip is part of the page and scrolls with it. Going between the two reading views keeps the tab and the search.
- **A trial that is not ready has no reading view:** its strip has no middle tab and says how it stands, and
  `/?trial=<id>` is sent to the trial's page.
- **The user's own reading view says that they have a trial,** in that strip. This changed what deanmoses/News#96 decided,
  since the address was otherwise the only way back to a trial. `GET /api/reading-view` answers it as `trial`, read in the
  batch it already makes.
- **Whatever shows a trial that is scoring asks every few seconds how it stands** (`web/src/lib/trial/watch.ts`), and never
  fetches the reading view again for it, which would move the stories under the user.
- **A trial is decided on its own page alone:** Moses chose one place to decide over a second pair of buttons.
- **Nothing can be closed or put back in the trial's reading view** (`frozen` in `web/src/lib/reading-view/reading.svelte.ts`): it is somewhere to
  look, and a story closed there would be closed for good.

Traps:

- An item collected after the trial started keeps the score the old preferences gave it.
- A story opened from the trial's page is not recorded as an open: looking a trial over is not reading, and a place for it
  would mean rebuilding `item_state` and `item_open` for their checks.
- A cluster's versions are listed apart on the trial's page, as in the comparison.
- In the trial's reading view only the scores are the trial's: the search and the closed lists show live data.
- Comparing with the stored scores overstates a change: a trial that proposed nothing still moved about one item in eight
  across the cut.
