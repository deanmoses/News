# Ideas for later

Not planned; recorded so they aren't lost.

## Let actions teach the ranker

Use what Moses does with items as a signal: "I've read it" is positive, "I won't read it" is negative,
and letting something expire untouched is weakly negative.

The ranker would not change its rules silently. Periodically it would propose a change in plain English
(for example, "you've skipped six pieces on military hardware; leave those out?") and Moses would accept
or reject it. An accepted change becomes a new preferences version, so the preferences stay readable and
trusted.
