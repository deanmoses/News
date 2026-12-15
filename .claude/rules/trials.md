---
paths:
    - 'api/src/trial/**'
    - 'api/src/routes/trial.ts'
    - 'api/src/mcp/tools/preferences.ts'
    - 'api/scripts/trial.ts'
    - 'api/test/integration/trial.test.ts'
    - 'shared/src/trial.ts'
    - 'web/src/lib/reading-view/TrialBar.svelte'
---

# Trials

A trial is a proposal for the preferences and the scores it gives what the reading view could show. No setting and no live
score changes until it is accepted. deanmoses/News#96 is the design and holds what is still proposed; the
`tune-preferences` skill is how a session runs one.

- **Accepting is the reader's.** Never accept a trial they have not seen. No MCP tool accepts or rejects one, since the server
  cannot tell a person's yes from Claude's.
- **A reader has at most one.** A new one replaces one that has finished, and is refused while one is scoring. Over MCP it is also
  refused while one waits to be accepted or rejected, until the reader agrees to lose it. One silent for an hour counts as failed.
- **It scores as the daily run does, by the same code** (`scoreAll` in `api/src/pipeline/scoring.ts`), in a
  Workflow of its own, `news-trial`. It is not a run, and not on the status page.
- **Every read of the reading view goes through `scoredRows()`** in `api/src/reading-view/read.ts`, which takes the trial's
  judgment of an item where there is one and the live score otherwise.
- **Accepting** makes the proposal the reader's through the settings' own operations, copies the trial's scores over the live
  ones and removes the trial. It is refused once the preferences differ from what they were as the trial started.
- **Deciding in the preview loads no page again.** Accepting keeps what is on screen, since it is already the result; rejecting
  swaps it for the live reading view. It is not done ahead of the server, which can refuse.

Traps:

- The settings are changed in several steps and the scores copied after, not in one batch. A failure partway leaves some lists
  changed, and the trial can then only be started again.
- Live scores are everyone's, so accepting any reader's trial changes what every reader sees.
- An item collected after the trial started keeps the score the old preferences gave it.
- In the preview, `/?trial=<id>`, only the reading view's scores are the trial's. Closing an item there is real, and the search
  and the closed lists show live data.
- Comparing with the stored scores overstates a change: a trial that proposed nothing still moved about one item in eight
  across the cut.
