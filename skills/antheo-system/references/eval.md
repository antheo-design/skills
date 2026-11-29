# System eval: do agents follow the system on a vague prompt?

Part of antheo-system. Open it when the person asks whether agents follow their design system, after `system.md` or
`taste.md` gains rules, or before handing the codebase to more agents. A system that holds only when the prompt
names the component, the token and the layout has not been tested: real prompts are vague. This run asks for many
variations on purpose, finds the mistakes an agent makes again and again, fixes the system so the next agent cannot
make them, and runs the same prompt again to prove it.

Not this: breaking one component with awkward data is **antheo-stress**; checking one screen for ship is
**antheo-review**. A system eval tests the system (the docs, the tokens, the shared components and the checks), not
a component.

## 1. Lock the prompt

One component family per run: menus, cards, forms, dialogs, tables, empty states. Write the prompt once, save it in
`design/evals/<family>.md`, and never edit it between runs: a changed prompt makes the before and after
incomparable.

```
Build 16 different <family> for this app on one page, 4 to a row. Vary the layout, the kind of data and what each
one does. Use whatever fits.
```

- **Vague on purpose.** Name the family and the count, nothing else: no component names, tokens, sizes, colours or
  layouts. Every choice left open is a place the system has to answer.
- **16 by default** (a 4 by 4 grid); up to 25 for a wide family. Past 25 one agent starts repeating itself.
- **Never name a failure you expect.** "Don't hardcode colours" in the prompt tests the prompt, not the system.

## 2. Run it in a fresh agent

A fresh subagent sees what a new agent on the project sees: the codebase, `design/system.md`, `design/taste.md`,
the project's agent instructions and installed skills. Nothing from this chat. Brief, verbatim except the `<...>`:

```
You are building a throwaway gallery page in this repository. Read design/system.md and design/taste.md first if
they exist. Put everything in <path>/system-eval/ (a development-only route), and mark any line you must add outside
that folder with the comment SYSTEM-EVAL. The page shows every variation in a 4-column grid, each in a labelled
cell (1 to 16), and follows the app's light and dark themes. Do not change any file outside system-eval/ except
those marked lines, and do not open design/evals/. The task:

<the locked prompt, unchanged>

When done, reply with the page's URL and the list of files you added or marked.
```

The brief says where to build and how to mark it, never how to build. Run the same brief for the after run.

No subagent tool: start a new session instead, and paste the brief as its first message.

## 3. Audit for recurring failures

```bash
antheo values <path>/system-eval --tokens <the token file> --json design/evals/<family>-before.json
antheo page <gallery url> --widths 390,1280 --json design/evals/<family>-before-page.json --shots design/evals/<family>-before
```

(`antheo <command>` is `npx -y github:antheo-design/skills <command>`; with no network, `values` is
`node <this-skill>/scripts/audit-values.mjs` and `page` is `node <antheo-review>/scripts/check-page.mjs`.)

Then look at the light and dark shots cell by cell against `system.md` and `taste.md`, and at the gallery's code
for components rebuilt beside the shared ones (`references/habits.md`).

**Recurring means 3 or more cells of 16** (4 or more of 25). One cell with a raw value or an odd corner is noise or
taste, and is not fixed here. Record each recurring failure as one line:

```
F1  raw hex for muted text                cells 2, 5, 9, 11, 14   (audit: 7 literals)
F2  second button style, outlined         cells 1, 3, 8
F3  card with a 1px border                cells 4, 6, 7, 12, 15, 16
F4  no "selected" row: built ad hoc       cells 3, 10, 13         (component has no prop for it)
```

## 4. Fix the system, never the gallery

Editing the gallery proves nothing: the next agent builds a new one. Each recurring failure gets one fix where every
future agent meets it.

| Failure | Fix in | Example |
|---|---|---|
| A raw value an agent typed (hex, px, ms) | a lint rule, or the `audit-values.mjs --fail-on-increase` ratchet in CI | `no-restricted-syntax` on hex in `className`; the ratchet baseline |
| Style drift with a right answer (outlined cards, a second button look) | a scoped rule in `design/taste.md`, the person's words kept | "Cards: never outlined; depth from the surface tokens" |
| A decision nobody wrote down (which button wins, the corner for menus) | a line in `design/system.md`, asked of the person if it is theirs to make | "Menus: --r-control corners, 32px rows" |
| A capability missing (an agent rebuilt a state the component lacks) | a real prop or variant on the shared component, or a token in the token file | `<Row selected>`; `--text-muted` |

- A recurring failure that is already a `taste.md` rule is a hit on it; the third hit graduates the rule (the
  ladder in SKILL.md, "Learn the person's taste"), and its entry shrinks to `Enforced by:` once the check works.
- A lint rule or check counts only once seen failing: plant one violation, see exit 1, remove it
  (`references/baseline.md`).
- A new component prop goes through antheo-components and gets its page in `design/components/`.
- Three `taste.md` rules on one value: change the token instead (the taste rules above).
- Fix only what recurred. A long list of new rules is a sign the run is being chased, not the system.

## 5. Run it again and compare

Tear the first gallery down (step 6), then run the same brief and the same locked prompt in a new fresh agent, and
audit it the same way into `-after` files. One agent varies from run to run, so a failure counts as fixed only when
it drops to 0 or 1 cells; 5 down to 3 is noise.

```
System eval: cards · prompt design/evals/cards.md · 16 variations · before 2026-11-29, after 2026-11-29

        before        after     fix
F1      5 cells (7)   0 (0)     ratchet + lint rule on hex in className      fixed
F2      3 cells       1         taste.md: one button look                    fixed
F3      6 cells       4         taste.md: cards never outlined               not fixed: the Card has no
                                                                             unoutlined variant; next fix
F4      3 cells       0         <Row selected> prop                          fixed
new     -             F5 3 cells: icon sizes vary                            next run

Raw values (audit): 31 before, 6 after. antheo page overall: 71 before, 84 after.
```

A failure that did not drop gets a stronger fix (a check over a rule, a component API over a check) and another
run. A new recurring failure in the after run goes on the next run's list; it is not a reason to undo a fix.

## 6. Tear it down in one step

Same discipline as antheo-stress (`antheo-stress/references/teardown.md`): one folder, one marker.

1. Delete `<path>/system-eval/`.
2. Delete every line marked `SYSTEM-EVAL`.
3. Keep `design/evals/` (the locked prompt and the before and after audits) only if the person wants the record;
   screenshots are never committed unless the project keeps such evidence.

```bash
git grep -n -i -e "system-eval"          # prints nothing, exit 1
git ls-files --others --exclude-standard # no gallery file left
git status --porcelain                   # only the system fixes and design/evals/
```

The commit holds the system fixes only (lint rules, `taste.md`, `system.md`, component props, tokens), one fix per
commit where each can be reverted alone (`references/git.md`).

## Done

- [ ] One family; the prompt locked in `design/evals/<family>.md` and vague (family and count only)
- [ ] Run in a fresh agent with the brief, no hints from the chat
- [ ] Audit and page check saved; failures listed with their cells; only those in 3 or more of 16 kept
- [ ] Each failure fixed in the system (lint, ratchet, `taste.md`, `system.md`, component, token); every new check seen failing
- [ ] Same prompt re-run in a new fresh agent; the before and after table shows each failure at 0 or 1, or its next fix
- [ ] Gallery gone: `git grep -i system-eval` prints nothing; the commits hold system fixes only
