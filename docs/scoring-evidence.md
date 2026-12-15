# What was measured

The evidence behind the scoring and grouping in `.claude/rules/pipeline.md`, all from December 2026. Read it before changing a prompt, a
model, its effort or how many items go in a request, and add what a new test finds. The real test is the reader's own reaction to
the reading view.

## The scoring prompt

One reader put 30 items in their own order, the prompt was written from what they said of them, and they then corrected its order of 30
others.

- On the 30 new items its order agreed with theirs at 0.58 (a rank correlation) against the former prompt's 0.29, and it was wrong
  about whether to show three of them against five. They were correcting its own list, which favours it.
- Telling it what they thought of the first 30, as examples, gained nothing on the others: 0.62, with four wrong.
- A long portrait of the reader with shorter lists, and scores adjusted in code for form and source, was worse than the former
  prompt. The reader's own wording of their likes and dislikes carries more than it seems to.
- Form is recorded and does not bear on the score. Whether it should is open, and can be tried without scoring again.
- One asking is not steady: the same piece could score 66, 28 and 68. The middle of three cost three times as much and moved
  about as many items across the cut, so each is asked about once.
- For a reader who has said nothing, it put 35 of 50 recent items over the cut, the best at 66, and round-ups, digests and
  short notices under it.

## Scoring with the former prompt

- **Model.** Haiku 5.5 agreed closely with Opus 5.5 on 819 items: the same top ten, the same show-or-hide decision on 87%. In
  batches a full rescore cost about 8 cents on Haiku and $1.60 on Opus.
- **Chance.** Two runs of one prompt disagree on whether to show about one item in twelve, nearly all near 50.
- **One item to a request.** On 906 items, two such runs disagreed on the show-or-hide decision for 71 (8%), nearly all scored 50 to 58
  by one and 38 to 45 by the other, and where both listed an item their scores were a mean of 3 points apart. Two runs in batches of 30
  had disagreed on 12% of 210 items, a mean of 6 points apart. It is steadier, not shown to rank better, and costs about twice as much.
- **Nouns.** The first two runs of one item to a request left pieces out because a crime, a car or a government agency came up in
  them, and marked one down for having no hopeful angle. A rule that is a bare list of nouns invites that.
- **Effort stays at medium.** On 210 items, low effort cut output tokens by 60% but saved only 2 cents. Two runs agreed on the
  show-or-hide decision for 73% at low against 85% at medium (rank correlation 0.68 against 0.84), and low hid twice as many items the
  prototype showed (39 against 18), good ones among them. Try it again after a change of scoring model, not before.
- **Wording that changed nothing.** Dropping "each morning the reader opens a single page" moved no more than chance does, on 824 items.

## Grouping

Among 462 items that made the cut there were seven pairs of one piece published twice and three groups on one event, of 5, 4 and 2
items: 17 items too many, but five of the ten best-scored articles. One request for all of them took about 50,000 tokens in and 3,500 out,
0.7 cents. What was tried on them, two or three runs each:

- The prompt as it is now gave the same answer twice: all ten groups and nothing else.
- The prototype's prompt, which described only several outlets covering one piece of news, found every group on one run with one wrong
  addition. On the other it answered 104 groups, 88 of them of one item or none, and 7 of the remaining 16 were wrong: two parts of a
  series, two clips of one interview, two pieces on one field.
- Asking only about the newest items, against the rest as what is already held, grouped nothing wrongly but missed between two and
  five of six. It costs the same, since the whole list is sent either way.
- Matching words without a model finds five of the seven same-piece pairs and no event reliably. One pair shares no word at all.
- Leaving it to the scorer does not work: repeats arrive on different days. One essay with one summary scored 66 from one feed and 78
  from another, so which of two is "the weaker" is chance.
- A larger topic penalty in the layout cannot part five pieces scoring 82 to 88 without pushing down everything else on their topic.
