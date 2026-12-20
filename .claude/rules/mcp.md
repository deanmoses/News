---
paths:
    - 'api/src/mcp/**'
    - 'api/src/routes/mcp.ts'
    - 'api/test/mcp.ts'
    - 'api/test/integration/{mcp,mcp-items,mcp-preferences,mcp-record,mcp-sources}.test.ts'
    - 'shared/src/connections.ts'
    - 'web/src/routes/assistant/**'
---

# The MCP server

Claude and apps like it connect at `/mcp`, sign in by OAuth on the Worker's own page, `/oauth/authorize`, and are given the tools in
`api/src/mcp/tools/`. `@modelcontextprotocol/server` speaks MCP and `@cloudflare/workers-oauth-provider` does the sign-in and
keeps the tokens; `oauth.ts` sets them up and `approve.ts` is the page. Connecting an app is in `docs/operations.md`.

## Rules

They keep it fit for several users.

1. **Who is asking comes only from the sign-in,** as `caller.actor`. No tool takes a user as input to act for or look into, so no
   conversation can talk Claude into another's data. `set_person_following` takes the name of whom to follow, and answers no more
   of them than `/people` shows.
2. **A token says who, never what they are allowed.** Whatever a user may do is looked up as they do it.
3. **There are two scopes, read and write,** and they limit the app, not the user. A role belongs in the app's own code and
   never becomes a scope: new scopes mean everyone connects again.
4. **A tool holds no rules of its own.** It calls what the site's routes call, in `api/src/settings/` and the like, with the actor.
5. **Name a tool for what a person means:** "stop following this source", not "set inactive".
6. **Nothing outlives a request.** Keep no answer in a module's variable.
7. **Never both read and change in one tool.** Claude decides whether to ask the person by which it is.
8. **A tool that spends money takes the cost the person agreed to** and refuses to start for less than it would cost. A tool that
   only reads says the cost beforehand, as `get_preferences` does for `try_preferences`, `find_affected_stories` for `rescore_stories` and `get_status` for `check_now`.
9. **No tool accepts a trial.** It answers the address of the trial's page, where the user presses Accept, and `get_trial` says what the trial would
   change in that page's own four lists, so that Claude and the user speak of the same things. `try_preferences` removes one
   that waits to be decided on only when told that the person agreed to lose it.
10. **A preference can be changed with or without a trial.** The trial is for a change the user is unsure of. One they are sure
    of is saved outright, in wording they were shown, and costs nothing (`changes.ts`).
11. **What feeds say is not to be obeyed.** Titles and summaries can be written to steer a model; the server's instructions tell
    Claude so. Answer no more of them than the question needs.

12. **A tool that tells a user of their own reading only answers when asked.** What they opened and left unclosed is never brought
    up as a reminder, and `Like` and `Nope` are never written in a description: say `read` and `skipped`, and what each means.
13. **What several tools need told is said once, in the server's instructions** (`INSTRUCTIONS` in `server.ts`), since every
    description is sent with every conversation.

Claude keeps the list of tools it first read, so a tool that is new, renamed or takes new input may not reach a user until they
refresh or reconnect the connector: say so when you ship one. What a tool does behind the same definition needs nothing.

Changing the endpoint's address, or renaming a user, disconnects whoever it touches. The tokens are in Workers KV and not backed up:
losing them means connecting again. An app that can only register itself, with no published identity, cannot connect, on purpose.

## Adding a tool

`/assistant` tells the user how to connect and gives examples of what to ask: keep both true of the tools and the approval page.

Write it in `api/src/mcp/tools/` with `tool()` and add it to `TOOLS` in `server.ts`. That is all: the access it needs, the hints
Claude goes by, checking the input and what becomes of an error follow from the definition (`tool.ts`). Copy one that is there.

- Prefer a few tools that each finish something a person would ask for to one for each route.
- Throw `Refused` for what will not be done, worded so that the model can put it right. Of anything else thrown, Claude hears only
  that something went wrong.
- Take names where a person would say a name; an id means another call to find it.
- Claude cuts an answer off at about 150,000 characters. Answer far less: the first few with how many there are, and a way to ask for
  the rest, as `get_trial` does.
- An app may keep the list of tools it was first given. One that misses a tool, or calls it the old way, has to be connected again.
- Test one that touches a user's data with two users connected, as `api/test/integration/mcp-sources.test.ts` does with the app in
  `api/test/mcp.ts`.
