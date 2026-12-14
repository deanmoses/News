"""Throwaway: items.json + scores.py -> ranked.html. Fills missing images from og:image."""
import html, json, re, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
import sys

here = Path(__file__).parent
HAND = "--hand" in sys.argv  # build from the hand-scored answer key instead of the model's scores
PRIVATE = here.parent / "private"  # the answer key and its items are personal and stay out of git
if HAND:
    sys.path.insert(0, str(PRIVATE))
    from scores import S
    items = json.load(open(PRIVATE / "eval_items.json"))
    S = {str(k): v for k, v in S.items()}
    _auto = {}
else:
    _auto = json.load(open(here / "auto_scores.json"))
    S = {k: (v["score"], v["reason"]) for k, v in _auto.items()}
    items = json.load(open(here / "items.json"))
KEEP = 50  # lowest score that can ever reach the page; the page shows only the top of the list at a time
ITEMS_FILE = PRIVATE / "eval_items.json" if HAND else here / "items.json"
for it in items:
    it["id"] = str(it["id"])
unscored = [i for i in items if i["id"] not in S]  # kept in items.json, not shown
items = [i for i in items if i["id"] in S]
for it in items:
    it["score"], it["why"] = S[it["id"]]
    it["summary"] = re.sub(r"\s*The post .{0,200}$", "", it["summary"])


def og_image(it):
    if it["image"] or it["score"] < KEEP or it.get("og_tried"):
        return
    it["og_tried"] = True
    try:
        req = urllib.request.Request(it["link"], headers={"User-Agent": "Mozilla/5.0 (Macintosh) AppleWebKit/605 Safari/605"})
        page = urllib.request.urlopen(req, timeout=12).read(1_500_000).decode("utf-8", "ignore")
        for tag in re.findall(r"<meta[^>]+>", page):
            if re.search(r'(property|name)=["\'](og:image|twitter:image)["\']', tag):
                m = re.search(r'content=["\']([^"\']+)', tag)
                if m:
                    it["image"] = html.unescape(m.group(1))
                    return
    except Exception:
        pass


with ThreadPoolExecutor(12) as ex:
    list(ex.map(og_image, items))
json.dump([{k: v for k, v in i.items() if k not in ("score", "why")} for i in items + unscored] if not HAND else items,
          open(ITEMS_FILE, "w"), indent=1, ensure_ascii=False)

e = html.escape

# Site icons: resolved once per site, stored as data URIs so the page never waits on them.
import base64
from urllib.parse import urljoin, urlparse
ICON_FILE = here / "icons.json"
ICONS = json.load(open(ICON_FILE)) if ICON_FILE.exists() else {}
UA = {"User-Agent": "Mozilla/5.0 (Macintosh) AppleWebKit/605 Safari/605"}


def host(it):
    return urlparse(it["link"]).netloc


def fetch_icon(h):
    base = f"https://{h}/"
    cands = []
    try:
        page = urllib.request.urlopen(urllib.request.Request(base, headers=UA), timeout=10).read(400_000).decode("utf-8", "ignore")
        for tag in re.findall(r"<link[^>]+>", page):
            if re.search(r'rel=["\'][^"\']*icon', tag, re.I):
                m = re.search(r'href=["\']([^"\']+)', tag)
                if m:
                    cands.append(urljoin(base, html.unescape(m.group(1))))
    except Exception:
        pass
    for url in cands + [base + "favicon.ico"]:
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=10)
            data, ctype = r.read(200_000), r.headers.get_content_type()
            if data and (ctype.startswith("image") or url.endswith(".ico")):
                if not ctype.startswith("image"):
                    ctype = "image/x-icon"
                return h, f"data:{ctype};base64,{base64.b64encode(data).decode()}"
        except Exception:
            continue
    return h, ""


todo = {host(i) for i in items if i["score"] >= KEEP} - set(ICONS)
with ThreadPoolExecutor(8) as ex:
    ICONS.update(dict(ex.map(fetch_icon, todo)))
json.dump(ICONS, open(ICON_FILE, "w"))
def source(it):
    return it["source"].replace(" (podcast)", "")


def tab_of(i):
    if i.get("kind") in ("watch", "listen"):
        return i["kind"]
    return "listen" if "(podcast)" in i["source"] else "read"


kept = sorted([i for i in items if i["score"] >= KEEP], key=lambda i: -i["score"])

# Same-story groups: within each tab only the best-scored version stays as an item; it carries
# links to the other versions, and dismissing it dismisses them all.
GROUPS = here / "groups.json"
if not HAND and GROUPS.exists():
    by_id = {i["id"]: i for i in kept}
    absorbed = set()
    for g in json.load(open(GROUPS)):
        members = sorted((by_id[i] for i in g["ids"] if i in by_id), key=lambda m: -m["score"])
        if len(members) < 2:
            continue
        leaders = {}
        for m in members:  # best-scored first, so the first seen per tab leads
            leaders.setdefault(tab_of(m), m)
        for m in members:
            if m is leaders[tab_of(m)]:
                m["links"] = [x["link"] for x in members]
                m["also"] = [dict(src=source(x), link=x["link"], tab=tab_of(x)) for x in members if x is not m]
            else:
                absorbed.add(m["id"])
    kept = [i for i in kept if i["id"] not in absorbed]
if not HAND:
    # Keep a mix: a piece loses 5 points for each of the previous six pieces on the same topic,
    # so one subject can't fill a stretch of the page. Ordering only; the stored scores are untouched.
    for it in kept:
        it["topic"] = _auto[it["id"]].get("topic", "Other")
    pool, kept = kept, []
    pod = tab_of
    while pool:
        def cost(i):
            near = [x["topic"] for x in kept if pod(x) == pod(i)][-6:]
            src = [x["source"] for x in kept if pod(x) == pod(i)][-4:]
            return 5 * near.count(i["topic"]) + 4 * src.count(i["source"])
        best = max(pool, key=lambda i: i["score"] - cost(i))
        pool.remove(best); kept.append(best)
listen = [i for i in kept if tab_of(i) != "read"]
ranked = [i for i in kept if i not in listen]
top, rest, further = ranked[:3], [i for i in ranked[3:] if i["score"] >= 70], [i for i in ranked[3:] if i["score"] < 70]
out = sorted([i for i in items if i["score"] < KEEP], key=lambda i: (i["why"], -i["score"]))


def when(it):
    d = date.fromisoformat(it["date"])
    return f"{d:%b} {d.day}" + ("" if d.year == date.today().year else f", {d.year}")


data = [dict(link=i["link"], title=i["title"], summary=i["summary"], why=i["why"], src=source(i),
             date=when(i), image=i["image"] or "", host=host(i), score=i["score"],
             tab=tab_of(i), also=i.get("also", []), links=i.get("links", [i["link"]])) for i in kept]

groups = {}
for it in out:
    groups.setdefault(it["why"], []).append(it)
left_out = "".join(
    f'<details><summary>{e(k)} <span class="meta">({len(v)})</span></summary><ul>'
    + "".join(f'<li><a href="{e(i["link"])}" target="_blank" rel="noopener">{e(i["title"])}</a> '
              f'<span class="meta">{e(source(i))} · {when(i)}</span></li>' for i in v)
    + "</ul></details>"
    for k, v in sorted(groups.items(), key=lambda kv: -len(kv[1])))

CSS = """
:root{color-scheme:light dark;--bg:#faf9f6;--fg:#1c1c1e;--mut:#6e6e73;--line:#e3e1dc;--card:#fff;--acc:#a0522d;--tile:#ece9e2;--rule:#1c1c1e;--ok:#4d7c4a;--no:#c0392b}
@media(prefers-color-scheme:dark){:root{--bg:#1c1c1e;--fg:#f2f2f7;--mut:#98989d;--line:#38383a;--card:#2c2c2e;--acc:#e0a070;--tile:#343436;--rule:#6e6e73;--ok:#6b9460;--no:#e05a4a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:32px 24px 80px}
header{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:28px;padding:7px 2px;
  
  font:12px/1 ui-serif,Georgia,serif;letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
header nav{justify-self:end;text-transform:none;letter-spacing:0}
nav{display:flex;gap:4px;background:var(--tile);padding:3px;border-radius:9px}
nav button{font:13px -apple-system,system-ui,sans-serif;border:0;background:none;color:var(--mut);padding:4px 16px;border-radius:7px;cursor:pointer}
nav button{padding:5px 14px;display:flex}nav svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;display:block}nav svg .fill{fill:currentColor;stroke-width:1}
nav button[aria-selected=true]{background:var(--card);color:var(--fg);box-shadow:0 1px 2px rgba(0,0,0,.15)}
section[hidden]{display:none}
hr{border:0;border-top:1px solid var(--line);margin:36px 0 20px}
a{color:inherit;text-decoration:none}
.top{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.hero{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:var(--tile)}
.pad{padding:14px 16px 12px;flex:1;display:flex;flex-direction:column}
h2{font:600 20px/1.25 ui-serif,Georgia,serif;margin:6px 0 8px}
h3{font:600 17px/1.3 ui-serif,Georgia,serif;margin:2px 0 4px}p{margin:0 0 8px;font-size:14px}
h2 a:hover,h3 a:hover,li a:hover{text-decoration:underline;text-decoration-color:var(--acc)}
.meta{font-size:12px;color:var(--mut)}
.ico{width:14px;height:14px;border-radius:3px;vertical-align:-2px;margin-right:6px}
.why{color:var(--acc);font-size:13px;margin:0}
.acts{pointer-events:none}.acts button{pointer-events:auto}
.also{font-size:12px;color:var(--mut);margin:2px 0 6px}.cols .also{margin:2px 0}.cols .why{display:block}.also a{text-decoration:underline;text-underline-offset:2px}.also a:hover{color:var(--fg)}
.row{border-radius:8px;display:grid;grid-template-columns:120px 1fr;gap:14px;padding:12px;border-bottom:1px solid var(--line);align-items:center}
.thumb{width:120px;height:80px;object-fit:cover;border-radius:6px;background:var(--tile);display:block}
.listen .thumb{width:80px;height:80px}.listen .row{grid-template-columns:80px 1fr}
.item{position:relative;cursor:pointer;touch-action:pan-y;-webkit-user-select:none;user-select:none}
.swipe{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:inherit;
  font:600 22px/1 -apple-system,system-ui,sans-serif;color:#fff;opacity:0;pointer-events:none}
.swipe[data-dir=read]{background:var(--ok);}.swipe[data-dir=skip]{background:var(--no)}
html{overscroll-behavior-x:none}
.acts{position:absolute;right:0;top:0;bottom:0;display:none;align-items:center;gap:10px;padding:0 14px 0 56px;
  background:linear-gradient(to right,transparent,var(--bg) 44px);border-radius:inherit}
.card .acts{top:auto;padding:12px 14px 12px 56px;background:linear-gradient(to right,transparent,var(--card) 44px)}
.acts button{width:52px;height:52px;border-radius:50%;border:1.5px solid var(--line);background:var(--card);color:var(--mut);font-size:24px;cursor:pointer;line-height:1}
.acts button[data-act=read]{color:var(--ok);border-color:var(--ok)}.acts button[data-act=skip]{color:var(--no);border-color:var(--no)}
.acts button[data-act=read]:hover{background:var(--ok);color:#fff}.acts button[data-act=skip]:hover{background:var(--no);color:#fff}
.cols .acts button{width:40px;height:40px;font-size:18px}
@media(hover:hover){.item:hover .acts{display:flex}}
ul{margin:8px 0 12px;padding-left:20px}li{margin:6px 0;font-size:14px}
.cols{columns:2 380px;column-gap:32px;list-style:none;padding:0}
.cols li{break-inside:avoid;margin:0 0 4px;padding:6px 8px;border-radius:8px}
details{border-bottom:1px solid var(--line);padding:8px 0}summary{cursor:pointer;font-weight:600}
details details{border:0;padding:4px 0 4px 16px}details details summary{font-weight:400}
.empty{color:var(--mut);text-align:center;padding:60px 0;font:italic 18px ui-serif,Georgia,serif}
#toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:9px 16px;border-radius:999px;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.3)}
#toast[hidden]{display:none}#toast button{font:inherit;font-weight:600;background:none;border:0;color:inherit;cursor:pointer;text-decoration:underline;margin-left:8px}
"""

JS = r"""
const KEY = "slownews.gone";
let gone = {};
try { gone = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) {}
const esc = s => s.replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const link = (it, inner) => `<a href="${esc(it.link)}" target="_blank" rel="noopener">${inner}</a>`;
const pic = (it, cls) => link(it, it.image
  ? `<img class="${cls}" src="${esc(it.image)}" loading="lazy" referrerpolicy="no-referrer" alt="" onerror="this.outerHTML='<div class=&quot;${cls}&quot;></div>'">`
  : `<div class="${cls}"></div>`);
const meta = it => `<div class="meta">${ICONS[it.host] ? `<img class="ico" src="${ICONS[it.host]}" alt="">` : ""}${esc(it.src)} · ${it.date}</div>`;
const acts = it => `<div class="acts"><button data-act="read" title="I've read it" aria-label="I've read it">✓</button><button data-act="skip" title="I won't read it" aria-label="I won't read it">✕</button></div><div class="swipe"></div>`;
const MARK = {watch: "▶ ", listen: "🎧 ", read: ""};
const also = it => it.also.length ? `<p class="also">Also: ${it.also.map(a => `<a href="${esc(a.link)}" target="_blank" rel="noopener">${MARK[a.tab]}${esc(a.src)}</a>`).join(" · ")}</p>` : "";
const card = it => `<div class="item card" data-link="${esc(it.link)}">${pic(it, "hero")}<div class="pad">${meta(it)}<h2>${link(it, esc(it.title))}</h2>${also(it)}<p>${esc(it.summary)}</p><p class="why">${esc(it.why)}</p>${acts(it)}</div></div>`;
const row = it => `<div class="item row" data-link="${esc(it.link)}">${pic(it, "thumb")}<div>${meta(it)}<h3>${link(it, esc(it.title))}</h3>${also(it)}<p class="why">${esc(it.why)}</p></div>${acts(it)}</div>`;
const line = it => `<li class="item" data-link="${esc(it.link)}"><div>${link(it, esc(it.title))} <span class="meta">${esc(it.src)} · ${it.date}</span>${also(it)}<span class="why">${esc(it.why)}</span></div>${acts(it)}</li>`;

function render() {
  const live = DATA.filter(it => !gone[it.link]);
  const read = live.filter(it => it.tab === "read"), listen = live.filter(it => it.tab === "listen");
  const watch = live.filter(it => it.tab === "watch");
  document.getElementById("watch").innerHTML = watch.length
    ? `<div class="top">${watch.slice(0, 3).map(card).join("")}</div>` + (watch.length > 3 ? "<hr>" + watch.slice(3, 33).map(row).join("") : "")
    : `<div class="empty">Nothing to watch.</div>`;
  const top = read.slice(0, 3), below = read.slice(3);
  // Show the top of the ranked list only; lower-ranked pieces surface as these are read or skipped.
  const rest = below.slice(0, 30), further = below.slice(30, 70);
  const parts = [];
  if (top.length) parts.push(`<div class="top">${top.map(card).join("")}</div>`);
  if (rest.length) parts.push(rest.map(row).join(""));
  if (further.length) parts.push(`<ul class="cols">${further.map(line).join("")}</ul>`);
  document.getElementById("read-list").innerHTML = parts.join("<hr>") || `<div class="empty">That's everything.</div>`;
  document.getElementById("listen").innerHTML = listen.slice(0, 30).map(row).join("") || `<div class="empty">Nothing to listen to.</div>`;
}

let timer;
function toast(links) {
  const t = document.getElementById("toast");
  t.hidden = false;
  t.querySelector("button").onclick = () => { for (const l of links) delete gone[l]; save(); render(); t.hidden = true; };
  clearTimeout(timer); timer = setTimeout(() => t.hidden = true, 6000);
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(gone)); } catch (e) {} };

const T = 110;  // px past which a swipe counts
function slide(el, dx) {
  el.style.transform = `translateX(${dx}px)`;
  const o = el.querySelector(".swipe");
  o.dataset.dir = dx > 0 ? "read" : "skip";
  o.textContent = dx > 0 ? "✓  I've read it" : "✕  I won't read it";
  o.style.opacity = Math.min(1, Math.abs(dx) / T);
}
function settle(el) {
  el.style.transition = "transform .18s";
  el.style.transform = "";
  el.querySelector(".swipe").style.opacity = 0;
  setTimeout(() => el.style.transition = "", 200);
}
function commit(el, dx) {
  const key = el.dataset.link;
  el.style.transition = "transform .18s, opacity .18s";
  el.style.transform = `translateX(${Math.sign(dx) * 110}%)`;
  el.style.opacity = 0;
  const links = (DATA.find(d => d.link === key) || {links: [key]}).links;
  setTimeout(() => {
    for (const l of links) gone[l] = {how: dx > 0 ? "read" : "skip", at: Date.now()};
    save(); render(); toast(links);
  }, 180);
}

// Mouse drag and touch swipe.
let drag = null, justDragged = false;
document.addEventListener("pointerdown", ev => {
  const el = ev.target.closest(".item");
  if (el && ev.button === 0 && !ev.target.closest("[data-act]")) drag = {el, x: ev.clientX, y: ev.clientY, on: false, dx: 0};
});
document.addEventListener("pointermove", ev => {
  if (!drag) return;
  const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) drag.on = true;
    else { if (Math.abs(dy) > 12) drag = null; return; }
  }
  drag.dx = dx; slide(drag.el, dx);
});
function endDrag() {
  if (drag && drag.on) {
    justDragged = true; setTimeout(() => justDragged = false, 60);
    Math.abs(drag.dx) > T ? commit(drag.el, drag.dx) : settle(drag.el);
  }
  drag = null;
}
document.addEventListener("pointerup", endDrag);
document.addEventListener("pointercancel", endDrag);
document.addEventListener("dragstart", ev => { if (ev.target.closest && ev.target.closest(".item")) ev.preventDefault(); });

// Two-finger trackpad swipe.
let wheel = {el: null, acc: 0, t: 0}, lockUntil = 0;
document.addEventListener("wheel", ev => {
  const el = ev.target.closest(".item");
  if (!el || Math.abs(ev.deltaX) <= Math.abs(ev.deltaY)) return;
  ev.preventDefault();
  const now = Date.now();
  if (now < lockUntil) { lockUntil = Math.max(lockUntil, now + 250); return; }  // swallow leftover momentum
  if (wheel.el !== el) { if (wheel.el) settle(wheel.el); wheel = {el, acc: 0, t: 0}; }
  wheel.acc -= ev.deltaX;
  clearTimeout(wheel.t);
  if (Math.abs(wheel.acc) > T) {
    lockUntil = now + 500;
    const acc = wheel.acc; wheel = {el: null, acc: 0, t: 0};
    commit(el, acc);
  } else {
    slide(el, wheel.acc);
    wheel.t = setTimeout(() => { settle(el); wheel = {el: null, acc: 0, t: 0}; }, 160);
  }
}, {passive: false});

// Click anywhere on an item opens the article.
document.addEventListener("click", ev => {
  const el = ev.target.closest(".item");
  if (!el) return;
  if (justDragged) { ev.preventDefault(); ev.stopPropagation(); return; }
  const b = ev.target.closest("[data-act]");
  if (b) { commit(el, b.dataset.act === "read" ? 1 : -1); return; }
  if (!ev.target.closest("a")) window.open(el.dataset.link, "_blank", "noopener");
}, true);
document.querySelectorAll("nav button").forEach(b => b.onclick = () => {
  document.querySelectorAll("nav button").forEach(x => x.setAttribute("aria-selected", x === b));
  document.querySelectorAll("main > section").forEach(s => s.hidden = s.id !== b.dataset.tab);
});
const now = new Date();
document.getElementById("dateline").textContent = now.toLocaleDateString("en-US", {weekday: "long", month: "long", day: "numeric"});
render();
"""

page = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mo News</title>
<style>{CSS}</style><main>
<header><div id="dateline"></div><nav role="tablist"><button role="tab" aria-selected="true" data-tab="read" title="Articles" aria-label="Articles"><svg viewBox="0 0 24 24"><path d="M5 6h14M5 10h14M5 14h14M5 18h9"/></svg></button><button role="tab" aria-selected="false" data-tab="watch" title="Videos" aria-label="Videos"><svg viewBox="0 0 24 24"><rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path class="fill" d="M10 9.2v5.6l5-2.8z"/></svg></button><button role="tab" aria-selected="false" data-tab="listen" title="Podcasts" aria-label="Podcasts"><svg viewBox="0 0 24 24"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.8"/></svg></button></nav></header>
<section id="read"><div id="read-list"></div>
<hr><details><summary>Left out <span class="meta">({len(out)})</span></summary>{left_out}</details>
</section>
<section id="watch" hidden></section>
<section id="listen" class="listen" hidden></section>
</main>
<div id="toast" hidden>Removed <button>Undo</button></div>
<script>const DATA = {json.dumps(data, ensure_ascii=False).replace("</", "<\\/")};
const ICONS = {json.dumps({k: v for k, v in ICONS.items() if v})};
{JS}</script></html>"""
(here / ("ranked-hand.html" if HAND else "ranked.html")).write_text(page)
print(f"read {len(ranked)}, watch {sum(tab_of(i) == 'watch' for i in kept)}, "
      f"listen {sum(tab_of(i) == 'listen' for i in kept)}, left out {len(out)}")
