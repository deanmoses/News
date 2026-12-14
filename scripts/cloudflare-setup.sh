#!/usr/bin/env bash
# What the Worker needs to exist in the Cloudflare account before its first deploy, made with Wrangler so it lives here
# rather than in a browser. Idempotent: run it once for a new account and again whenever it grows a step. Needs
# `wrangler login` as a member of the account api/wrangler.jsonc names.
#
# Not here, because a deploy makes them from api/wrangler.jsonc: the Worker itself, its hostname's DNS record and
# certificate, and its schedule. The Worker has to exist before its secret can be set, so on a new account the first
# deploy comes between two runs of this.
#
# Usage: scripts/cloudflare-setup.sh

set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR/api"
PATH="$DIR/node_modules/.bin:$PATH"
export WRANGLER_HIDE_BANNER=true

DATABASE=news

# The id of the D1 database of a name, or nothing when there is none.
database_id() {
    wrangler d1 list --json |
        node -e 'const name = process.argv[1]; let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => console.log(JSON.parse(text).find((database) => database.name === name)?.uuid ?? ""));' "$1"
}

echo "D1 database \"$DATABASE\""
id=$(database_id "$DATABASE")
if [ -z "$id" ]; then
    wrangler d1 create "$DATABASE" >/dev/null
    id=$(database_id "$DATABASE")
fi
echo "  database_id for api/wrangler.jsonc: $id"

# Signs the session cookie. Made here and sent straight to Cloudflare, so no copy is kept: to log the reader out
# everywhere, replace it with `openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET` from api/.
echo "Worker secret SESSION_SECRET"
if wrangler secret list | grep -q '"SESSION_SECRET"'; then
    echo "  already set"
else
    openssl rand -hex 32 | wrangler secret put SESSION_SECRET >/dev/null
    echo "  set"
fi

# What `wrangler dev` reads in place of the Worker's secrets and deployed variables.
echo "api/.dev.vars for local development"
if [ -f .dev.vars ]; then
    echo "  already there"
else
    printf 'SESSION_SECRET=%s\nLOCAL_ORIGINS=http://localhost:8787,http://localhost:5173\n' "$(openssl rand -hex 32)" >.dev.vars
    echo "  written"
fi

echo "Done"
