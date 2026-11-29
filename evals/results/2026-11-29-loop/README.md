# Eval rounds, 29 Nov 2026

Four rounds of the improvement loop on antheo-build, recorded in full. The log with every number is the "Rounds"
table in `evals/README.md`; this folder holds what was measured.

**Setup.** Skill side only. Three briefs: `build-beginner`, `regress-profile` and `regress-members`
(`node evals/run.mjs brief <id>`). Two models, Sonnet and Haiku, two runs each, each run a fresh agent that read
`skills/antheo-build/SKILL.md` and never saw `evals.json`. Each agent built all three briefs in one session.

| Round | Change to antheo-build | Sonnet (mean, spread) | Haiku (mean, spread) | Result |
|---|---|---|---|---|
| `base` | none: the baseline | 94.7 (92.9 to 96.4) | 98.2 (96.4 to 100) | the one recurring failure was a grader bug, fixed |
| `diet` | SKILL.md trimmed 195 to 187 lines | 92.9 (92.9 to 92.9) | 94.7 (92.9 to 96.4) | reverted |
| `r2` | rule 10: a `<select>` takes `.field`, never `.btn` | 94.7 (92.9 to 96.4) | 98.2 (96.4 to 100) | reverted |
| `r3` | rule 21: the gate's offline command in the rule | 96.4 (96.4 to 96.4) | 100 (100 to 100) | reverted; 0 of 4 agents ran the gate |

```
index.html   the baseline and round 3 side by side: scores, gate use, and every page's screenshot with its
             failed checks (open it in a browser)
shots/       900px screenshots of the baseline and round 3 pages
pages/       every page the agents wrote: pages/<model>-<round>-<run>/<brief>/index.html (all four rounds)
grades/      the grader's report for each model and round: every check, measured, with its detail
```

Re-grade any round from the repo root (needs `playwright-core` and `axe-core` installed, and Chrome or Edge):

```sh
node evals/run.mjs evals/results/2026-11-29-loop/pages/sonnet-r3-1,evals/results/2026-11-29-loop/pages/sonnet-r3-2 --only build-beginner,regress-profile,regress-members
```

Scores before the grader fixes in `83c7e71` are not comparable: computed colours in `oklch()` were read as rgb.
All scores here were taken after the fixes.

**Limits.** Two runs per model; the three pages of a run share one session; no held-out brief tests antheo-build;
two models from one family.
