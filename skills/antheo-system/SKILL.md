---
name: antheo-system
description: Works with an app that already exists. It extracts the design system the app really uses, maps every hard-coded value to a token by role, migrates screen by screen without visible change, documents components from their code, and keeps a record of the person's taste so the next agent starts where the last one stopped. Use for "make our UI consistent", "we hardcode colours everywhere", "extract tokens", "do we actually use our tokens?" (a report that changes nothing), "migrate to the new components", "document this component", "remember that I prefer…", "do agents follow our design system?", "eval our design system", or before building into an existing codebase.
---

# Antheo System

Old apps drift: forty greys, eleven radii, three buttons, and a person who has said "less rounded" to five different
agents. This skill turns what an app already is into one system, moves the app onto it without breaking anything,
and remembers the person's taste. Making new tokens belongs to **antheo-tokens**; building new components to
**antheo-components**; checking a screen to **antheo-review**.

Everything it writes lives in **`design/`** at the project root: `system.md` (the system on one page), `taste.md`
(learned from corrections, newest first), `audit.json` (the latest value audit), `migration.md` (the plan and its
progress), `components/<name>.md` (one page per component). Templates: `references/design-folder.md`.

**A solo or small app needs little of this.** Read and keep `design/taste.md`, run `antheo values` once for the
summary of what is hardcoded, and record each correction the person makes. Extract, map and migrate only when they
ask for the app to be made consistent; readiness, tone coverage, baselines and batches are for a migration across a
team's app.

## Decide in this order

1. **Read:** `design/taste.md` and `design/system.md` before building anything. They outrank every default in the
   other Antheo skills. Use the app's tokens and shared components; never add a second button.
2. **Readiness:** is there a token file, a shared components folder, and a way to screenshot the key screens? Before
   a migration, also **tone coverage**: a grid of the clickable and row components against the status colours and
   the muted look; any combination missing from it is filled before the migration starts. Each missing piece becomes the first item in the plan.
3. **Extract:** what the app really uses.
4. **Map:** every raw value to a token, by role.
5. **Migrate:** exact, then close, then components, then strays, then lock.
6. **Record:** every correction from the person, as a rule.

**A reported problem** (a wrong colour, a broken screen, "it looks off on my phone"): reproduce it first on the
running app, with a screenshot or a measurement, before touching code. Change the smallest thing that removes the
cause; if a change doesn't move it, revert that change before the next idea. The same capture afterwards shows it
gone. Can't reproduce it: say so and ask for the steps, the width and the theme.

## Extract

```bash
antheo values src --json design/audit.json
```

It lists every hard-coded colour (hex, every colour function, named colours), font size, line height, spacing
value, radius, control height, shadow, duration and z-index with counts and places. **ΔE here is one formula:** the
straight-line distance between two colours in OKLab, times 100. It is not CIE76 or CIEDE2000, so a figure from
another tool does not compare. **Exact** is ΔE under 0.5 at the same alpha, or 0px. **Close** is ΔE 2 or under with
alpha within 0.02, or within 2px (1px for a font size or line height). **Stray** is anything further. Close colours
merge into one group. A form it cannot convert is counted and marked "not compared", never dropped.

| Kind | Becomes |
|---|---|
| Colours | grouped by role (page, surfaces, borders, text default, muted and subtle, accent, status); the most used value in each group is the token; regenerate the set with antheo-tokens (`antheo tokens --brand <the accent found>`) and keep the generated ramp unless the brand needs an exact value |
| Type | the most used sizes become the scale; the rest snap to it |
| Spacing | snapped to the 4px scale and named by role (`--gap-label`, `--gap-field`, `--pad-card`) |
| Radii, shadows, motion, layers | 4 to 5 radii, 4 elevations, the motion durations, 6 named layers (`--z-base`, `--z-sticky`, `--z-dropdown`, `--z-overlay`, `--z-modal`, `--z-toast`) |
| Components | every job done twice (two buttons, three modals): one kept per job, the rest go on the migration list |

Show the counts before and after ("43 colours → 18 tokens; 11 radii → 5") and the three decisions that need the
person: usually the accent, the radius character and which button wins.

## Map by role, then by value

```bash
antheo values src --tokens src/styles/tokens.css --json design/audit.json
```

| Class | Means | Do |
|---|---|---|
| **exact** | the token's value: ΔE under 0.5 at the same alpha, or 0px apart | swap it |
| **close** | ΔE 2 or under, or within 2px (1px for a font size or line height) | swap, then look |
| **stray** | matches nothing | used 3 or more times across 2 or more files: a gap, so propose a token; fewer: a mistake, so correct it; ask when unsure |

A literal in a dark block, or behind a Tailwind `dark:` variant, is mapped to the token file's dark values. The
token file itself is never audited. The token names it reads by kind are in the script's header.

A token is picked for its job, never because its value happens to match: a border on `--color-text-subtle` because the grey matched breaks the
day the text colour changes. Payload values are not drift: colours in code samples, data URIs, third-party brand
logos and exported files are left alone, and listed as exempt by element, not by file.

### Report only

When the person asks "do we actually use our tokens?" or wants a token audit, change nothing: report each raw value as
**exact**, **close** (with its ΔE or px), **ambiguous** (name every candidate token), **gap** (no token fits; never
invent one in the report) or **do not use** (the value matches but the token's job differs), with its places. A close
or nearest match is a candidate until it is confirmed in context (the same role, the same state, the same ground);
never migrate a value to a token by numeric closeness alone. If at
least 12 rows are gaps and they make up more than 30% of the rows, say "not actionable (gap threshold): the system is
missing tokens", and list the three largest gaps instead of mapping row by row.

## Migrate without visible change

**Baseline before the first edit.** Capture each screen read-only and keep it: `antheo page <url> --shots
design/baseline/<screen>` (phone, 1280 and widest, light and dark) and the role and name of every control
(`antheo probe <url> --no-triggers --json`). Capture twice and diff the two at `--max 0`: a baseline
that differs from itself proves nothing. From then on "no visible change" is a diff against that folder, never a
claim. Commands, file names and the comparison: `references/baseline.md`.

1. **Exact swaps:** shots of the key screens before and after with `antheo page --shots`,
   then `antheo pixdiff before after --max 0 --out diffs`. Any changed pixel is a mistake
   or a swap that was not really exact.
2. **Close swaps:** one kind at a time (colours, spacing, radii), same diff with `--tolerance 2 to 4` for antialiasing,
   each swap classified with the table below.
3. **Components:** one screen per change. First write a **behaviour contract** for the component being replaced
   (props and slots, states, keys, focus, events, strings; template in `references/design-folder.md`), then check
   the new one against every row. A row it fails is fixed or raised with the person, never silently dropped. The old
   component stays as a thin wrapper until nothing uses it. Then the **parity audit** (`references/parity.md`): every
   prop and variant in use accounted for; names, keys, focus and visible strings unchanged; the hardest call sites
   moved first. For a form or anything that writes, the request sent for the same input is identical before and
   after, date and number formats included.
4. **Strays:** one decision each, recorded in `design/system.md`.
5. **Lock it:** store the audit as the baseline; CI runs `antheo values src --tokens <the token file>
   --baseline design/audit.json --fail-on-increase`, which exits 1 when any kind of raw value goes up. When counts drop, store the new baseline.
   A check counts only once it has been seen failing: for the ratchet and every lint rule or script added, plant
   one violation, see it caught (exit 1), remove it (`references/baseline.md`).

Never mix a migration with a redesign. More surfaces than one agent can hold: coordinator, worker and verifier briefs
in `references/parallel.md`, one owner per surface and per shared file.

**Git.** Start on a clean tree from a checkpoint commit; one screen or one component per commit, staged by path, so
each can be reverted alone. Never (a requirement: it destroys someone's work): `reset --hard`, a force-push, a stash
or discard of work you did not make, unrelated files bundled in. A dirty tree and the commands: `references/git.md`.

## Is a swap a visible change?

| Property | No visible change when | Must match exactly |
|---|---|---|
| Colour | ΔE ≤ 2 | |
| Spacing, size, radius | ≤ 2px apart | |
| Font size | ≤ 1px apart | |
| Line height | ≤ 0.05 apart as a ratio, ≤ 1px as a length | |
| Opacity | ≤ 0.02 apart | |
| Duration, delay | ≤ 30ms apart | |
| Border width, font weight, font family, easing | | yes |

Several within-tolerance changes on one element can add up: look at it in the diff before calling it unchanged.
Anything outside goes in `migration.md` as a visible change for the person to see.

## Document a component from its code

`design/components/<name>.md`, written from the code and every real import: what it is for in one sentence and what
to use instead; anatomy with token names; props and variants with defaults; every state; keys, role, name and
announcements (antheo-access); label rules and limits (antheo-writing); two real dos and don'ts from the app; the 3 to 5
most important places it is used. Document what the code does, not what it should do; gaps go at the end as issues.

## Learn the person's taste

When the person corrects something ("too rounded", "buttons feel heavy", "that's exactly it"), make the change, then
add to `design/taste.md`:

```
## 2026-11-14 · Corners: less round
Rule: cards and inputs use --radius-sm (6px), not --radius-lg; pills only for badges.
Why (their words): "everything looks like a toy"
Scope: whole app        Source: correction on the settings page
Hits: 1 (2026-11-14)
```

1. Write the rule, not the incident, and keep their words: they carry the intent to cases the rule doesn't cover.
2. Praise counts too: "I love the tin drawing" becomes a rule about what is welcome.
3. Scope it: whole app, a section or one screen; never widen a one-screen remark.
4. Newer wins: update the old entry with the date; never keep two rules that disagree.
5. **Count hits.** A hit is the same miss again: the person corrects it again, or a review or system eval finds it.
   Add one to `Hits:` with the date.
6. **Third hit: graduate it into code** when a machine can check it: a lint rule or the values ratchet for a raw
   value, a token when it is one value (three rules on one value count too), a prop or variant for a missing state.
   See the check fail once on a planted violation; a family's rule also passes a system eval at 0 or 1 cells.
7. **Then shrink the entry** to its title, `Enforced by: <the check>` and their words; the check carries the rule.
   Taste no machine can check ("less playful") stays prose, sharpened with the miss that broke it.
8. Say which rules you applied in your output.

## Eval the system

Test whether agents follow it on vague prompts, not wait for drift (`references/eval.md`): lock one vague prompt
for 16 variations of one family, run it in a fresh agent into a throwaway gallery, keep only failures in 3 or more
cells, fix each in the system (lint or ratchet, `taste.md`, `system.md`, a component prop or token), never in the
gallery; re-run the same prompt in a new fresh agent and compare; tear the gallery down in one step.

## What agents get wrong in an existing app

Check each in `references/habits.md` before calling it done: raw palette classes and arbitrary values · invented
token names · a component restyled from outside · a component rebuilt beside the one that exists · drift late in a
long session · old script for what the platform now does.

## Migrate without surprises

A migration ships in small batches or behind a switch, each batch with a before and after screenshot and its
behaviour checked against the old one: the same props, states, keys and accessible names. The old version stays
until the new one has run in production, and there is a written way back. Tokens and components carry a version,
every change has an owner, and adoption is measured by the screens moved, not the components written.

## Done

- [ ] `taste.md` and `system.md` read (or created) before building; readiness gaps planned first
- [ ] Audit run; counts before and after shown; the three decisions asked, not guessed
- [ ] Mapped by role; strays sorted into gaps and mistakes; payload values exempt by element
- [ ] A baseline in `design/baseline/<screen>` before the first edit: shots, `controls.txt`, stable twice
- [ ] Migration in order, each step through pixdiff; every swap classified; visible changes listed
- [ ] A behaviour contract met and the parity audit done before each component replacement; request diffs empty
- [ ] The ratchet runs in CI, and it and every added check has been seen failing once
- [ ] One screen or component per commit from a logged checkpoint; nothing from the never-list run
- [ ] Every correction recorded as a scoped rule in the person's words, hits counted; a third hit graduated into a check
- [ ] A system eval, when asked: recurring failures fixed in the system, the re-run at 0 or 1 cells each, the gallery gone
- [ ] Checked against every habit in `references/habits.md`

## Files

- `antheo <command>` is `npx -y github:antheo-design/skills <command>`; with no network,
  `values` is `node <this-skill>/scripts/audit-values.mjs`, `tokens` is `node <antheo-tokens>/scripts/tokens.mjs`,
  `page` is `node <antheo-review>/scripts/check-page.mjs`, `probe` is `node <antheo-access>/scripts/a11y-probe.mjs`,
  `pixdiff` is `node <antheo-review>/scripts/pixdiff.mjs`
- `references/examples.md`: what goes wrong and the fix, from the skills page and from real builds; when the default is wrong
- `scripts/audit-values.mjs`: finds hard-coded values, merges close colours, maps light and dark literals to the
  tokens of their theme (exact, close, stray), `--baseline <audit.json> --fail-on-increase` for CI
- `references/design-folder.md`: templates for `system.md`, `taste.md`, `migration.md` and the behaviour contract
- `references/parallel.md`: coordinator, worker and verifier briefs for a migration split across agents
- `references/baseline.md`: open before the first edit on a screen, and when adding a check: capture, compare,
  and proving a check by seeing it fail
- `references/parity.md`: open before replacing a component: the audit at every call site, and request parity
- `scripts/requests.mjs`: `capture` writes what a screen tries to send, with nothing sent; `diff` compares two captures field by field
- `references/git.md`: open before the first commit, or when the tree is not as you left it: the never-list
- uses antheo-review's `check-page.mjs`, `pixdiff.mjs` and `beside.mjs`, and antheo-access's `a11y-probe.mjs`
- `references/habits.md`: what agents get wrong in an existing app, each with its fix
- `references/eval.md`: open for a system eval: the locked prompt, the fresh-agent brief, the audit, where each
  failure is fixed, the before and after table and the teardown
