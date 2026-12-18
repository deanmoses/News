---
paths:
    - 'api/src/db/**'
    - 'api/migrations/**'
    - 'api/test/db/**'
    - 'api/scripts/*migration.ts'
---

# Database

`api/src/db/schema.ts` is the source of truth, and its comments describe each table. After changing it, run
`npm run db:generate --workspace api`. Never hand-write or edit a migration; lint fails when migrations and schema disagree.

- **Migrations only add.** They reach production a moment before the Worker that uses them, so the old Worker runs against
  the new schema. A removal says why on a `-- non-additive: <reason>` line.
- **A list goes to a statement as one value,** through `isAmong()` or `rowsOf()` of `api/src/db/lists.ts`, since D1 takes a hundred. Lint
  refuses `inArray`, but cannot see an insert of many rows: do that in `chunks()`, or from a `select`.
- **No personal row is in a migration,** nor any user.
- **Every rule about a single row is a check constraint,** tested in `api/test/db/constraints.test.ts`. The exception is
  a column added to a table that cannot be rebuilt: the code that writes it holds its rule, and its comment says so.
  Another is which acts `times_done` counts, held by the column's type alone so that a new one needs no migration.

SQLite cannot add a check to a table that exists, so drizzle-kit rebuilds the table, in a way D1 cannot run for a table
others point at (`api/src/db/rebuild.ts` says why). Lint refuses it:

- **`item`, `story` and `trial` cannot be rebuilt.** Dropping one deletes every row that hangs off it: scores, closed items,
  which cluster each item is in (`story` is the table of clusters), a trial's scores.
- **`source`, `user` and `preferences_version` can:** right after `db:generate`, run
  `npm run db:rebuild --workspace api -- '<reason>'`, which rewrites the newest migration. Try it on a local database with
  rows in every table first.
- **A column added with a check takes two migrations:** generate once with the column alone, then again with its check. In one,
  drizzle-kit copies the column out of the old table, which has none, and it fails on the first row. Tests have no rows then.
- **To rename a column that has a check,** add the new one beside the old in `schema.ts`, generate once, and run `db:rebuild` with
  `--fill=<table>.<old>:<new>`, which copies the values. Drop the old one in the next release.
- **To rename a table,** add the new one beside the old, with `--copy=<old>:<new>` on `db:rebuild`, and drop the old one in the next
  release. To change a word in a checked column, add `--respell=<table>.<column>:<old>:<new>`.

**When a rebase stops on `api/migrations/meta/_journal.json`,** another session pushed a migration first. Settle
`api/src/db/schema.ts` to hold both changes, run `npm run db:regenerate --workspace api`, which makes this change's migration
again on top of the other's, then `git add api && git rebase --continue`.
