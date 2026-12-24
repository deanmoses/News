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

# Where the daily run keeps its copy of the sources and preferences; see api/wrangler.jsonc.
BUCKET=news-backup
echo "R2 bucket \"$BUCKET\""
if wrangler r2 bucket info "$BUCKET" >/dev/null 2>&1; then
    echo "  already there"
else
    wrangler r2 bucket create "$BUCKET" >/dev/null
    echo "  created"
fi

# The apps connected through MCP and the hashes of their tokens; see .claude/rules/mcp.md.
NAMESPACE=news-oauth
namespace_id() {
    wrangler kv namespace list |
        node -e 'const title = process.argv[1]; let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => console.log(JSON.parse(text).find((namespace) => namespace.title === title)?.id ?? ""));' "$1"
}
echo "KV namespace \"$NAMESPACE\""
id=$(namespace_id "$NAMESPACE")
if [ -z "$id" ]; then
    wrangler kv namespace create "$NAMESPACE" >/dev/null
    id=$(namespace_id "$NAMESPACE")
fi
echo "  id of OAUTH_KV for api/wrangler.jsonc: $id"

# Signs the session cookie. Made here and sent straight to Cloudflare, so no copy is kept: to log the user out
# everywhere, replace it with `openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET` from api/.
echo "Worker secret SESSION_SECRET"
if grep -q '"SESSION_SECRET"' <<<"$(wrangler secret list)"; then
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

# The account's name under workers.dev. Nothing is served there (api/wrangler.jsonc turns that address off), but
# Cloudflare will not deploy a Workflow to an account without one. Wrangler has no command for it, so this asks the
# API, with the deploy's token from .env at the repo's root.
SUBDOMAIN=deanmoses
ACCOUNT=$(sed -n 's/.*"account_id": *"\([0-9a-f]*\)".*/\1/p' wrangler.jsonc)
subdomain_api() {
    local token
    token=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' "$DIR/.env" | tr -d "\"'" | head -n 1)
    curl --silent --show-error --header "Authorization: Bearer $token" --header 'Content-Type: application/json' \
        "$@" "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/workers/subdomain"
}
subdomain_name() {
    node -e 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => console.log(JSON.parse(text).result?.subdomain ?? ""));'
}
echo "workers.dev subdomain"
current=$(subdomain_api | subdomain_name)
if [ -n "$current" ]; then
    echo "  already $current.workers.dev"
else
    made=$(subdomain_api --request PUT --data "{\"subdomain\":\"$SUBDOMAIN\"}" | subdomain_name)
    if [ "$made" != "$SUBDOMAIN" ]; then
        echo "  could not register $SUBDOMAIN.workers.dev; the name may be taken, or the token in .env may not allow it" >&2
        exit 1
    fi
    echo "  registered $made.workers.dev"
fi

# Lets a returning browser send its first request along with the handshake (0-RTT), which saves it a trip. Someone who
# captured such a request could send it again, which is harmless while no GET changes anything; Cloudflare takes no POST
# this way. A setting of the zone, so it goes by the API too.
ZONE=deanmoses.com
zone_api() {
    local token path=$1
    shift
    token=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' "$DIR/.env" | tr -d "\"'" | head -n 1)
    curl --silent --show-error --header "Authorization: Bearer $token" --header 'Content-Type: application/json' \
        "$@" "https://api.cloudflare.com/client/v4/zones$path"
}
echo "0-RTT on $ZONE"
zone=$(zone_api "?name=$ZONE" | node -e 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => console.log(JSON.parse(text).result?.[0]?.id ?? ""));')
if [ -z "$zone" ]; then
    echo "  no such zone, or the token in .env may not read it" >&2
    exit 1
elif grep -q '"value":"on"' <<<"$(zone_api "/$zone/settings/0rtt")"; then
    echo "  already on"
elif grep -q '"value":"on"' <<<"$(zone_api "/$zone/settings/0rtt" --request PATCH --data '{"value":"on"}')"; then
    echo "  turned on"
else
    echo "  could not turn it on; the token in .env may not allow it" >&2
    exit 1
fi

# What notifies Moses: each new kind of failure that Cloudflare's Workers Issues finds in the Worker, and one that is back
# after a quiet while, goes through a Pushover webhook (.claude/rules/notifications.md). The webhook's URL is a secret,
# since whoever has it can send through it. Wrangler has no command for any of this. The Worker has to have been
# deployed, and the token in .env needs to edit both Notifications and Workers Observability.
# Only this reads the URL, and only to make the webhook: Cloudflare keeps it, so it can go from .env afterwards.
account_api() {
    local token path=$1
    shift
    token=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' "$DIR/.env" | tr -d "\"'" | head -n 1)
    curl --silent --show-error --header "Authorization: Bearer $token" --header 'Content-Type: application/json' \
        "$@" "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT$path"
}
# Evaluates an expression on the API's answer, `result`; stops with what the API said when it refused.
answer() {
    # shellcheck disable=SC2016 # the ${} is JavaScript's
    node -e 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => {
        const { success, errors, result } = JSON.parse(text);
        if (!success) { console.error("  Cloudflare refused:", JSON.stringify(errors)); process.exit(1); }
        console.log(new Function("result", "name", `return ${process.argv[1]}`)(result, process.argv[2]) ?? "");
    });' "$@"
}
PUSHOVER=Pushover
echo "Notifications to \"$PUSHOVER\""
pushover_url=$(sed -n 's/^PUSHOVER_4_MOSES_WEBHOOK=//p' "$DIR/.env" | tr -d "\"'" | head -n 1)
webhook=$(account_api /alerting/v3/destinations/webhooks | answer 'result.find((each) => each.name === name)?.id' "$PUSHOVER")
if [ -n "$webhook" ]; then
    echo "  webhook already there"
elif [ -z "$pushover_url" ]; then
    echo "  no PUSHOVER_4_MOSES_WEBHOOK in .env; add it and run this again" >&2
    exit 1
else
    # By stdin, so that the URL is in no process's arguments.
    webhook=$(URL="$pushover_url" NAME="$PUSHOVER" node -e 'console.log(JSON.stringify({ name: process.env.NAME, url: process.env.URL }))' |
        account_api /alerting/v3/destinations/webhooks --request POST --data @- | answer 'result.id')
    echo "  webhook created"
fi
POLICY='Workers Issues: Pushover'
policy=$(account_api /alerting/v3/policies | answer 'result.find((each) => each.name === name)?.id' "$POLICY")
if [ -n "$policy" ]; then
    echo "  policy already there"
else
    policy=$(account_api /alerting/v3/policies --request POST --data "{
        \"name\": \"$POLICY\", \"enabled\": true, \"alert_type\": \"workers_observability_real_time_issue\",
        \"mechanisms\": { \"webhooks\": [{ \"id\": \"$webhook\" }] }
    }" | answer 'result.id')
    echo "  policy created"
fi
# `automation <name> <trigger>`: the trigger is the API's field and its value.
automation() {
    local there
    there=$(account_api /workers/observability/issues/automations | answer 'result.automations.find((each) => each.name === name)?.id' "$1")
    if [ -n "$there" ]; then
        echo "  \"$1\" already there"
    else
        account_api /workers/observability/issues/automations --request POST \
            --data "{ \"name\": \"$1\", \"enabled\": true, \"service\": \"news\", \"policyId\": \"$policy\", $2 }" |
            answer 'undefined' >/dev/null
        echo "  \"$1\" created"
    fi
}
automation 'A new failure' '"afterOccurrences": 1'
# Twelve hours, so that what fails in every daily run notifies every day.
automation 'A failure that is back' '"afterInactivitySeconds": 43200'

# Pays for scoring. The key is made in the Anthropic console and kept in .env at the repo's root; this copies it to the
# Worker and to local development, and never prints it.
anthropic_key() {
    [ -f "$DIR/.env" ] && sed -n 's/^ANTHROPIC_API_KEY=//p' "$DIR/.env" | tr -d "\"'" | head -n 1
}
echo "Worker secret ANTHROPIC_API_KEY"
if grep -q '"ANTHROPIC_API_KEY"' <<<"$(wrangler secret list)"; then
    echo "  already set"
elif [ -n "$(anthropic_key)" ]; then
    anthropic_key | wrangler secret put ANTHROPIC_API_KEY >/dev/null
    echo "  set from .env"
else
    echo "  no ANTHROPIC_API_KEY in .env; add it and run this again" >&2
    exit 1
fi
echo "ANTHROPIC_API_KEY in api/.dev.vars"
if grep -q '^ANTHROPIC_API_KEY=' .dev.vars; then
    echo "  already there"
else
    printf 'ANTHROPIC_API_KEY=%s\n' "$(anthropic_key)" >>.dev.vars
    echo "  added from .env"
fi

echo "Done"
