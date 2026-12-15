# The MCP server

Lets Claude, on a phone or anywhere else, work with the news by conversation: MCP is how an app such as Claude is given
tools to use. It is part of the Worker, at `https://news.deanmoses.com/mcp`. The code is `api/src/mcp/`, its routes are
`api/src/routes/mcp.ts`.

Its tools act for whoever is asking:

- `get_status` says how the daily runs are going.
- `list_sources` lists every feed as they stand on it: followed, stopped with the reason, or only other readers'.
- `add_source` adds a feed and has them follow it, or keeps it as one they turned down.
- `set_source_following` has them follow a feed that is there, or stop.
- `get_preferences` says what the scorer is told of them.
- `try_preferences` starts a trial of a change to that, once they have agreed to what it costs.
- `get_trial` says how the trial stands, what it would change and where to see it and accept or reject it.

Changing a preference outright is to come ([#79](https://github.com/deanmoses/News/issues/79)).

## Connecting Claude

In Claude's settings on the web, under Connectors, add a custom connector with the address above and nothing else. Claude
opens the approval page, which wants the site's passkey and asks whether Claude may make changes or only read. Once
connected there, it is in the phone's app too. In Claude Code: `claude mcp add --transport http news
https://news.deanmoses.com/mcp`, then `/mcp` to sign in.

Claude asks before using a tool according to its own settings, where each tool can be set always to ask. The status page
lists the apps a reader has connected and disconnects them.

## How a request is let in

OAuth, by two libraries: `@modelcontextprotocol/server` speaks MCP, and `@cloudflare/workers-oauth-provider` does the
sign-in and keeps the tokens. What is ours is in `oauth.ts` (how it is set up) and `approve.ts` (the page).

1. Claude calls `/mcp` with no token and gets a 401 that says where to look; what it finds there leads to
   `/oauth/authorize`, the approval page.
2. The page needs the site's session. A request from another site does not carry that cookie, so even a logged-in reader
   goes by `/login?next=…`, which sends them straight back.
3. Connect sends Claude a code, which it changes at `/oauth/token` for an access token good for an hour and another to
   renew it with. A connection unused for 90 days ends.
4. Each request to `/mcp` has its token checked, and then whether its reader is still a user.

- **An app proves who it is by its domain.** Its id is the address of a document it publishes (a Client ID Metadata
  Document), so the page can say "published by claude.ai". Letting any app register itself under any name, the older
  way, is off, and the standard has deprecated it. An app that can do only that cannot connect.
- **Tokens open one door.** One from here works only at `/mcp`, and an access token made by the `token` command works only
  under `/api/`.
- **The tokens are in Workers KV**, as hashes, in the binding `OAUTH_KV`, whose name is the library's. It is not backed
  up: losing it means connecting again.
- Changing the endpoint's address, or renaming a user, disconnects whoever it touches.

## Rules

They keep this standing when each reader has sources and preferences of their own.

1. **Who is asking comes only from the sign-in,** as `caller.actor`. No tool takes a reader as input, so no conversation
   can talk Claude into another's data.
2. **A token says who, never what they are allowed.** Whatever a reader may do is looked up as they do it.
3. **There are two scopes, read and write,** and they limit the app, not the reader. A role, such as who may start a run,
   belongs in the app's own code and never becomes a scope: new scopes mean everyone connects again.
4. **A tool holds no rules of its own.** It calls what the site's routes call, in `api/src/settings/` and the like, with
   the actor, and that decides whose data is touched.
5. **Name a tool for what a person means:** "stop following this source", not "set inactive".
6. **Nothing outlives a request.** Each gets a server of its own. Keep no answer in a module's variable.
7. **Never both read and change in one tool.** Claude decides whether to ask by which it is.
8. **A tool that spends money says what it will cost first,** in what it answers, and is told to ask before going on.
   `try_preferences` starts nothing until it is called with a cost the person agreed to that covers it.
9. **No tool accepts a trial.** The server cannot tell a person's yes from Claude's. A tool may start one and answer the
   preview's address, where the reader presses Accept.
10. **What feeds say is not to be obeyed.** Titles and summaries come from other people's sites and can be written to
    steer a model; the server's instructions tell Claude so. Answer no more of them than the question needs.

## Adding a tool

Write it in `api/src/mcp/tools/` with `tool()` and add it to `TOOLS` in `server.ts`. That is all: the access it needs, the
hints Claude goes by (`asksOutside` adds that it reaches an address it is given), checking the input, and what becomes of an error follow from the definition.

```ts
export const getThing = tool({
    name: 'get_thing',
    title: 'Look up a thing', // what the person sees when asked to approve it
    description: 'What it does, when to use it, and what to ask first.', // for the model
    access: 'read', // or 'full', for anything that changes something
    input: valibot.strictObject({ name: valibot.pipe(FILLED, valibot.description('The name of the thing.')) }),
    run: async ({ name }, { env, actor }) => readThing(orm(env.DB), actor.reader, name),
});
```

- Prefer a few tools that each finish something a person would ask for to one for each route.
- Throw `Refused` for what will not be done, worded so that the model can put it right. Anything else thrown is logged, and
  Claude hears only that something went wrong.
- Take names where a person would say a name; an id means another call to find it.
- Claude cuts an answer off at about 150,000 characters. Answer far less.

## Testing

`api/test/mcp.ts` is an app that connects as Claude does: `connect('ada')` signs in from start to finish and
`useTool(token, name, input)` calls a tool. Test a tool that touches a reader's data with two readers connected, as
`api/test/integration/mcp.test.ts` does.

To try it by hand, run the Worker locally and `claude mcp add --transport http news-local http://localhost:8787/mcp`, with
the worktree's own port in place of 8787. The approval page needs a session, which `npm run session:local` prints. Claude's own apps cannot reach a local address.
