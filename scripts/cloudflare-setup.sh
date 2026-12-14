#!/usr/bin/env bash
# What the Worker needs to exist in the Cloudflare account before its first deploy, made with Wrangler so it lives here
# rather than in a browser. Idempotent: run it once for a new account and again whenever it grows a step. Needs
# `wrangler login` as a member of the account api/wrangler.jsonc names.
#
# Not here, because a deploy makes them from api/wrangler.jsonc: the Worker itself, its hostname's DNS record and
# certificate, and its schedule.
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

echo "Done"
