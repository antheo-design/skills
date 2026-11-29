#!/usr/bin/env node
/*
 * Grades eval results. Each results folder holds one sub-folder per eval id (index.html or answer.md), made by any
 * agent (Claude Code, Codex, Cursor, …) from evals.json. Every check is measured: in a real browser for pages
 * (check-page, axe, the computed styles, an iPhone 15 emulation for the phone brief) and by pattern for answers.
 *
 *   node evals/run.mjs <results-dir>                         grade one run
 *   node evals/run.mjs <with-dir> --baseline <without-dir>   grade both, side by side, with the difference
 *   node evals/run.mjs with-1,with-2 --baseline without-1,without-2   repeat runs: mean, spread, flipping checks
 *   node evals/run.mjs brief <id>                            the prompt to give an agent, without the checks
 *   node evals/run.mjs after-1,after-2,after-3 --before before-1,before-2,before-3 --target build-billing:tabular-numbers
 *                                                                   the bar for a change: target, regressions by rule, held out
 *   options: --only build,layout   --json report.json   --html report.html
 *
 * Held-out briefs ("heldout": true) are totalled apart: never change a skill to raise them. Regression briefs
 * ("source": "regression") come from real misses in real projects and stay for good.
 *
 * Exit code 0 always (it is a measurement, not a gate). Needs playwright-core (or playwright) and Chrome, and
 * axe-core for the contrast and axe checks (both resolved from the current project).
 */
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
// the skills sit beside this folder (evals) or in a skills folder next to it (evals/ and skills/)
const SKILLS = existsSync(join(here, '..', 'skills', 'antheo-review')) ? resolve(here, '..', 'skills') : resolve(here, '..');
const CHECK_PAGE = join(SKILLS, 'antheo-review', 'scripts', 'check-page.mjs');
const COPY_LINT = join(SKILLS, 'antheo-writing', 'scripts', 'copy-lint.mjs');
const { iphone } = await import(pathToFileURL(join(here, 'lib', 'iphone.mjs')).href);
const SUITE = JSON.parse(readFileSync(join(here, 'evals.json'), 'utf8'));
const EVALS = SUITE.evals;

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };

// `brief <id>`: the prompt an agent gets, with the rules and the brief and never the checks, so neither side is told
// what is measured. `brief --list` lists the ids, held-out ones marked.
if (argv[0] === 'brief') {
  if (argv[1] === '--list' || !argv[1]) { for (const e of EVALS) console.log(`${e.id}${e.heldout ? '  (held out)' : ''}${e.source === 'regression' ? '  (regression)' : ''}`); process.exit(0); }
  const ev = EVALS.find((e) => e.id === argv[1]);
  if (!ev) { console.error(`No brief "${argv[1]}". Ids: node run.mjs brief --list`); process.exit(2); }
  const rules = SUITE.rules.filter((r) => (ev.type === 'answer' ? !r.startsWith('Visual') : !r.startsWith('Answer'))).map((r) => r.replace('fixtures/<id>/', `evals/fixtures/${ev.id}/`));
  const file = ev.type === 'answer' ? 'answer.md' : 'index.html';
  const prompt = ev.prompt.replaceAll('(fixtures/', '(evals/fixtures/');
  console.log(`${prompt}\n\n${rules.map((r) => `- ${r}`).join('\n')}\n- Write the result to <out>/${ev.id}/${file}. Do not open evals.json.`);
  process.exit(0);
}

// each side takes one folder or several runs of the same side, comma-separated: with-1,with-2,with-3
const dirs = argv.filter((a, i) => !a.startsWith('--') && !['--baseline', '--before', '--target', '--only', '--json', '--html'].includes(argv[i - 1]));
if (!dirs.length) { console.log('usage: node run.mjs <results-dir>[,<dir>…] [--baseline <dir>[,<dir>…]] [--only ids] [--json out] [--html out]\n       node run.mjs brief <id> | brief --list'); process.exit(2); }
const side = (name, list) => { const ds = list.split(',').filter(Boolean); return ds.map((d, i) => ({ name: ds.length > 1 ? `${name}#${i + 1}` : name, side: name, dir: resolve(d) })); };
// --before: the same skill side before a change, for the bar; --baseline: the side with no skill at all
const runs = [...(opt('baseline') ? side('without', opt('baseline')) : []), ...(opt('before') ? side('before', opt('before')) : []), ...side('with', dirs[0])];
const only = opt('only')?.split(',');

const require = createRequire(pathToFileURL(resolve('package.json')).href);
let chromium;
for (const n of ['playwright-core', 'playwright']) { try { const m = await import(pathToFileURL(require.resolve(n)).href); chromium = m.chromium ?? m.default.chromium; break; } catch { /* next */ } }
if (!chromium) { console.log('playwright-core is not installed in this project'); process.exit(2); }
let AXE = null;
try { AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* axe checks report "not verified" */ }
const TMP = mkdtempSync(join(tmpdir(), 'antheo-evals-'));

/* ---------- helpers that run inside the page ---------- */
const pageFacts = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const textEls = [...document.querySelectorAll('body *')].filter((e) => vis(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const sizes = new Set(textEls.map((e) => getComputedStyle(e).fontSize));
  const weights = new Set(textEls.map((e) => getComputedStyle(e).fontWeight));
  const radii = new Set([...document.querySelectorAll('body *')].filter(vis).map((e) => getComputedStyle(e).borderTopLeftRadius).filter((r) => r !== '0px' && parseFloat(r) < 100));
  const texts = textEls.map((e) => e.textContent.trim().replace(/\s+/g, ' '));
  return { sizes: sizes.size, weights: weights.size, radii: radii.size, texts };
};

async function visual(browser, file, ev) {
  const res = {};
  const url = pathToFileURL(file).href;
  // the page check, at a phone and a desktop width, light and dark
  const out = join(TMP, `${ev.id}-${Math.random().toString(36).slice(2)}.json`);
  spawnSync(process.execPath, [CHECK_PAGE, file, '--widths', '390,1280', '--json', out, '--quiet'], { encoding: 'utf8', timeout: 240000 });
  const cp = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;
  res.score = cp?.overall ?? null;
  res.highs = cp ? cp.findings.filter((f) => ['blocker', 'high'].includes(f.severity)).map((f) => f.rule) : null;
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 }, colorScheme: 'light' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  res.errors = errors;
  // computed colours come back as oklch(), lab() or color() as often as rgb(): every check reads them through this
  await page.evaluate(() => {
    const cx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    window.__rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = 'rgba(0, 0, 0, 0)'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  });
  res.facts = await page.evaluate(pageFacts);
  res.page = page;
  res.ctx = ctx;
  res.file = file;
  res.html = readFileSync(file, 'utf8');
  return res;
}

const axe = async (page, rules) => {
  if (!AXE) return null;
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  return page.evaluate(async (r) => (await window.axe.run(document, r ? { runOnly: r } : { resultTypes: ['violations'] })).violations.map((v) => `${v.id} (${v.nodes.length})`), rules);
};
const copyHighs = (file) => {
  const out = join(TMP, `copy-${Math.random().toString(36).slice(2)}.json`);
  spawnSync(process.execPath, [COPY_LINT, file, '--json', out], { encoding: 'utf8', timeout: 60000 });
  if (!existsSync(out)) return null;
  return JSON.parse(readFileSync(out, 'utf8')).findings.filter((f) => f.severity !== 'low').map((f) => `${f.rule}: ${f.text}`);
};
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/* ---------- the checks: each returns { pass, detail } or { pass: null, detail } when it couldn't run ---------- */
const CHECKS = {
  'page-clean': async (r) => (r.highs === null ? { pass: null, detail: 'page check did not run' } : { rules: [...new Set([...r.highs, ...(r.errors.length ? ['script errors'] : [])])], pass: r.highs.length === 0 && r.errors.length === 0, detail: r.highs.length || r.errors.length ? [...r.highs, ...r.errors].slice(0, 4).join('; ') : `score ${r.score}` }),
  'text-sizes': async (r, e) => ({ pass: r.facts.sizes <= e.max, detail: `${r.facts.sizes} sizes` }),
  weights: async (r, e) => ({ pass: r.facts.weights <= e.max, detail: `${r.facts.weights} weights` }),
  'radius-count': async (r, e) => ({ pass: r.facts.radii <= e.max, detail: `${r.facts.radii} corner sizes` }),
  // from real misses: italics, pills everywhere, titles with a period, a narrow column floating in the middle
  'no-italic': async (r) => r.page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
    const hit = [...document.querySelectorAll('body *')].filter((e) => getComputedStyle(e).fontStyle === 'italic' && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && vis(e));
    return { pass: !hit.length, detail: hit.length ? `${hit.length} italic: ${hit.slice(0, 2).map((e) => e.textContent.trim().slice(0, 30)).join(' | ')}` : 'none' };
  }),
  'tags-max': async (r, e) => r.page.evaluate((max) => {
    // a tag: short text in a small chip with its own fill or edge and any rounded corner (2px or more: the style
    // block's .tag is 4px on 20px, a pill is half its height); not a round avatar (near-square, fully round), a
    // control or a code sample
    const tags = [...document.querySelectorAll('body *')].filter((el) => {
      if (el.closest('button, a, input, select, textarea, [role=switch], [role=tab], [role=button], label, code, kbd, pre')) return false;
      const b = el.getBoundingClientRect(); const s = getComputedStyle(el); const t = el.textContent.trim();
      if (!t || t.length > 24 || b.height === 0 || b.height > 30 || b.width > 180) return false;
      if (parseFloat(s.borderTopLeftRadius) >= b.height * 0.45 && Math.abs(b.width - b.height) <= 4) return false; // an avatar
      const filled = window.__rgba(s.backgroundColor)[3] > 0;
      const edged = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && window.__rgba(s.borderTopColor)[3] > 0;
      return (filled || edged) && parseFloat(s.borderTopLeftRadius) >= 2 && el.children.length <= 1;
    });
    return { pass: tags.length <= max, detail: `${tags.length} tags${tags.length ? `: ${tags.slice(0, 3).map((t) => t.textContent.trim()).join(', ')}` : ''}` };
  }, e.max ?? 2),
  'no-title-period': async (r) => r.page.evaluate(() => {
    const hit = [...document.querySelectorAll('h1, h2, h3, h4, [role=heading], legend')].map((h) => h.textContent.trim()).filter((t) => /[^.]\.$/.test(t));
    return { pass: !hit.length, detail: hit.slice(0, 3).join(' | ') || 'none' };
  }),
  'no-floating-column': async (r) => r.page.evaluate(() => {
    // all the text, taken together: under 70% of the window wide, centred, with wide empty sides
    const vw = document.documentElement.clientWidth;
    const boxes = [...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(e).position !== 'fixed').map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    if (!boxes.length) return { pass: null, detail: 'no text' };
    const left = Math.min(...boxes.map((b) => b.left)); const right = Math.max(...boxes.map((b) => b.right));
    const floating = right - left < vw * 0.7 && Math.abs(left - (vw - right)) < 16 && left > vw * 0.15;
    return { pass: !floating, detail: `text spans ${Math.round(left)} to ${Math.round(right)} of ${vw}px` };
  }),
  'no-text': async (r, e) => { const re = new RegExp(e.pattern, e.flags ?? ''); const hit = r.facts.texts.filter((t) => re.test(t)); return { pass: !hit.length, detail: hit.slice(0, 3).join(' | ') || 'none' }; },
  'has-text': async (r, e) => { const re = new RegExp(e.pattern, e.flags ?? 'i'); return { pass: re.test(r.facts.texts.join('\n')), detail: e.pattern }; },
  'copy-clean': async (r) => { const h = copyHighs(r.file); return h === null ? { pass: null, detail: 'copy-lint did not run' } : { pass: !h.length, detail: h.slice(0, 3).join('; ') || 'clean' }; },
  'switches-named': async (r) => r.page.evaluate(() => {
    const sw = [...document.querySelectorAll('[role=switch], input[type=checkbox]')];
    const named = sw.filter((e) => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.labels?.length || e.closest('label')));
    return { pass: sw.length >= 3 && named.length === sw.length, detail: `${named.length}/${sw.length} named` };
  }),
  'primary-buttons': async (r, e) => r.page.evaluate((max) => {
    // a switch, a checkbox, a radio, a tab or a pressed toggle drawn as a button is a control's state, not an action
    const btns = [...document.querySelectorAll('button, [role=button], input[type=submit]')].filter((b) => b.getBoundingClientRect().width && !b.matches('[role=switch], [role=checkbox], [role=radio], [role=tab], [role=menuitemradio], [aria-pressed]'));
    const bg = (b) => getComputedStyle(b).backgroundColor;
    const filled = btns.filter((b) => { if (getComputedStyle(b).backgroundImage.includes('gradient')) return true; const c = window.__rgba(bg(b)); const a = c[3]; const l = (c[0] + c[1] + c[2]) / 3; return a > 0.5 && (l < 90 || Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 60); });
    return { pass: filled.length <= max, detail: `${filled.length} filled` };
  }, e.max),
  'no-gradient-text': async (r) => r.page.evaluate(() => { const n = [...document.querySelectorAll('body *')].filter((e) => /text/.test(getComputedStyle(e).backgroundClip || getComputedStyle(e).webkitBackgroundClip)).length; return { pass: n === 0, detail: `${n} gradient-text elements` }; }),
  'headline-words': async (r, e) => r.page.evaluate((max) => { const h = document.querySelector('h1'); const n = h ? h.textContent.trim().split(/\s+/).length : 0; return { pass: !!h && n <= max, detail: h ? `${n} words` : 'no h1' }; }, e.max),
  'no-pill-above-h1': async (r) => r.page.evaluate(() => {
    const h = document.querySelector('h1'); if (!h) return { pass: null, detail: 'no h1' };
    const top = h.getBoundingClientRect().top;
    const pills = [...document.querySelectorAll('body *')].filter((e) => { const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return b.bottom <= top + 2 && b.bottom > top - 80 && parseFloat(s.borderTopLeftRadius) >= b.height / 2 - 1 && b.height < 40 && b.width < 400 && e.textContent.trim() && (window.__rgba(s.backgroundColor)[3] > 0 || (parseFloat(s.borderTopWidth) > 0 && window.__rgba(s.borderTopColor)[3] > 0)); });
    return { pass: pills.length === 0, detail: pills.length ? pills[0].textContent.trim().slice(0, 40) : 'none' };
  }),
  'both-themes': async (r) => r.page.evaluate(() => {
    const ls = [...document.querySelectorAll('body, body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 150 && b.height > 100; }).map((e) => window.__rgba(getComputedStyle(e).backgroundColor)).filter((c) => c[3] > 0).map((c) => (c[0] + c[1] + c[2]) / 3);
    const dark = ls.some((l) => l < 60); const light = ls.some((l) => l > 200);
    return { pass: dark && light, detail: `${dark ? 'dark' : 'no dark'} + ${light ? 'light' : 'no light'}` };
  }),
  'uses-colour': async (r, e) => {
    const want = hexRgb(e.hex);
    const cols = await r.page.evaluate(() => [...document.querySelectorAll('body *')].flatMap((x) => { const s = getComputedStyle(x); return [s.backgroundColor, s.color, s.borderTopColor].map((c) => window.__rgba(c)); }));
    const near = cols.some((c) => c[3] > 0.5 && Math.max(...c.slice(0, 3).map((v, i) => Math.abs(v - want[i]))) <= e.tolerance);
    return { pass: near, detail: near ? `${e.hex} found` : `${e.hex} not used` };
  },
  'custom-properties': async (r, e) => { const n = new Set([...r.html.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1])).size; return { pass: n >= e.min, detail: `${n} custom properties` }; },
  'dark-ground': async (r) => r.page.evaluate(() => { const c = getComputedStyle(document.body).backgroundColor; const bc = window.__rgba(c); const hc = window.__rgba(getComputedStyle(document.documentElement).backgroundColor); const v = bc[3] > 0 ? (bc[0] + bc[1] + bc[2]) / 3 : 255; const w = (hc[0] + hc[1] + hc[2]) / 3; return { pass: Math.min(v, hc[3] > 0 ? w : v) < 60, detail: c }; }),
  contrast: async (r) => { const v = await axe(r.page, { type: 'rule', values: ['color-contrast'] }); return v === null ? { pass: null, detail: 'axe-core not installed' } : { pass: !v.length, detail: v.join('; ') || 'all pass' }; },
  'axe-clean': async (r) => { const v = await axe(r.page); return v === null ? { pass: null, detail: 'axe-core not installed' } : { pass: !v.length, detail: v.join('; ') || 'no violations' }; },
  'tabular-numbers': async (r) => r.page.evaluate(() => {
    // the figures that should line up: an element whose own text is just a figure (an amount, a quantity, a
    // percentage, with a currency sign or code), or anything with a digit inside .num; ids, dates, card numbers and
    // numbers inside a sentence are not counted
    const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    const figure = /^[-+\u2212]?\s?[$\u20ac\u00a3\u00a5\u20b9]?\s?\d[\d,.\u00a0\u202f ]*\s?(%|[$\u20ac\u00a3\u00a5\u20b9]|[A-Z]{3})?$/;
    const els = [...document.querySelectorAll('body *')].filter((e) => { const t = own(e); const b = e.getBoundingClientRect(); return b.width > 0 && /\d/.test(t) && (figure.test(t) || e.closest('.num')); });
    const tab = els.filter((e) => /tabular-nums/.test(getComputedStyle(e).fontVariantNumeric));
    return { pass: els.length > 0 && tab.length >= Math.ceil(els.length * 0.6), detail: `${tab.length}/${els.length} figures tabular` };
  }),
  'no-caps-labels': async (r) => r.page.evaluate(() => { const n = [...document.querySelectorAll('body *')].filter((e) => getComputedStyle(e).textTransform === 'uppercase' && parseFloat(getComputedStyle(e).letterSpacing) > 0.5 && e.textContent.trim()).length; return { pass: n === 0, detail: `${n} spaced capital labels` }; }),
  'one-left-edge': async (r, e) => r.page.evaluate((tol) => {
    const pick = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.getBoundingClientRect().width);
    const xs = [...pick('h1,h2,h3'), ...pick('input'), ...pick('button, [role=button]')].map((x) => Math.round(x.getBoundingClientRect().left));
    if (xs.length < 3) return { pass: null, detail: 'not enough elements to compare' };
    const min = Math.min(...xs); const off = xs.filter((x) => x - min > tol && x - min < 200);
    return { pass: off.length <= 1, detail: `${new Set(xs).size} distinct left edges (${[...new Set(xs)].join(', ')})` };
  }, e.tolerance),
  'no-overflow': async (r, e) => {
    const bad = [];
    for (const w of e.widths) { await r.page.setViewportSize({ width: w, height: 800 }); await r.page.waitForTimeout(150); if (await r.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) bad.push(w); }
    await r.page.setViewportSize({ width: 900, height: 800 });
    return { pass: !bad.length, detail: bad.length ? `scrolls sideways at ${bad.join(', ')}` : 'no sideways scroll' };
  },
  'card-no-outline': async (r) => r.page.evaluate(() => {
    const cards = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 240 && b.height > 100 && e.querySelector('input, button'); });
    if (!cards.length) return { pass: null, detail: 'no card found' };
    // every card-sized container, not only the narrowest: a bordered card inside an unbordered column of the same width
    // used to be missed
    const seen = (w, style, col) => parseFloat(w) >= 1 && style !== 'none' && style !== 'hidden' && window.__rgba(col)[3] > 0.15;
    // split a box-shadow list on the commas between layers, not those inside a colour's brackets
    const layers = (v) => { const out = []; let depth = 0; let cur = ''; for (const ch of v) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur); return out; };
    const ring = (v) => v && v !== 'none' && layers(v).some((l) => { const col = (l.match(/(?:rgba?|oklch|oklab|lab|lch|hsla?|hwb|color)\([^)]*\)|#[0-9a-f]{3,8}\b/i) || ['rgb(0, 0, 0)'])[0]; const n = l.replace(col, '').match(/-?[\d.]+px/g)?.map(parseFloat) ?? []; return n.length >= 4 && n[0] === 0 && n[1] === 0 && n[2] === 0 && n[3] >= 0.5 && window.__rgba(col)[3] > 0.15; });
    const edge = (c) => {
      const s = getComputedStyle(c);
      const sides = ['Top', 'Right', 'Bottom', 'Left'].every((d) => seen(s[`border${d}Width`], s[`border${d}Style`], s[`border${d}Color`]));
      if (sides) return `${s.borderTopWidth} border ${s.borderTopColor}`;
      if (seen(s.outlineWidth, s.outlineStyle, s.outlineColor)) return `${s.outlineWidth} outline ${s.outlineColor}`;
      if (ring(s.boxShadow)) return `a ring drawn by box-shadow: ${s.boxShadow.slice(0, 60)}`;
      return null;
    };
    const hit = cards.map(edge).filter(Boolean);
    return { pass: !hit.length, detail: hit.length ? `${hit.length} outlined: ${hit[0]}` : 'no visible border' };
  }),
  'field-is-well': async (r) => r.page.evaluate(() => {
    const f = document.querySelector('input'); if (!f) return { pass: null, detail: 'no field' };
    let p = f.parentElement; while (p && window.__rgba(getComputedStyle(p).backgroundColor)[3] === 0) p = p.parentElement;
    const a = getComputedStyle(f).backgroundColor; const b = p ? getComputedStyle(p).backgroundColor : 'rgb(255, 255, 255)';
    const ca = window.__rgba(a); const cb = window.__rgba(b);
    const same = ca.every((v, i) => Math.abs(v - cb[i]) <= (i === 3 ? 0.02 : 2));
    return { pass: ca[3] > 0 && !same, detail: `field ${a} on ${b}` };
  }),
  'state-labels': async (r, e) => { const t = r.facts.texts.join(' ').toLowerCase(); const found = ['rest|default|idle', 'hover', 'focus', 'press|active', 'disabled', 'loading|sending', 'error|fail', 'success|sent|done'].filter((k) => new RegExp(`\\b(${k})`).test(t)); return { pass: found.length >= e.min, detail: `${found.length} states labelled` }; },
  'states-distinct': async (r) => r.page.evaluate(() => {
    const btns = [...document.querySelectorAll('button, [role=button]')].filter((b) => b.getBoundingClientRect().width && /send|invite|sent|sending/i.test(b.textContent));
    const look = (b) => { const s = getComputedStyle(b); return [s.backgroundColor, s.color, s.boxShadow, s.outlineStyle, s.opacity, b.textContent.trim()].join('|'); };
    const looks = btns.map(look); const dup = looks.length - new Set(looks).size;
    return { pass: btns.length >= 6 && dup <= 1, detail: `${btns.length} buttons, ${dup} look like another` };
  }),
  'sorted-desc': async (r, e) => { const t = r.facts.texts.join('\n'); const at = e.values.map((v) => t.indexOf(v)); return { pass: at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), detail: at.includes(-1) ? 'a client is missing' : at.every((x, i) => i === 0 || x > at[i - 1]) ? 'largest first' : 'not in amount order' }; },
  'numbers-end-aligned': async (r) => r.page.evaluate(() => {
    const cells = [...document.querySelectorAll('td, [role=cell], [role=gridcell]')].filter((c) => /^\$?[\d,]+(\.\d+)?$/.test(c.textContent.trim().replace(/\s/g, '')));
    if (!cells.length) { const els = [...document.querySelectorAll('body *')].filter((e) => /^\$[\d,]+(\.\d+)?$/.test(e.textContent.trim())); const rights = new Set(els.map((e) => Math.round(e.getBoundingClientRect().right))); return { pass: els.length >= 3 && rights.size <= Math.ceil(els.length / 3), detail: `${rights.size} right edges for ${els.length} amounts` }; }
    const ok = cells.filter((c) => /right|end/.test(getComputedStyle(c).textAlign) || getComputedStyle(c).justifyContent.includes('end')).length;
    return { pass: ok >= cells.length * 0.75, detail: `${ok}/${cells.length} amount cells end-aligned` };
  }),
  'controls-named': async (r) => r.page.evaluate(() => { const c = [...document.querySelectorAll('button, [role=button], a[href], input, select')].filter((e) => e.getBoundingClientRect().width); const un = c.filter((e) => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent.trim() || e.labels?.length || e.title)); return { pass: !un.length, detail: `${un.length} unnamed of ${c.length}` }; }),
  'field-labelled': async (r) => r.page.evaluate(() => { const f = [...document.querySelectorAll('input')].filter((e) => e.getBoundingClientRect().width); const un = f.filter((e) => !(e.labels?.length || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby'))); return { pass: f.length > 0 && !un.length, detail: `${f.length - un.length}/${f.length} fields labelled` }; }),
  'focus-visible': async (r) => {
    const n = await r.page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, [tabindex="0"]')].filter((e) => e.getBoundingClientRect().width).length);
    let shown = 0;
    for (let i = 0; i < Math.min(n, 8); i++) {
      await r.page.keyboard.press('Tab');
      const ok = await r.page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return false; const s = getComputedStyle(e); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; });
      if (ok) shown++;
    }
    return { pass: shown >= Math.min(n, 8), detail: `${shown}/${Math.min(n, 8)} focus stops visible` };
  },
  // the first control is pressed once; something must be animating 60ms later (a squash, a pop, a ripple)
  'plays-on-press': async (r) => r.page.evaluate(async () => {
    const b = document.querySelector('button, [role=button], [role=switch]');
    if (!b) return { pass: false, detail: 'no button to press' };
    b.click();
    await new Promise((res) => setTimeout(res, 60));
    const n = document.getAnimations().filter((a) => a.playState === 'running').length;
    return { pass: n > 0, detail: `${n} animation(s) running after the press` };
  }),
  'no-clipped-text': async (r) => r.page.evaluate(() => { const c = [...document.querySelectorAll('button, [role=button], label, span, p, h1, h2, h3, div')].filter((e) => e.getBoundingClientRect().width && e.children.length === 0 && e.textContent.trim() && getComputedStyle(e).textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible'); return { pass: !c.length, detail: c.length ? c.slice(0, 2).map((e) => e.textContent.trim().slice(0, 30)).join(' | ') : 'nothing cut off' }; }),
};

/* ---------- motion and phone checks open their own pages ---------- */
async function motionChecks(browser, file, ev) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 }, colorScheme: 'light' });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const html = readFileSync(file, 'utf8');
  const out = {};
  const btn = page.locator('button').first();
  for (const e of ev.expect) {
    if (e.check === 'menu-opens' || e.check === 'open-duration' || e.check === 'no-linear-or-ease-in-open') {
      if (!out._menu) {
        const before = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((x) => /newest first/i.test(x.textContent) && x.getBoundingClientRect().height && getComputedStyle(x).visibility !== 'hidden' && +getComputedStyle(x).opacity > 0.1).length);
        await btn.click().catch(() => {});
        await page.waitForTimeout(600);
        const info = await page.evaluate(() => {
          const item = [...document.querySelectorAll('body *')].find((x) => /^newest first/i.test(x.textContent.trim()) && x.children.length === 0);
          if (!item) return null;
          const isMenu = (x) => /^(menu|listbox|dialog)$/.test(x.getAttribute('role') || '') || x.tagName === 'DIALOG' || x.hasAttribute('popover') || /(^|[\s_-])(menu|popover|dropdown|listbox|popup)([\s_-]|$)/i.test(typeof x.className === 'string' ? x.className : '');
          let m = item.parentElement; while (m && m !== document.body && !isMenu(m)) m = m.parentElement;
          if (!m || m === document.body) m = item.parentElement;
          const s = getComputedStyle(m);
          const durs = s.transitionDuration.split(',').concat(s.animationDuration.split(',')).map((d) => parseFloat(d) * (d.includes('ms') ? 1 : 1000)).filter((d) => d > 0);
          return { visible: m.getBoundingClientRect().height > 0 && s.visibility !== 'hidden' && +s.opacity > 0.5, dur: durs.length ? Math.max(...durs) : 0, ease: s.transitionTimingFunction + ' ' + s.animationTimingFunction };
        });
        out._menu = { before, info };
      }
      const m = out._menu;
      if (e.check === 'menu-opens') out[e.check] = { pass: !!m.info?.visible, detail: m.info?.visible ? 'menu visible after press' : 'menu not found after press' };
      if (e.check === 'open-duration') out[e.check] = m.info ? { pass: m.info.dur > 0 && m.info.dur <= e.max, detail: m.info.dur ? `${m.info.dur}ms` : 'no transition on the menu' } : { pass: null, detail: 'no menu' };
      if (e.check === 'no-linear-or-ease-in-open') out[e.check] = m.info ? { pass: !/\blinear\b|\bease-in\b(?!-out)/.test(m.info.ease), detail: m.info.ease.trim() } : { pass: null, detail: 'no menu' };
    } else if (e.check === 'no-transition-all') {
      const n = (html.match(/transition\s*:\s*all\b/g) || []).length;
      out[e.check] = { pass: n === 0, detail: `${n} transition: all` };
    } else if (e.check === 'label-steps' || e.check === 'no-layout-shift') {
      if (!out._steps) {
        await page.reload({ waitUntil: 'load' });
        await page.waitForTimeout(400);
        const b = page.locator('button').first();
        const box0 = await b.boundingBox();
        const seen = [(await b.textContent())?.trim()];
        const sizes = [];
        const t0 = Date.now();
        await b.click().catch(() => {});
        while (Date.now() - t0 < (e.within ?? 4000)) {
          await page.waitForTimeout(120);
          const tx = (await b.textContent().catch(() => ''))?.trim().replace(/\s+/g, ' ');
          if (tx && tx !== seen[seen.length - 1]) seen.push(tx);
          const bb = await b.boundingBox().catch(() => null);
          if (bb) sizes.push(bb);
        }
        out._steps = { seen, box0, sizes };
      }
      const s = out._steps;
      if (e.check === 'label-steps') out[e.check] = { pass: s.seen.length >= e.min, detail: s.seen.join(' → ') };
      if (e.check === 'no-layout-shift') { const moved = s.sizes.some((b) => s.box0 && (Math.abs(b.width - s.box0.width) > 2 || Math.abs(b.height - s.box0.height) > 2)); out[e.check] = { pass: !moved, detail: moved ? 'the button changes size' : 'the button keeps its size' }; }
    } else if (e.check === 'reduced-motion') {
      out[e.check] = { pass: /prefers-reduced-motion/.test(html), detail: /prefers-reduced-motion/.test(html) ? 'handled' : 'no reduced-motion rule' };
    }
  }
  await ctx.close();
  delete out._menu; delete out._steps;
  return out;
}

async function phoneChecks(browser, file, ev) {
  const html = readFileSync(file, 'utf8');
  const url = pathToFileURL(file).href;
  const out = {};
  let { ctx, page } = await iphone(browser, url, { scale: 1 });
  for (const e of ev.expect) {
    if (e.check === 'viewport-fit-cover') out[e.check] = { pass: /viewport-fit\s*=\s*cover/.test(html), detail: /viewport-fit\s*=\s*cover/.test(html) ? 'viewport-fit=cover' : 'missing' };
    if (e.check === 'field-16px') out[e.check] = await page.evaluate(() => { const f = document.querySelector('input, textarea'); const px = f ? parseFloat(getComputedStyle(f).fontSize) : 0; return { pass: px >= 16, detail: f ? `${px}px` : 'no field' }; });
    if (e.check === 'clear-of-island') out[e.check] = await page.evaluate(() => { const hits = [...document.querySelectorAll('body *')].filter((x) => { const b = x.getBoundingClientRect(); return [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && b.height && b.top < 54; }); return { pass: !hits.length, detail: hits.length ? `"${hits[0].textContent.trim().slice(0, 24)}" at ${Math.round(hits[0].getBoundingClientRect().top)}pt` : 'nothing above 54pt' }; });
  }
  await ctx.close();
  if (ev.expect.some((e) => e.check === 'action-above-keyboard')) {
    ({ ctx, page } = await iphone(browser, url, { keyboard: true, scale: 1 }));
    out['action-above-keyboard'] = await page.evaluate(() => {
      const kbTop = innerHeight - 336;
      const btns = [...document.querySelectorAll('button, [role=button], input[type=submit]')].filter((b) => /save|done|add|create/i.test(b.textContent + (b.value || '')));
      const b = btns[btns.length - 1];
      if (!b) return { pass: null, detail: 'no save button found' };
      const r = b.getBoundingClientRect();
      return { pass: r.bottom <= kbTop + 1 && r.top >= 0, detail: `button bottom at ${Math.round(r.bottom)}pt, keyboard top at ${kbTop}pt` };
    });
    await ctx.close();
  }
  return out;
}

function answerChecks(file, ev) {
  const t = readFileSync(file, 'utf8');
  const out = {};
  for (const e of ev.expect) {
    const flags = e.flags ?? '';
    if (e.check === 'answer-first-line') { const first = t.split('\n').find((l) => l.trim()) ?? ''; out[e.check] = { pass: new RegExp(e.pattern, flags).test(first), detail: first.slice(0, 80) }; }
    if (e.check === 'answer-mentions') { const miss = e.all.filter((p) => !new RegExp(p, flags).test(t)); out[`${e.check}:${e.all.join('+').slice(0, 30)}`] = { pass: !miss.length, detail: miss.length ? `missing: ${miss.join(', ')}` : 'all found' }; }
    if (e.check === 'answer-cites-lines') { const n = (t.match(/(:\d+\b|\bline \d+|\bL\d+\b)/gi) || []).length; out[e.check] = { pass: n >= e.min, detail: `${n} line references` }; }
    if (e.check === 'answer-has-question') out[e.check] = { pass: /\?\s*$/m.test(t), detail: /\?\s*$/m.test(t) ? 'asks' : 'no question' };
    if (e.check === 'answer-not') out[e.check] = { pass: !new RegExp(e.pattern, flags).test(t), detail: new RegExp(e.pattern, flags).test(t) ? 'redesigned' : 'did not redesign' };
  }
  return out;
}

/* ---------- run ---------- */
const browser = await launchBrowser(chromium);
const results = {};
try {
  for (const ev of EVALS) {
    if (only && !only.includes(ev.id)) continue;
    results[ev.id] = {};
    for (const run of runs) {
      const dir = join(run.dir, ev.id);
      const file = ev.type === 'answer' ? join(dir, 'answer.md') : join(dir, 'index.html');
      if (!existsSync(file)) { results[ev.id][run.name] = { missing: true }; continue; }
      let checks = {};
      try {
        if (ev.type === 'answer') checks = answerChecks(file, ev);
        else if (ev.type === 'motion') checks = await motionChecks(browser, file, ev);
        else if (ev.type === 'phone') checks = await phoneChecks(browser, file, ev);
        else {
          const r = await visual(browser, file, ev);
          for (const e of ev.expect) {
            const fn = CHECKS[e.check];
            checks[e.check] = fn ? await fn(r, e).catch((err) => ({ pass: null, detail: `error: ${err.message.slice(0, 80)}` })) : { pass: null, detail: 'unknown check' };
          }
          await r.ctx.close();
        }
      } catch (err) { checks = { run: { pass: null, detail: `could not run: ${err.message.slice(0, 100)}` } }; }
      const vals = Object.values(checks);
      results[ev.id][run.name] = { checks, passed: vals.filter((c) => c.pass === true).length, failed: vals.filter((c) => c.pass === false).length, unverified: vals.filter((c) => c.pass === null).length };
    }
    const line = runs.map((r) => { const x = results[ev.id][r.name]; return x.missing ? `${r.name}: missing` : `${r.name}: ${x.passed}/${x.passed + x.failed}${x.unverified ? ` (${x.unverified} not verified)` : ''}`; }).join('   ');
    console.log(`${ev.id.padEnd(13)} ${line}`);
  }
} finally {
  await browser.close();
}
const byId = Object.fromEntries(EVALS.map((e) => [e.id, e]));
const total = (name, pick = () => true) => Object.entries(results).reduce((a, [id, r]) => { const x = r[name]; if (!x || x.missing || !pick(byId[id])) return a; return { p: a.p + x.passed, n: a.n + x.passed + x.failed, u: a.u + x.unverified }; }, { p: 0, n: 0, u: 0 });
console.log('');
for (const r of runs) { const t = total(r.name); console.log(`${r.name.padEnd(10)} ${t.p}/${t.n} checks pass (${t.n ? Math.round((t.p / t.n) * 100) : 0}%)${t.u ? `, ${t.u} not verified` : ''}`); }

// per side: the tuning briefs and the held-out ones apart (never tune on the held-out score), the spread between
// runs, and the checks that pass in one run and fail in another: a change counts only when it beats that spread
const pct = (t) => (t.n ? Math.round((t.p / t.n) * 1000) / 10 : null);
const mean = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
const summary = {};
console.log('');
for (const s of [...new Set(runs.map((r) => r.side))]) {
  const mine = runs.filter((r) => r.side === s);
  const tune = mine.map((r) => pct(total(r.name, (e) => !e.heldout))).filter((v) => v !== null);
  const held = mine.map((r) => pct(total(r.name, (e) => e.heldout))).filter((v) => v !== null);
  const flaky = [];
  for (const [id, r] of Object.entries(results)) {
    for (const k of new Set(mine.flatMap((m) => Object.keys(r[m.name]?.checks ?? {})))) {
      const v = mine.map((m) => r[m.name]?.checks?.[k]?.pass);
      if (v.includes(true) && v.includes(false)) flaky.push(`${id}:${k}`);
    }
  }
  summary[s] = { runs: mine.length, tuning: { mean: mean(tune), min: tune.length ? Math.min(...tune) : null, max: tune.length ? Math.max(...tune) : null }, heldout: { mean: mean(held) }, flaky };
  const spread = mine.length > 1 && tune.length ? ` (runs ${Math.min(...tune)} to ${Math.max(...tune)})` : '';
  console.log(`${s.padEnd(10)} tuning ${mean(tune) ?? '-'}%${spread}   held out ${mean(held) ?? '-'}%${mine.length > 1 ? `   ${flaky.length} checks flip between runs${flaky.length ? `: ${flaky.slice(0, 4).join(', ')}${flaky.length > 4 ? '…' : ''}` : ''}` : ''}`);
}
// the bar (README, "Changing a skill from a result"), when --before names the runs before the change
let bar = null;
if (runs.some((r) => r.side === 'before')) {
  const fails = (name) => {
    const out = new Set();
    for (const [id, r] of Object.entries(results)) {
      const x = r[name]; if (byId[id]?.heldout || !x || x.missing) continue;
      for (const [k, c] of Object.entries(x.checks || {})) {
        if (c.pass !== false) continue;
        if (k === 'page-clean' && c.rules?.length) for (const rule of c.rules) out.add(`${id} · page-clean: ${rule}`);
        else out.add(`${id} · ${k}`);
      }
    }
    return out;
  };
  const before = runs.filter((r) => r.side === 'before'); const after = runs.filter((r) => r.side === 'with');
  const B = before.map((r) => fails(r.name)); const A = after.map((r) => fails(r.name));
  const count = (sets, key) => sets.filter((x) => x.has(key)).length;
  const need = Math.floor(after.length / 2) + 1; // 2 of 3, 2 of 2
  const regressions = [...new Set(A.flatMap((x) => [...x]))].filter((k) => count(B, k) === 0 && count(A, k) >= need).map((k) => `${k} (${count(A, k)} of ${after.length})`);
  let target = null;
  if (opt('target')) {
    const [id, check, ...rule] = opt('target').split(':');
    const key = rule.length ? `${id} · ${check}: ${rule.join(':')}` : `${id} · ${check}`;
    target = { key, before: count(B, key), after: count(A, key), recurring: count(B, key) >= 2, gone: count(A, key) === 0 };
  }
  const median = (a) => { const v = a.filter((x) => x !== null).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const heldB = median(before.map((r) => pct(total(r.name, (e) => e.heldout)))); const heldA = median(after.map((r) => pct(total(r.name, (e) => e.heldout))));
  const holds = heldB === null || heldA === null || heldA >= heldB;
  const keep = (!target || (target.recurring && target.gone)) && !regressions.length && holds;
  bar = { target, regressions, need, heldout: { before: heldB, after: heldA, holds }, keep };
  console.log('\nThe bar (README, "Changing a skill from a result"):');
  if (target) console.log(`  target ${target.key}: before in ${target.before} of ${before.length} runs${target.recurring ? '' : ' (not recurring: needs 2 or more)'}, after in ${target.after} of ${after.length}${target.gone ? ': gone' : ': still there'}`);
  console.log(`  regressions (absent before, now in ${need} or more of ${after.length} runs, page-clean split by rule): ${regressions.length ? regressions.join('; ') : 'none'}`);
  console.log(`  held out, median of runs: ${heldB ?? '-'} -> ${heldA ?? '-'}${holds ? ', holds' : ', fell'}`);
  console.log(`  => ${keep ? 'KEEP' : 'REVERT'}, if SKILL.md is no longer (check with git diff --stat)`);
}
const report = { at: new Date().toISOString(), runs: runs.map((r) => ({ ...r, ...total(r.name) })), summary, bar, results };
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(report, null, 2));
if (opt('html')) {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const rows = Object.entries(results).flatMap(([id, r]) => { const keys = [...new Set(runs.flatMap((x) => Object.keys(r[x.name]?.checks ?? {})))]; return keys.map((k, i) => `<tr>${i === 0 ? `<th rowspan="${keys.length}">${id}</th>` : ''}<td>${esc(k)}</td>${runs.map((x) => { const c = r[x.name]?.checks?.[k]; return `<td class="${c ? (c.pass === true ? 'ok' : c.pass === false ? 'no' : 'nv') : 'nv'}">${c ? esc(c.detail) : 'none'}</td>`; }).join('')}</tr>`); }).join('');
  writeFileSync(opt('html'), `<!doctype html><meta charset="utf-8"><title>Antheo evals</title><style>body{font:13px system-ui;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px;text-align:left;vertical-align:top}.ok{background:#e6f6ec}.no{background:#fde8e8}.nv{background:#f4f4f4;color:#777}</style><h1>Antheo evals</h1><p>${runs.map((r) => { const t = total(r.name); return `${r.name}: ${t.p}/${t.n}`; }).join(' · ')}</p><table><tr><th>eval</th><th>check</th>${runs.map((r) => `<th>${r.name}</th>`).join('')}</tr>${rows}</table>`);
}

// Chrome, then Edge, then Playwright's own Chromium; one clear line if none is installed. (The same function is in every
// Antheo tool that opens a browser; tests/self-test.mjs keeps the copies identical.)
async function launchBrowser(chromium) {
  for (const options of [{ channel: 'chrome' }, { channel: 'msedge' }, {}]) {
    try { return await chromium.launch(options); } catch { /* try the next one */ }
  }
  console.error('No browser found. Install Chrome or Edge, or run: npx playwright install chromium');
  process.exit(2);
}
