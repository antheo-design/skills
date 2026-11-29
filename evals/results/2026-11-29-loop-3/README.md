# Eval round 5, 29 Nov 2026: void

The tabular-figures change from round 4, measured again with the corrected grader (`page-clean` split by rule,
`tabular-numbers` counting only figures that line up) and three baseline runs per model.

Under the corrected grader the target, billing numbers not tabular, fails in **0 of 3** baseline runs on both models.
It was never a real failure: the old check counted invoice numbers, dates and numbers in sentences. The bar needs a
target that recurs, so the round was stopped after one change run per model, to save the four runs left.

| | Sonnet tuning, held out | Haiku tuning, held out |
|---|---|---|
| baseline, 3 runs | 98.3 (97.4 to 100), 100 | 99.1 (97.4 to 100), 96.7 |
| change, 1 run | 100, 100 | 94.9, 100 |

The one failure that does recur in the baseline: Sonnet's members page, a role picker drawn as a button with no
visible edge (2 of 3 runs). That is the next round's target.

```
pages/    pages/<model>-<b5|r5>-<run>/<brief>/index.html   (baseline runs 1 and 2 shared one workspace; run 3 and the change runs had their own)
grades/   the grader's reports: <model>-b5x3 (baseline, 3 runs), <model>-r5 (the change run with the bar against the baseline)
```
