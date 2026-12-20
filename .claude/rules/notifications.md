---
paths:
    - 'api/src/pipeline/{runs,workflow}.ts'
    - 'api/src/trial/workflow.ts'
    - 'api/wrangler.jsonc'
    - 'scripts/cloudflare-setup.sh'
---

# Notifications

They are Moses's own, through Pushover, about this product failing. Anything a user is to be told goes another way.

- **The Worker never calls Pushover.** Cloudflare's Workers Issues groups uncaught exceptions, 5xx answers, invocations that die and
  `console.error` lines, and sends a kind of failure when it is new and when it is back after twelve quiet hours. `scripts/cloudflare-setup.sh`
  makes all of it but the Pushover application and its webhook, which are made by hand on Pushover's site.
- **So `console.error` notifies Moses.** Use it for what he should look into, and `console.warn` or `console.log` for the rest. One feed that fails is not
  that: the status page has it.
- **Log an `event` and an `error`.** The text of `error` is the notification, so it says what went wrong by itself, and names no user: it leaves
  for Pushover. The other fields stay in Cloudflare's log.
- **Issues does not see a Workflow that throws,** which Cloudflare logs as one that went well (tried in production on 18 December 2026). So each
  Workflow logs its own failure, and a new one has to as well.
- **A run that goes wrong without throwing logs it itself,** since the Workflow completes: `pipeline_unscored`. So does whatever finds a run that
  died without a word (`pipeline_died`) or a daily one that never started (`daily_run_missed`).
- **Bots' scans are marked ignored, by hand.** Issues also reports each kind of "Potential vulnerability scan", and no automation or policy can
  leave a type out. A new kind notifies once: if its requests got nothing, set its status to `ignored` through Cloudflare's API.
- **Everything goes at priority 0,** which keeps quiet hours: late news is not worth waking anyone. Issues cannot tell kinds of failure
  apart, so another priority would need the Worker to call Pushover.
- **Nothing tells of the Worker being down altogether,** or of its schedule not firing at all. That would need a check from outside, as the
  gallery has in Grafana, which Moses did not want here.
