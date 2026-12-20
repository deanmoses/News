---
paths:
    - 'api/src/reading-view/**'
    - 'api/src/routes/{people,reading-view}.ts'
    - 'api/test/integration/{people,reading-view,search,shared-reading,two-users,what-we-read}.test.ts'
    - 'api/test/unit/layout.test.ts'
    - 'shared/src/{people,reading-view,vocabulary,what-we-read}.ts'
    - 'web/src/**'
---

# The reading view

Moses likes how it behaves; change it only when asked to.

## What the user sees

- **No scores, no section labels, no counts** but the one beside each reason in "Left out", no site name in an image's place, no
  mark of how it was closed on a closed row. Dates read "Dec 7", with the year when it is not this one.
- **Swipe right, or the thumbs up, closes a story as `read`; swipe left, or the ✕, as `skipped`.** The user sees "Like" and "Nope", and
  "Restore" for undoing either. `read` says that they would vouch for it, since others are shown it; `skipped` is for all the rest, read
  or not.
- **Those names and icons are in `web/src/lib/wording.ts` alone,** since Moses expects to change them again. Never write one out
  anywhere else, a test included, and never rename `read` and `skipped` in the API or the database to match.
- **Each way of closing, and Restore in the closed lists, says what it means until the user has done it five times (`TAUGHT_AFTER`)**
  (`means` in `wording.ts`, Moses's words): beside the button a mouse rests on, and with the label of a swipe, on every item whatever its
  height, a sentence to a line. It is for the start of a swipe, so it keeps to the end of the item that stays, beside the label, and the end
  of the swipe may cut it off; a card alone has it under the label, in the middle. After that a button has only the browser's tooltip. It is said at the control and before the act: Moses turned down a toast after it, a line over the stories,
  a practice row, and a box that the first swipe opened in place of closing the story, which felt like a refusal. Five was his choice,
  since fewer may go unnoticed.
- **`/what-we-read` says it too, of its own two:** marking `read`, which is the same act and count as in the reading view, and its
  Restore, which takes back that the user read the story and so is said in other words and counted apart (`retract`). No other page
  outside the reading view says anything.
- **Putting a story back has no colour,** in both places, only the tone of `--tile`: green is `read` everywhere else, and a restore can
  take that back. Moses turned down the grey of `--mut`, too light in dark mode, and a new grey for it.
- **Each is counted apart, in `times_done`,** and no further than five. The marks themselves cannot say: a restore deletes one. The
  toast's Undo is counted as nothing (`as: 'undo'`), or a user who undid five slips would never be told what Restore does.
- **No ✓, which looks like a task ticked off, and no thumbs down,** which would judge the story and promise to change the ranking.
- **A tab shows only while it has something in it,** be it only in its folded sections, and no tabs show when fewer than two would. So
  clearing the last story of a tab leaves it there, saying "That's everything.", with what was closed still in reach.
- **A tab's cards are always one line:** three, or two in a window too narrow for three, where the third is the first row.
- **On a phone a tab has no cards:** its first items are rows like the rest, as users found the large images took too much space.
- **Under each tab are up to three folded sections, of its own kind alone,** each there only while it has something in it, since a user looks
  for a story where they last saw it. A cluster is listed in each tab it has a version in, as when it was open. They are "Left out", by reason
  ("Lower ranked", then "Aged out", then the user's dislikes in their order), then what was closed as `read` and as `skipped`.
- **A user whom no news has ever reached is told why** (`blank.ts`): no check since they last followed something, one going on, one that
  failed, nothing recent, or that the people they follow have marked nothing `read`. Whether a run has been is judged by when they last followed
  a source or a person.
- **The first news a user has is held back until all of it is scored** (`isFirstComing`), under "Your news is on its way", and then shows by
  itself. Items are stored one at a time, so they would otherwise see one or two.
- **News never changes what a user is reading, but for that of what they have just followed,** which comes in by itself, all at once, when
  its run ends (`isComing`). There is no push: a tab asks again every few seconds while such a run is going, for ten minutes at most.
- **The pipeline's errors show on `/status`,** never in the reading view, but for that one line to a user with no news yet. A warning beside the M links there when
  something stops the news; a source in trouble does not light it.
- **The M at the top left always goes home,** to the first tab. The ☰ at the right of every page opens a menu of the pages
  behind the reading view, each by name, and of "Log out" (`SiteMenu.svelte`). It is ☰ and not a gear, since most of them are not settings.
- **An icon stands alone only where everyone knows it,** as the search's does, since a phone shows no tooltip. Whatever else is
  added to the header goes in the menu, with its name.
- **A video and a podcast carry their tab's icon, alone, where stories of every kind are together** (`Kind.svelte`): before the
  source's name on each row of the search, and on a version of another kind after "Also:". An article has none, since most
  stories are one. The icon is the one the tabs teach beside its name. Moses turned it down in What We're Reading, where the
  source's own icon is often YouTube's and says it already, and chose it over a filter under the search's box and over
  grouping what was found by kind.
- **Each tab has its icon and its name.** On a phone, or any window too narrow for the names to fit in the header, the tabs are a bar
  along the foot of the window (`Tabs.svelte`), in reach of a thumb at the end of a list. The bar holds the tabs alone and stays put
  as the user scrolls; whatever else stays at the foot of the reading view goes in the same `.foot` of its
  layout, as the toast does, so that nothing has to know how tall the bar is.
- **The user is told of a run as a "check for new stories"** on `/status`. What a button does is said on the page: an iPad shows no
  tooltip.
- **`/prefs` is where a user says what they want** (`web/src/lib/prefs/`). Every change is saved as it is made and is live for what is
  scored next: no draft, and no trial, which Moses found could not be made obvious there. Trials are for the AI. Leave out a like's
  note and how scoring works: the page is about the information, not the mechanics.
- **A change there rescores nothing by itself.** A bar then offers to update the stories the user has, saying about how long it takes, so
  that they ask once, when they are done. It names no cost: Moses pays, and to anyone else a price reads as a charge.
- **A row there has a pencil, at most dimmed until a hover, and no menu:** an iPad has no hover to reveal it, and removing is in
  the form. The arrow keys on a row's handle move it, for whoever cannot drag.
- **Dislikes are put in order there too,** since Moses wants to order the reasons in "Left out". It bears on nothing else, so it
  never brings up the bar that offers to update the stories.
- **Ready-made likes and dislikes** (`suggestions.ts`) are there because a new user did not know what to write until he was shown someone
  else's. Adding one opens it to be edited first. Their words are Moses's: change none without asking him. Add none that is of one
  person, place or trip, since the repo is public.
- **`/help` answers a few questions, each folded,** so that it opens as a short list. Each has an address, such as `/help#influence`, that
  opens its answer alone: link there from where the question comes up, and keep the addresses.
- **What the site is, is said in full in `AboutText.svelte` alone,** which `/help` and `/about` both draw. `/about` needs no login and is
  linked to from the login page and the welcome. Its words are Moses's, the same as in `CLAUDE.md` and `README.md`: change none without asking him, and then all three.
- **The invite page has one job,** creating the passkey: put nothing about the site on it.
- **A user who follows nothing and has never had anything** is shown the welcome: follow someone, choose sources or connect an AI, the
  easiest first, since nobody needs an AI to start. Its sentence is Moses's. One who has closed everything sees "That's everything.", and
  never the welcome again, even if they follow nothing now.
- **"Start reading"** shows at the foot of `/people` and `/sources` to one who came from the welcome and has followed something
  (`newcomer.svelte.ts`), and to nobody else.
- **One who follows something and has said nothing of themselves** is asked to say what they like (`setup.ts`), once there is news to see.
- **`/people` lists everyone else who reads here,** with a button to follow each and "Follows you" where they do.
- **An item that someone the user follows has read says so in a badge** ("Ada and Grace liked this", `ReadBy.svelte`), in every shape
  and list, however long ago they read it. It is a badge, over the picture on a card, to set what is said of people apart from what is
  said of the item. Moses turned down a coloured line under the headline and words after the date.
- **Marking something `read` that someone the user follows has too shows a heart** over the middle of the screen, with "You and
  Ada both liked this", for two seconds (`Together.svelte`). It is about the person, not a reward, so it never shows a total, and nobody
  else is told. Marking it `skipped`, a restore and the undo of one never set it off, and nothing waits for it. Moses tried it as the toast's words and as the
  item's badge staying behind, and chose this.
- **What someone the user follows has read lately comes into the tabs,** whatever it scores, unless it matches a dislike. Lately is
  their last week of reading, or the last ten times they marked something read if that is longer; after that it stands on its own score and
  age. It has every third place of a tab (`layout.ts`), not points: with points, one person's reading took 14 of the first 20 places of a
  real reading view. People take turns, and following more of them gives them no more places.
- **`/what-we-read`, "What We're Reading", is everything anyone here has marked `read`,** the latest marked first, with who read it,
  followed or not. It is for finding what people have in common, so it is a record and not a suggestion: never filter it by the user's
  dislikes, order it by their interests or score anything for it. The usual swipe and button mark it
  `read` for the user too, and the item slides back with their name on it. There is no button for `skipped`, and a swipe left does nothing.
- **`/sources` is where a user manages their sources.** Each row has one button, "Follow", or what the source is to them ("Following", "Favorite", "Always shown"), which opens a menu to
  change that or unfollow.
- **The top of it says what "Favorite" and "Always shown" do,** with the icon that each has over its group, on its button and in the menu (`PRIORITY_ICONS`). The words are
  Moses's. `/help` leaves that to it.
- **A source's icon there is the one its latest item has in the reading view** (`icons.ts`), so one whose site was never asked has
  none, and a podcast may have that of the host of its audio.
- **It is the sources they follow, with an "Add" button that leads to a page of its own** (`/sources/add`), and not one list with the
  followed first: someone who follows 86 sources would have to scroll past them all to find a new one. Moses turned down tabs, since
  adding is something to do and not another view. "‹ Sources" leads back, as an iPhone's Home Screen app has no Back. One who follows
  nothing goes to "Add" at once, and sees no way back until they follow something.
- **"Add" has two sections, both always open:** "Add by URL", which looks outside, and "Add from sources already in system", whose search looks in that list
  alone. One box for both was confusing. Each page's search is its own.
- **The "…" beside "Add" exports what they follow** as an OPML file (`web/src/lib/opml.ts`), made in the browser. It is a menu, since a
  button crowded a phone for something rarely used. "Export podcasts only" is there because podcast apps take every feed in a file,
  whatever its kind.
- **`/sources/import` brings in an OPML file** (`web/src/lib/importing.ts`), reached from "Add". The browser reads the file, and an address
  known to be private never leaves it. What is in it is shown as rows like any other source's, with no boxes to tick. "Follow All" passes
  over what is listed under 'Excluded from "Follow All"': what the user stopped, has had nothing new for a year, or has an address that may be private.
  Of 150 feeds in published files, a third no longer answered, and a third of the rest had been silent for a year.
  "Follow All" is the one green button there: a green "Follow" on every row made the page noisy.
- What the user follows is by kind, each of which folds, so that the next is in reach, then always shown, favorites and others. "Add from sources already in system" is by kind, the most followed first and then by name, so that what nobody follows yet is last, and never with
  a number but the "+7" of names that do not fit. A source that is changed stays where it is until the list is next opened. What
  it offers is in `.claude/rules/settings.md`.

## Speed

Moses wants a refresh to show the stories well within a second, the images aside. `docs/operations.md` says how to see how long it takes
him. Measure before and after any change meant to make it faster, in Firefox, which asks again for every file on a refresh.

- **A wait for the database is what costs,** about 45 ms each whatever is asked, so the reading view makes one: it is read while the
  login is checked, and dropped unless that holds. `api/test/integration/trips.test.ts` fails on a second. Only six calls can be out at once and the rest
  queue, so it holds how many there are too: a batch is one. What several places ask of the same tables goes in one batch, as `readSaid()` and
  `latestFor()` do.
- **The database is no longer the slow part.** On 2026-12-17, at 8 calls a load, the Worker took about 120 ms by its own account (89 to
  243 over 15 loads), as long as a request that makes two calls one after another, so nothing was seen to queue. The whole request took
  260 to 1,050 ms from a script, and one that reads nothing 60 to 630: the network. Going from 16 calls to 8 was not timed before, so what
  it gained is not known. Take the figure before a change goes out: the old code cannot be reached afterwards.
- **To time it signed in,** make a token with `--read --days=1` (`api/scripts/token.ts`), read `server-timing` on `GET /api/reading-view`,
  and revoke the token.
- **`app.html` asks for the stories as the page arrives,** and `loadReadingView()` takes the answer. Nothing else may come before that request.
- **Folded rows are drawn after the rest has shown** (`LeftOut.svelte`). Sending them later as well gained nothing.

## Server

- **Order** is `api/src/reading-view/layout.ts`, worked out before closed items are dropped, so that closing one never reshuffles
  the rest. Nothing expires outright: a score fades with age. What was closed before the user's latest check holds no place
  (`isGone`), or what is shared would bunch up at the top as they read.
- **Where an item stands** is `api/src/reading-view/standing.ts`, which the reading view and the search both ask. A cluster closes as
  one. Add no second answer. Three places still work part of it out themselves and must change with it: `search.ts`, for lower ranked
  against aged out, `rescored()` in `api/src/pipeline/scoring.ts`, for what is closed, and `record.ts`, which asks what became of a
  story over time and so goes by its score alone, whatever its age and whoever read it.
- **What lists share of clusters** is `api/src/reading-view/clusters.ts`: which versions one has, how it is listed once, and which version a closed one is listed by (`isListedVersion`). The `ids` of a
  row are what its button acts on, so they differ on purpose: every version of the user's where it closes them, only those they closed where it
  restores them, and everyone's on `/what-we-read`.
- **What a user closes is theirs alone.** Everything that reads `item_state` joins by `closedBy(username)` in `link.ts` or names the
  user. Test a change to it with two users, as `api/test/integration/two-users.test.ts` does. **The one exception is
  `people.ts`:** everyone is told which items a user has marked `read` on `/what-we-read` (`what-we-read.ts`), and in the reading view
  those who follow them are, as `readBy`, and are given them. When they read it is told to nobody. Never read
  another user's `item_state` anywhere else.
- **What is marked `skipped` is private.** To everyone else it is the same as having done nothing, in every answer of the API and of MCP. So
  `people.ts` asks for `read` alone, and nothing may hint at the rest, such as by a count or a date.
- **That a user opened a story is recorded once, with where they first opened it from and when they last did** (`item_open`, deanmoses/News#128), and how often
  is not kept. So is where they were when they closed one (`item_state.place`). A place is a tab, "Left out", a closed list, the
  search or What We're Reading. It is for telling a user
  of their own reading when they ask. Nothing is scored, ordered or left out by it, so what the site says of clicks stays true: never
  read either for a ranking. No screen shows or counts them, and nothing reminds a user of what they opened and left unclosed.
- **A user's own record is read by `record.ts`,** for the MCP tools `tally_stories`, `list_closed_stories` and `list_opened_stories`
  alone: counts by source, like, dislike, subject, form, author and category, and the stories closed or opened. It answers only of whoever asks, and no
  screen shows any of it. The score it gives is the one a story has now, not the one it was closed at, and a match that was not kept
  (`likes` null) is said apart from matching nothing. A cluster's close is counted once. What all three tools need told of closing,
  places and opens is said once, in the server's instructions (`api/src/mcp/server.ts`), not in each description.
- **What a user opened is private, as `skipped` is:** no answer to anyone else may hint at it.
  `api/test/integration/item-opens.test.ts` holds that by comparing all that both users are answered.
- **An open is not a read, and some are missed.** The app records a click, a tap, a key or the middle button on a story's link
  (`watchOpens` in `opening.ts`), which stays the publisher's own address and never one of ours that sends the user on. So a link
  opened from the browser's own menu, or by a long press on an iPhone, is not recorded. The app tells the Worker the story's id, which
  each link carries beside its address, so an episode that opens its show's page in Apple Podcasts is recorded as that episode.
- **Where a story is, is said by what it is drawn in,** for an open and a close alike (`placeOf` in `opening.ts`): `Fold.svelte` and
  `InPlace.svelte` name their place, the outermost counts, and whatever is in neither is in a tab. A new list of stories outside the
  tabs needs one, and a new word in `PLACE`. Never hand a place to a close in any other way.
- **Who follows whom is known only to the two of them:** a user is told whom they follow and who follows them, never who follows
  anyone else. `api/test/integration/people.test.ts` and `shared-reading.test.ts` hold both rules, by comparing all that a user is answered.
- **Every list reads its items through `shownItems()`** in `link.ts`, which leaves out an episode with no page in Apple Podcasts. After two
  days such an episode opens its show's page there instead, so that it is not hidden for good. The
  reading view alone reads every version, for where a cluster stands, and drops what `canOpen` refuses.
- **`/what-we-read` reads its items without `shownItems()`,** since that asks for the user's score, and drops what `canOpen` refuses
  itself.
- **The search** shares the reading view's sections and components, not its order: what made the cut is by stored score, each version
  of a cluster listed apart. `explain()` beside it finds the same items for the MCP tool `find_stories`, with the scores the user is
  not shown.

## App

- **`web/src/lib/reading-view/reading.svelte.ts` alone holds what the server answered,** with what the user has done since laid over
  it. The route and the components only draw it: give none a copy to keep in step.
- **What the user has done is one list,** `acts.svelte.ts`. Each answer is kept with the number of the last act it holds, and only
  later acts are laid over it; one that fails to save is dropped. Never record a close or a restore anywhere else, or clear
  the list when an answer comes.
- **Every row that is not a card is drawn by `Line.svelte`,** in the tabs' compact list, the folded sections and the search, so that each
  swipes, hovers and opens the same way. Keep it so. A trial's page draws its rows with it too, without the swipe
  (`.claude/rules/trials.md`).
- **Every link and click on an item goes through `opening.ts`,** which opens an episode in the Podcasts app on a computer.
- **Each tab, and the search, has an address of its own** (`place.ts`), under one layout, `web/src/routes/(reading)/+layout.svelte`, which
  loads the reading view and makes the one `Reading` they all show (`context.ts`). Never load or hold a second copy in a tab, and
  never let the layout's loader depend on the tab, or going between them fetches it all again. The search box alone may run
  ahead of the address, while the user types.
- **Back goes to wherever the user last was,** tab or search. The tabs are plain links, so the browser does that. Only typing in the
  search replaces the current step. Cancel in the search is Back when it was opened from a tab, and goes to the first tab
  when the user came from elsewhere, as from `/sources` (`steps.ts`).
- **Only the tab showing is drawn,** so what must outlive leaving it is in `Reading`, as which folded sections are open is.
- **What is under an item that leaves slides into place** (`closeUp.ts`), in lists but not in cards or the two-column list.
- **A page behind the menu** is framed by `MaintenancePage.svelte`, whose header names it. Add a new one to `web/src/lib/pages.ts`, which the
  menu lists. Its
  sections are `MaintenanceSection.svelte`, and its buttons, rows and notes come from `web/src/lib/ui/`: give a page no look of its
  own for them (`.claude/rules/svelte.md`).
- **Every page is drawn by a test beside it** (as `web/src/routes/people/page.test.ts`; the reading view has two) from made-up
  answers of the Worker: give a new page one, and an answer whatever it newly holds. `web/src/testing/pages.ts` draws them. Its
  stand-in for the Worker answers a change only by the method it is listed under, so say what a button sends, with `sent()`.
