# /// script
# requires-python = ">=3.10"
# dependencies = ["anthropic"]
# ///
"""Find items that report the same underlying story -> groups.json.

Run from the repo root:  uv run prototype/group.py
Looks only at items scored high enough to be shown, in one request.
"""
import json, sys
from pathlib import Path

import anthropic

from score import HERE, MODEL, load_env

FLOOR = 50  # consider anything that could plausibly be shown

SYSTEM = """You are helping lay out a one-reader newspaper. Several sources often cover the same piece of \
news, and the reader wants those shown together as one entry rather than scattered down the page.

You will get a list of items (id, source, format, date, headline, summary). Return groups of items that \
are about the same underlying news: the same event, announcement, discovery, study, release or decision. \
For example, three outlets covering one telescope's first images are one group, and a video about those \
same images belongs with them.

Sharing a topic is not enough. Two different pieces about housing policy, or two unrelated AI results, \
are not a group. Two instalments of one author's ongoing series are not a group. When unsure, leave the \
items ungrouped: a missed group costs little, but a wrong one hides something the reader wanted.

Only return groups with two or more items. Each item may appear in at most one group. Give each group a \
short plain label for the story."""

SCHEMA = {
    "type": "object",
    "properties": {
        "groups": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "story": {"type": "string"},
                    "ids": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["story", "ids"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["groups"],
    "additionalProperties": False,
}


def main():
    load_env()
    scores = json.load(open(HERE / "auto_scores.json"))
    items = [i for i in json.load(open(HERE / "items.json"))
             if scores.get(str(i["id"]), {}).get("score", 0) >= FLOOR]
    listing = "\n\n".join(
        f"id: {i['id']}\nsource: {i['source']}\nformat: {i.get('kind', 'read')}\ndate: {i['date']}\n"
        f"headline: {i['title']}\nsummary: {i['summary'][:200]}" for i in items)
    try:
        with anthropic.Anthropic().beta.messages.stream(
            model=MODEL,
            max_tokens=32000,
            system=SYSTEM,
            messages=[{"role": "user", "content": f"Here are {len(items)} items.\n\n{listing}"}],
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        ) as stream:
            response = stream.get_final_message()
    except anthropic.APIStatusError as e:
        sys.exit(f"API error {e.status_code}: {e.message}")
    except anthropic.APIConnectionError:
        sys.exit("Could not reach the API; check the network.")
    if response.stop_reason != "end_turn":
        sys.exit(f"grouping stopped with {response.stop_reason}; groups.json left unchanged")

    known = {str(i["id"]) for i in items}
    seen, groups = set(), []
    for g in json.loads(next(b.text for b in response.content if b.type == "text"))["groups"]:
        ids = [i for i in dict.fromkeys(g["ids"]) if i in known and i not in seen]
        if len(ids) >= 2:
            seen.update(ids)
            groups.append({"story": g["story"], "ids": ids})
    json.dump(groups, open(HERE / "groups.json", "w"), indent=1, ensure_ascii=False)
    title = {str(i["id"]): f"{i['source']}: {i['title'][:60]}" for i in items}
    for g in groups:
        print(g["story"])
        for i in g["ids"]:
            print("   ", title[i])
    print(f"{len(groups)} groups among {len(items)} items; "
          f"{response.usage.input_tokens} input + {response.usage.output_tokens} output tokens")


if __name__ == "__main__":
    main()
