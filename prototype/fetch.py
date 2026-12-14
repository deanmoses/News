"""Throwaway: pull recent items from a set of feeds into items.json."""
import hashlib, html, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

HERE = Path(__file__).parent
# The real source list reveals interests and stays out of git; the example shows the format.
_feeds = HERE.parent / "private" / "feeds.json"
FEEDS = json.load(open(_feeds if _feeds.exists() else HERE / "feeds.example.json"))

MAX_PER_FEED = 12
CUTOFF = datetime.now(timezone.utc) - timedelta(days=60)
NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "media": "http://search.yahoo.com/mrss/",
    "content": "http://purl.org/rss/1.0/modules/content/",
    "itunes": "http://www.itunes.com/dtds/podcast-1.0.dtd",
}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (feed check)"})
    return urllib.request.urlopen(req, timeout=25).read()


def clean(s, n=320):
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = re.sub(r"\s+", " ", html.unescape(s)).strip()
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0] + "…"


def when(s):
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except Exception:
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except Exception:
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


BOILER = re.compile(r"https?://|www\.|^\W*(links?|subscribe|patreon|follow|sponsor|support|join|sign up|"
                    r"get |check out|sources?|chapters?|timestamps?|music|credits|merch|00:00|0:00)\b", re.I)


def video_summary(text):
    """A YouTube description minus the channel's standing links and promos."""
    keep = []
    for ln in (text or "").splitlines():
        if BOILER.search(ln):
            break
        if ln.strip():
            keep.append(ln.strip())
    s = " ".join(keep)
    return s if len(s) >= 40 else ""


def image(el, body):
    for path in ("media:content", "media:thumbnail"):
        for m in el.findall(".//" + path, NS):
            u = m.get("url")
            if u and (m.get("medium") in (None, "image") or path.endswith("thumbnail")):
                if (m.get("type") or "image").startswith("image"):  # not the audio, video or player
                    return u
    for enc in el.findall("enclosure"):
        if (enc.get("type") or "").startswith("image"):
            return enc.get("url")
    it = el.find("itunes:image", NS)
    if it is not None and it.get("href"):
        return it.get("href")
    m = re.search(r'<img[^>]+src=["\']([^"\']+)', body or "")
    return html.unescape(m.group(1)) if m else None


def parse(source, raw):
    root = ET.fromstring(raw.strip())
    out = []
    if root.tag.endswith("feed"):  # Atom
        for e in root.findall("atom:entry", NS):
            link = next((l.get("href") for l in e.findall("atom:link", NS)
                         if l.get("rel") in (None, "alternate")), None)
            body = e.findtext("atom:content", "", NS) or e.findtext("atom:summary", "", NS)
            video = e.findtext(".//media:description", None, NS)
            if not body and video is not None:
                body = video_summary(video)
            out.append(dict(source=source, title=clean(e.findtext("atom:title", "", NS), 200),
                            link=link, summary=clean(e.findtext("atom:summary", "", NS) or body),
                            date=when(e.findtext("atom:published", None, NS) or e.findtext("atom:updated", None, NS)),
                            image=image(e, body)))
    else:
        chan_img = root.find("channel/itunes:image", NS)
        chan_img = chan_img.get("href") if chan_img is not None else None
        for e in root.iter("item"):
            body = e.findtext("content:encoded", "", NS) or e.findtext("description", "")
            enc = e.find("enclosure")
            out.append(dict(source=source, title=clean(e.findtext("title", ""), 200),
                            link=(e.findtext("link") or "").strip(), summary=clean(e.findtext("description", "") or body),
                            date=when(e.findtext("pubDate")),
                            image=image(e, body) or chan_img,
                            _audio=enc.get("url") if enc is not None else None))
        # Many podcast feeds give no per-episode page (no link, or the show's home page on every
        # episode). Fall back to the audio file so each episode has its own address.
        seen = {}
        for o in out:
            seen[o["link"]] = seen.get(o["link"], 0) + 1
        for o in out:
            audio = o.pop("_audio")
            if audio and (not o["link"] or seen[o["link"]] > 1):
                o["link"] = audio
    return out


def pull(feed):
    try:
        got = parse(feed["name"], get(feed["url"]))
    except Exception as ex:
        print(f"FAIL {feed['name']}: {ex}", file=sys.stderr)
        return []
    got = [g for g in got if g["date"] and g["date"] >= CUTOFF and g["link"] and g["title"]]
    got.sort(key=lambda g: g["date"], reverse=True)
    for g in got:
        g["kind"], g["group"] = feed["kind"], feed["group"]
    return got[:MAX_PER_FEED]


out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "items.json"
previous = {i["id"]: i for i in json.load(open(out))} if out.exists() else {}
with ThreadPoolExecutor(12) as ex:
    batches = list(ex.map(pull, FEEDS))

items, seen = [], set()
for got in batches:
    for it in got:
        it["id"] = hashlib.sha1(it["link"].encode()).hexdigest()[:10]
        if it["id"] in seen:
            continue
        seen.add(it["id"])
        it["date"] = it["date"].strftime("%Y-%m-%d")
        old = previous.get(it["id"])
        if old:  # keep images already resolved for this item
            it["image"] = it["image"] or old.get("image")
            if old.get("og_tried"):
                it["og_tried"] = True
        items.append(it)

json.dump(items, open(out, "w"), indent=1, ensure_ascii=False)
print(f"{len(items)} items from {sum(1 for b in batches if b)}/{len(FEEDS)} feeds, "
      f"{sum(1 for i in items if i['image'])} with images, {sum(1 for i in items if i['id'] not in previous)} new", file=sys.stderr)
