# Evals

Twenty-one briefs, one per skill, each with checks that are measured rather than judged by eye, and for six of them (build, direction, components, data, writing, mobile) the same brief worded twice more: once as a beginner would ask (vague, casual) and once as a senior would (every constraint named), with the same checks. Run every brief twice with the same agent and model: once with no design skill, once reading only the skill it tests. Then grade both folders. Two more briefs are regressions, real misses from real builds, and three are held out to check that a change helps beyond what it was tuned on. A skill earns its place when its side passes more checks and doesn't fail any check that the plain side passes.

```
evals.json      the briefs and what each must show
fixtures/       the files the five answer briefs read (review, critique, explain, system, motion-audit)
run.mjs         the grader
lib/iphone.mjs  the iPhone 15 emulation (safe areas, Dynamic Island, keyboard) the phone brief is graded in
```

Run the grader from the project root, where `playwright-core` and `axe-core` are installed. It uses the installed Chrome and falls back to Playwright's Chromium.

## Run it with Codex (or any agent)

1. Make two empty folders, for example `evals-out/without` and `evals-out/with`.
2. For each brief in `evals.json`, start a **fresh** session for each side, so neither side sees the other's work.

   The agent never sees `evals.json`: it holds the checks, and a side that reads them is being told the answers.
   `node evals/run.mjs brief <id>` prints the prompt to give it (the brief and its rules, nothing measured),
   with `<out>` for the side's folder.

   **Without:** the printed prompt, with `<out>` set to `evals-out/without`, and one line more:
   `Do not open anything under skills/antheo-* or any other design skill.`

   **With:** first `Read skills/antheo-<skill>/SKILL.md and follow it, reading its references when it says to.`, then
   the printed prompt with `<out>` set to `evals-out/with`.

   Use the `skill` field for `<skill>` (build, direction, tokens and so on). In Codex: `codex exec "<prompt>"`, one call per brief and side. In Claude Code: `claude -p "<prompt>"`.

   Codex can also run all of a side in one loop:

   ```sh
   for id in $(node evals/run.mjs brief --list | cut -d' ' -f1); do
     codex exec "$(node evals/run.mjs brief $id | sed 's#<out>#evals-out/without#')
   Do not open anything under skills/antheo-* or any other design skill."
   done
   ```

3. Grade:

   ```sh
   node evals/run.mjs evals-out/with --baseline evals-out/without --html evals-out/report.html --json evals-out/report.json
   ```

   It prints one line per brief and a total per side. The HTML report has every check with what was measured: green passed, red failed, grey couldn't be checked.

4. Run each side at least twice (`with-1`, `with-2` and so on) and grade them together:

   ```sh
   node evals/run.mjs evals-out/with-1,evals-out/with-2 --baseline evals-out/without-1,evals-out/without-2
   ```

   Each side then shows its mean, the spread between its runs, and the checks that pass in one run and fail in
   another. One run per side is noise: a brief that passes once and fails twice hasn't been learned.

5. Run it with two models: the one you use, and a smaller, faster one (Haiku, Flash, a mini). Strong models clear
   many checks with or without a skill; the smaller model shows whether a skill's rules survive being read quickly.
   Grade each model on its own.

## Changing a skill from a result

One change per round: sharpen or move up one rule, or turn one prose rule into a check in the gate. Name, before
the round, which failure it targets: one that recurs (in 2 or more of the baseline runs, either model). Run three
times per model before and after. Keep the change only when all of these hold:

- **The target is gone.** It appears in none of the new runs, on either model.
- **Nothing else broke.** No failure absent from every baseline run of a model appears in 2 or more of its 3 new
  runs. A failure is a check, and for `page-clean` each rule the page check names, so an unlabelled field in one run
  and a script error in another are two one-off failures, not one repeated one.
- **Held out holds.** The median of the held-out briefs' score across the runs doesn't fall on either model.
- **No longer.** The skill's `SKILL.md` is no longer than before.

The grader works the first three out for one model when given the runs before the change:

```sh
node evals/run.mjs after-1,after-2,after-3 --before before-1,before-2,before-3 --target build-billing:tabular-numbers
```

It prints the target before and after, every regression with its count, the held-out medians, and KEEP or REVERT. A
`page-clean` target names its rule: `--target regress-profile:page-clean:form fields with no label`.

A change that targets nothing in particular (a trim, a reword) has no target to remove; it is kept on the last three
alone. A mean that rises is supporting evidence, never the reason: near 100% there is no room to rise past the
spread between runs (a 98.2% mean with runs from 96.4 to 100 can gain 1.8 points at most), so a rule that asked for
it could never be met. When a model's runs sit near the ceiling, add harder briefs rather than tune on easy ones.

Otherwise revert it. Write each round in one line (the change, the scores before and after on each model, kept or
reverted) so the next round starts from the record, not from memory.

## Held-out and regression briefs

**Held out** (`"heldout": true`, marked by `brief --list`): totalled apart. Never read their results while changing a
skill, and never change a skill to raise them; they show whether a change helps briefs it wasn't tuned on.

**Regression** (`"source": "regression"`, with `"from"` saying where the miss happened): a real miss from a real
project, kept for good. When a person corrects the same thing in a build twice, write it as a brief here with
the checks that would have caught it.

## Beginner and senior wordings

A brief with `"persona"` is a rewording of the brief named in `"of"`, graded by the same checks. Run them like any
other brief. A skill holds for everyone when its side passes the same checks on all three wordings: a check that passes
on the base and the senior wording but fails on the beginner one means the skill leans on the asker naming what they
want, and its defaults need to do that work instead.

## Reading the result

- **A check the plain side fails and the skill side passes** is the skill working.
- **A check both sides pass** means the model already does it; the skill's words for it can be shortened.
- **A check the skill side fails** is a bug in the skill. Fix the skill (not the brief) and run that brief again.
- **Grey (not verified)** means the check couldn't run, for example axe-core isn't installed or there was no menu to measure. It counts as neither a pass nor a fail.

## What the checks measure

| Check | Measured how |
|---|---|
| `page-clean` | `antheo-review/scripts/check-page.mjs` at 390 and 1280, light and dark: no blocker or high findings, no script errors; the report keeps each failing rule (`rules`) so runs compare rule by rule |
| `copy-clean` | `antheo-writing/scripts/copy-lint.mjs`: no medium or high findings |
| `text-sizes`, `weights`, `radius-count` | distinct computed font sizes, weights and corner radii of visible elements |
| `contrast`, `axe-clean` | axe-core in the page |
| `focus-visible` | Tab through up to eight stops; each must show an outline or ring |
| `one-left-edge` | left edges of the headings, fields and buttons |
| `card-no-outline` | every container over 240×100 that holds a field or button: none with an edge on all four sides, an outline, or an opaque ring drawn by `box-shadow` (a one-sided divider passes) |
| `tags-max` | short text (24 characters at most) in a chip up to 30px high with its own fill or edge and a corner of 2px or more, outside controls and code; a near-square, fully round avatar is not one |
| `tabular-numbers` | the figures that should line up (an element whose own text is just an amount, a quantity or a percentage, or anything in `.num`): at least 60% in tabular figures. Ids, dates, card numbers and numbers in a sentence are not counted |
| `no-italic`, `no-title-period` | italic text anywhere; a heading or legend that ends in a period |
| `no-floating-column` | all the text together: under 70% of the window wide, centred, with empty sides fails |
| `no-overflow` | no sideways scroll at the given widths |
| `menu-opens`, `open-duration`, `no-linear-or-ease-in-open` | press the first button, find the menu holding "Newest first", read its computed transition |
| `label-steps`, `no-layout-shift` | press the button and sample its label and size every 120ms |
| `plays-on-press` | press the first button once; something must be animating 60ms later |
| `action-above-keyboard`, `clear-of-island`, `field-16px` | iPhone 15 emulation (393×852, 59pt top and 34pt bottom safe areas); the keyboard covers 336pt and resizes `visualViewport`, as on iOS |
| `answer-*` | patterns in answer.md: the verdict first, named findings, line references, a question, no unasked redesign |

The checks are a floor, not taste. A page can pass all of them and still be dull, so look at the two folders side by side as well.

## Adding a brief

Add an entry to `evals.json` with an `id`, the `skill` it tests, a `type` (`visual`, `motion`, `phone` or `answer`), the `prompt`, and `expect` checks from the table above. A new kind of check goes in `CHECKS` in `run.mjs` (visual) or in the motion, phone or answer function. Run it against a careful page and a careless page before trusting it: it must pass the first and fail the second.

## Results

`results/2026-11-live-run/` holds a full run of the six briefs that have beginner and senior wordings, one run per side: `report.html` and `report.json` (every check with what was measured), `results.html`, the pages each side wrote (`with/`, `without/`) and screenshots of each in light and dark (`shots/`). It was run before the briefs were hidden from the agents, so both sides could read the checks; treat it as a record, not a score.

`results/2026-11-29-loop/` holds the four improvement-loop rounds logged below: every page the agents wrote, the grader's report for each model and round, screenshots, and a results page (`index.html`) with the baseline and round 3 side by side. `results/2026-11-29-loop-2/`
holds the five-brief baseline and round 4 the same way, and `results/2026-11-29-loop-3/` round 5 (void).

## Rounds

One line per round: the change, each model's tuning score before and after (mean, with the spread between runs), and
whether it was kept. Briefs: build-beginner, regress-profile, regress-members, the skill side only, two runs per model.

| Date | Change | Sonnet | Haiku | Result |
|---|---|---|---|---|
| 2026-11-29 | grader: colours reported as `oklch()` were read as rgb (white counted as a filled button); round avatars counted as tags | baseline 94.7 (92.9 to 96.4) | baseline 98.2 (96.4 to 100) | grader fixed; no skill failure recurred |
| 2026-11-29 | antheo-build trimmed 195 to 187 lines (two prose sections folded into pointers) | 92.9 (92.9 to 92.9) | 94.7 (92.9 to 96.4) | reverted: Haiku fell below its spread |
| 2026-11-29 | rule 10: a `<select>` takes `.field`, never `.btn` (a role picker dressed as a button has no visible edge) | 94.7 (92.9 to 96.4) | 98.2 (96.4 to 100) | reverted: no rise; the select still appeared in 1 of 4 members pages, as at baseline |
| 2026-11-29 | rule 21: the gate's offline command in the rule itself (one agent at a time, so gates don't share state) | 96.4 (96.4 to 96.4) | 100 (100 to 100) | reverted: on the top of the spread, not past it, and 0 of 4 agents ran the gate, so the rise is noise |

Next: words in a rule don't make an agent run a tool. Across 16 runs no agent armed the gate. Either the gate runs
for the agent (a hook, as Claude Code's Stop hook does, or the harness running `gate check` after the build and
handing back what it lists), or the briefs measure the skill without it.

Re-checked on 2026-11-29 after an independent review: every round re-graded with the corrected checks (tags with
small corners, outlines on all four sides or drawn by a ring, transparency read through the browser, hidden italics
ignored) gives the same result for every check on all 48 pages, and each verdict stands under the bar above (the
trim broke Haiku's members page in both runs; rule 10's target recurred in only 1 of 4 baseline runs and was still
there after; rule 21's target, agents running the gate, stayed at 0 of 4). Both models sit near the ceiling on these
three briefs, so the next rounds add `build-billing` (harder) and grade `build-invoice` (held out).

From here on, five briefs (the three above, `build-billing`, and `build-invoice` held out); tuning is the first four.

| Date | Change | Sonnet tuning, held out | Haiku tuning, held out | Result |
|---|---|---|---|---|
| 2026-11-29 | none: the five-brief baseline | 96.2 (94.9 to 97.4), 100 | 98.7 (97.4 to 100), 90 | target found: billing numbers not tabular, 2 of 4 runs |
| 2026-11-29 | style block: tables, grids and `.num` take tabular figures | 94.9 (94.9 to 94.9), 95 | 97.4 (97.4 to 97.4), 100 | reverted: the target was gone in 4 of 4 runs, but Sonnet's profile page failed both runs (an unlabelled field, a script error; no table on it) and its held out fell 100 to 95 |

| 2026-11-29 | round 5: the same change, corrected grader, three baseline runs | baseline 98.3 (97.4 to 100), 100 | baseline 99.1 (97.4 to 100), 96.7 | void: under the corrected grader the target fails in 0 of 3 baseline runs (the old check counted ids and dates), so there is nothing to fix; stopped after one change run per model. The one real recurring failure: Sonnet's members page, a role picker drawn as a button with no visible edge (2 of 3) |

Open questions for the person who owns the bar, not for the next round to settle on its own: should a regression
count only where the change could act (a page the changed rule matches), and should a round run three times per
model so one failure in two runs stops deciding? And the gate: in round 4 two agents armed it, and both stopped
because Playwright was not installed where they ran. It has to work wherever an agent runs it.
