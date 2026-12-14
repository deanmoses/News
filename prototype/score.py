# /// script
# requires-python = ">=3.10"
# dependencies = ["anthropic"]
# ///
"""Score items.json against preferences.md with Claude -> auto_scores.json.

Run from the repo root:  uv run prototype/score.py
Needs ANTHROPIC_API_KEY in the environment or in a .env file at the repo root.
"""
import json, os, sys
from datetime import date
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import anthropic

HERE = Path(__file__).parent
ROOT = HERE.parent
# Haiku agreed closely with Opus on 819 items (same top ten, 87% same show/hide) at about 1/20 the cost.
# The real preferences are personal and stay out of git; the example shows the format.
PREFS = ROOT / "private" / "preferences.md"
if not PREFS.exists():
    PREFS = HERE / "preferences.example.md"
MODEL = "claude-haiku-5-5"
for _a in sys.argv[1:]:  # --model=claude-opus-5-5 for an occasional check against the stronger model
    if _a.startswith("--model="):
        MODEL = _a.split("=", 1)[1]
# Server-side refusal fallback is not offered on Haiku.
EXTRA = {} if "haiku" in MODEL else {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
BATCH = 30

CATEGORIES = [
    "keep",
    "US politics or government",
    "Upcoming election",
    "Routine foreign politics",
    "Specialist or developer-only",
    "Daily briefing or same-week reaction",
    "Round-up or anthology",
    "Entertainment or pop culture",
    "Opinion or column",
    "Markets and finance",
    "Crime or violence",
    "Fluff, promo or housekeeping",
    "Alarmist or bad-news framing",
    "Newsletter teaser",
    "Other",
]

TOPICS = ["AI", "Science", "Progress", "World affairs", "Companies and business",
          "Technology", "Cities and urban design", "Society and ideas", "Other"]

SYSTEM = """You are the editor of a one-reader newspaper. Each morning the reader opens a single page \
and wants the few pieces most worth his time at the top, with everything he would not read left off. \
He has deliberately stepped away from the news for his own peace of mind, so showing him something he \
has asked not to see costs far more than missing something good. When in doubt about an excluded \
topic, leave the item out.

You will be given a batch of items, each with a source, date, headline and short summary. That is all \
the reader sees before deciding to click, and it is all you should judge from.

For each item return:
- score: 0-100, how much this reader would want to read it.
    85-100  he would be glad it was at the very top
    70-84   clearly worth his time
    50-69   readable but unremarkable
    0-49    left out
- category: "keep" if the score is 50 or more; otherwise the single best reason it is left out.
- topic: the one subject area the piece mainly belongs to. Use "Progress" for stories whose point is that \
something in the world got better. Use "AI" for any piece mainly about artificial intelligence, including \
AI applied to another field.
- reason: for kept items, one plain line (at most 14 words) saying what the piece offers him, written \
as a description of the piece, not as praise. For left-out items, repeat the category.

Use the whole range. Most feeds are mostly unremarkable; a score of 85 or more should be rare. \
Judge each item on its own, but if two items in a batch cover the same story, score the weaker one \
45 with category "Other".

Today's date is {today}. Apply the dated "current interests" only while they are in force.

These are the reader's preferences, in his own terms. The section on what matters most is in priority order: \
when two pieces are equally well made, the one higher on that list scores higher. Later rules win over earlier ones.

<preferences>
{preferences}
</preferences>"""

SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "score": {"type": "integer"},
                    "category": {"type": "string", "enum": CATEGORIES},
                    "topic": {"type": "string", "enum": TOPICS},
                    "reason": {"type": "string"},
                },
                "required": ["id", "score", "category", "topic", "reason"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["items"],
    "additionalProperties": False,
}


def load_env():
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


def score_batch(client, system, batch):
    listing = "\n\n".join(
        f"id: {i['id']}\nsource: {i['source']}\nformat: { {'watch': 'video', 'listen': 'podcast'}.get(i.get('kind'), 'article') }\ndate: {i['date']}\nheadline: {i['title']}\nsummary: {i['summary']}"
        for i in batch
    )
    response = client.beta.messages.create(
        model=MODEL,
        max_tokens=16000,
        system=system,
        messages=[{"role": "user", "content": f"Score these {len(batch)} items.\n\n{listing}"}],
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
        # If the model declines a batch on policy grounds, let the API retry it on a fallback model.
        **EXTRA,
    )
    if response.stop_reason != "end_turn":
        print(f"  batch starting at id {batch[0]['id']} stopped with {response.stop_reason}; left unscored", file=sys.stderr)
        return {}, response.usage
    text = next(b.text for b in response.content if b.type == "text")
    wanted = {str(i["id"]) for i in batch}
    return {r["id"]: r for r in json.loads(text)["items"] if r["id"] in wanted}, response.usage


def main():
    load_env()
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
        sys.exit("No API key found. Put ANTHROPIC_API_KEY=... in .env at the repo root.")
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    src = HERE / (args[0] if args else "items.json")
    out = HERE / (args[1] if len(args) > 1 else "auto_scores.json")
    items = json.load(open(src))
    # Only score what hasn't been scored; --all rescores everything (after preferences change).
    scores = json.load(open(out)) if out.exists() and "--all" not in sys.argv else {}
    live = {str(i["id"]) for i in items}
    scores = {k: v for k, v in scores.items() if k in live}
    items = [i for i in items if str(i["id"]) not in scores]
    if not items:
        sys.exit(f"nothing new to score ({len(scores)} already scored)")
    system = SYSTEM.format(preferences=PREFS.read_text(), today=date.today().isoformat())
    try:
        client = anthropic.Anthropic()
        batches = [items[i:i + BATCH] for i in range(0, len(items), BATCH)]
        with ThreadPoolExecutor(4) as ex:
            results = list(ex.map(lambda b: score_batch(client, system, b), batches))
    except anthropic.AuthenticationError:
        sys.exit("No valid API key. Put ANTHROPIC_API_KEY=... in .env at the repo root.")
    except anthropic.RateLimitError:
        sys.exit("Rate limited; wait a minute and run again.")
    except anthropic.APIStatusError as e:
        sys.exit(f"API error {e.status_code}: {e.message}")
    except anthropic.APIConnectionError:
        sys.exit("Could not reach the API; check the network.")

    tin = tout = 0
    for got, usage in results:
        scores.update(got)
        tin += usage.input_tokens
        tout += usage.output_tokens
    json.dump(scores, open(out, "w"), indent=1, ensure_ascii=False)
    missing = sum(1 for i in items if str(i["id"]) not in scores)
    print(f"scored {len(items) - missing}/{len(items)} new items ({missing} missing), {len(scores)} total; "
          f"{tin} input + {tout} output tokens")


if __name__ == "__main__":
    main()
