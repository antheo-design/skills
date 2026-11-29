# Eval round 4, 29 Nov 2026

A new five-brief baseline and one targeted change to antheo-build, recorded in full. The log is the "Rounds" table
in `evals/README.md`.

**Setup.** Skill side only. Five briefs: `build-beginner`, `regress-profile`, `regress-members`, `build-billing`
(harder) and `build-invoice` (held out). Sonnet and Haiku, two runs each. The round's agents each worked in their own
fresh copy of the skills (the baseline's agents shared one; see below), never saw `evals.json`, and built all five
briefs in one session.

| | Change | Sonnet tuning | Sonnet held out | Haiku tuning | Haiku held out |
|---|---|---|---|---|---|
| `b5` | none: the baseline | 96.2 (94.9 to 97.4) | 100 | 98.7 (97.4 to 100) | 90 |
| `tab` | style block: `table, [role="table"], [role="grid"], .num` get tabular figures | 94.9 (94.9 to 94.9) | 95 | 97.4 (97.4 to 97.4) | 100 |

**Target:** billing numbers not tabular, in 2 of 4 baseline runs (Sonnet 12/33, Haiku 6/28). After the change it
appears in none of the 4 runs. **Reverted** all the same: Sonnet's profile page passed both baseline runs and failed
both new ones (an unlabelled field, then a script error; neither page has a table), and Sonnet's held-out score fell
from 100 to 95 (one invoice page with 9 of 16 numbers tabular). The bar has no clause for failures a change could not
have caused, by design. One of Haiku's four pages never pasted the new line yet passed the target too.

**The gate.** 2 of these 8 runs armed the gate; both stopped because Playwright is not installed where they ran.
Across the 24 runs since the loop began, no agent has completed a gate check.

**Shared workspace.** The baseline's agents shared one workspace, and earlier agents had left drafts in it.
Distinctive lines shared between a leftover and a later page ran 15 to 21%, against 11 to 19% between pages that
could not have seen each other, so no copying shows. From round 4 on, every agent gets its own fresh copy.

```
index.html   baseline and round 4 side by side: scores, the gate, the verdict, every page's screenshot and failures
shots/       900px screenshots of all 40 pages
pages/       pages/<model>-<b5|tab>-<run>/<brief>/index.html
grades/      the grader's report for each model and set
```

Re-grade from the repo root (needs `playwright-core` and `axe-core`, and Chrome or Edge):

```sh
node evals/run.mjs evals/results/2026-11-29-loop-2/pages/sonnet-tab-1,evals/results/2026-11-29-loop-2/pages/sonnet-tab-2
```
