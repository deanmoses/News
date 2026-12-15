---
paths:
    - 'api/src/auth/**'
    - 'api/src/http/**'
    - 'api/src/routes/app.ts'
    - 'api/scripts/{invite,token,remove-user,session,users}.ts'
    - 'api/test/integration/{auth,passkeys,tokens}.test.ts'
    - 'web/src/lib/auth/**'
---

# Login

Passkeys and a signed, stateless session cookie.

- **Everything under `/api/` needs a session** but the health check and `/api/auth/`. A new route there is behind login without
  doing anything. `/mcp` takes only tokens of its own.
- **A script sends an access token** as `Authorization: Bearer <token>` (`api/src/auth/tokens.ts`). It is a user's, and is
  `full` or only reads.
- **A browser's write must come from the site's own origin;** one with no `Origin` header passes, as a script's does. Never
  change state on a GET.
- **A removed user is locked out at once.** `isUser` is asked of every session and at `/mcp`; access tokens are not checked
  against it, so removal deletes them. Anything new that lets a user in must do one or the other.
- **Removal cannot be undone,** and no command gives the name a login again: the row stays for the record of changes.
- **Ways back in:** `invite` prints a 7-day link that creates a passkey, also after losing every one. Replacing
  `SESSION_SECRET` logs every browser out; apps connected through MCP stay, and are ended from the status page.
- **Local origins** belong in `api/.dev.vars`, the tests and the scripts that write it, never in deployed config.
