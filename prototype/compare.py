"""Compare private/eval_auto_scores.json (model) with private/scores.py (answer key, scored by Claude).

Run from the repo root:  python3 prototype/compare.py
"""
import json, sys
from pathlib import Path

# The answer key, its items and the model's scores for them are personal and live in private/.
HERE = Path(__file__).parent.parent / "private"
sys.path.insert(0, str(HERE))
from scores import S
items = {i["id"]: i for i in json.load(open(HERE / "eval_items.json"))}
auto = {int(k): v for k, v in json.load(open(HERE / "eval_auto_scores.json")).items()}
ids = sorted(set(S) & set(auto))
KEEP = 50


def label(i):
    return f"{items[i]['source']}: {items[i]['title'][:70]}"


both = [i for i in ids if S[i][0] >= KEEP and auto[i]["score"] >= KEEP]
neither = [i for i in ids if S[i][0] < KEEP and auto[i]["score"] < KEEP]
wrongly_kept = [i for i in ids if S[i][0] < KEEP <= auto[i]["score"]]
wrongly_dropped = [i for i in ids if auto[i]["score"] < KEEP <= S[i][0]]

print(f"{len(ids)} items compared ({len(S) - len(ids)} not scored by the model)")
print(f"agree keep: {len(both)}   agree leave out: {len(neither)}   "
      f"agreement: {100 * (len(both) + len(neither)) / len(ids):.0f}%")

SENSITIVE = ("US politics or government", "Upcoming election")
leaks = [i for i in wrongly_kept if S[i][1] in SENSITIVE]
print(f"\nPOLITICS LEAKS (hand: US politics/election, model: kept): {len(leaks)}")
for i in leaks:
    print(f"  model {auto[i]['score']:3d}  {label(i)}")

print(f"\nModel kept, hand left out: {len(wrongly_kept)}")
for i in sorted(wrongly_kept, key=lambda i: -auto[i]["score"]):
    print(f"  model {auto[i]['score']:3d} / hand {S[i][0]:3d} ({S[i][1]})  {label(i)}")

print(f"\nModel left out, hand kept: {len(wrongly_dropped)}")
for i in sorted(wrongly_dropped, key=lambda i: -S[i][0]):
    print(f"  hand {S[i][0]:3d} / model {auto[i]['score']:3d} ({auto[i]['category']})  {label(i)}")


def ranks(vals):
    order = sorted(range(len(vals)), key=lambda k: vals[k])
    r = [0.0] * len(vals)
    k = 0
    while k < len(order):
        j = k
        while j + 1 < len(order) and vals[order[j + 1]] == vals[order[k]]:
            j += 1
        for m in range(k, j + 1):
            r[order[m]] = (k + j) / 2
        k = j + 1
    return r


a, b = ranks([S[i][0] for i in ids]), ranks([auto[i]["score"] for i in ids])
ma, mb = sum(a) / len(a), sum(b) / len(b)
rho = sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (
    sum((x - ma) ** 2 for x in a) ** 0.5 * sum((y - mb) ** 2 for y in b) ** 0.5)
print(f"\nRank correlation (1.0 = identical ordering): {rho:.2f}")

top_hand = sorted(ids, key=lambda i: -S[i][0])[:20]
top_auto = sorted(ids, key=lambda i: -auto[i]["score"])[:20]
print(f"Top-20 overlap: {len(set(top_hand) & set(top_auto))}/20")
print("\nModel's top 10:")
for i in top_auto[:10]:
    print(f"  {auto[i]['score']:3d} (hand {S[i][0]:3d})  {label(i)}")
