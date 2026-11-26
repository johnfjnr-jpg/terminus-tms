#!/usr/bin/env node
// TIDY_1 view calibration (John, 2026-11-26): each claim's detector is made to
// FIRE by an injected fault, then the source is restored byte for byte.
//
//   node scripts/tidy-1/calibrate-view.mjs
//
// A verdict reads WHICH TEST failed, by name, never whether the run failed
// (Verification 9's clause): an injection that breaks the file or kills the
// run early is not a calibration of the claim. A SILENT injection is a claim
// with no detector (Verification 51) and is reported, not passed.
//
// The harness (Verification 44): snapshots every file it will touch, keyed by
// FULL PATH, and asserts each snapshot exists before the first injection;
// writes an in-flight marker and refuses to start over one; restores and
// compares the bytes after EVERY injection, stopping on a mismatch; and ends
// with a reverted run of every file it used, which must be green. Node, not a
// shell, so nothing word-splits.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = process.cwd()
const SCRATCH = join(ROOT, '.scratch', 'tidy-1-calibrate-view')
const MARKER = join(SCRATCH, 'IN-FLIGHT')
if (existsSync(MARKER)) {
  console.error(`refused: ${MARKER} exists, so a previous run did not finish its restore. Restore from ${SCRATCH} first.`)
  process.exit(3)
}

const NODE_VIEW = 'scripts/tests/tidy-1-view.test.mjs'
const LEAVE = 'scripts/tests/leave-guard.test.mjs'
const R_VIEW = 'src/__tests__/tidy-1-view.test.tsx'
const R_RESTORE = 'src/__tests__/term-restore.test.tsx'
const R_SEAM = 'src/__tests__/deal-seam.test.ts'

// [id, file, anchor, replacement, [[runner, testFile, test-name substring], ...]]
const CASES = [
  ['typeahead-order', 'src/lib/type-ahead.js', 'return [...starts, ...contains]', 'return [...contains, ...starts]',
    [['node', NODE_VIEW, 'CR1: names starting with the typed letters come first'], ['react', R_VIEW, 'typing filters: names starting']]],
  ['refusal-null', 'src/lib/country-regions.js', "if (typeof v !== 'string' || !isListedCountry(list, v)) {", 'if (false) {',
    [['node', NODE_VIEW, 'CR1: the PATCH refusal names an unlisted country']]],
  ['route-no-refusal', 'src/routes/opportunities.js', 'const refused = unlistedCountryRefusal(countries, payload)', 'const refused = null',
    [['node', NODE_VIEW, 'CR1: PATCH /opportunities/:id reads the table']]],
  ['no-region-fill', 'frontend-react/src/reference/ReferencePanel.tsx',
    'if (regionKey && region) { rows.setDraft(regionKey, region); filled.current[regionKey] = region }', '',
    [['react', R_VIEW, 'picking Singapore sets Region to APAC'], ['react', R_VIEW, 'commCountry sets commRegion']]],
  ['free-text-saved', 'frontend-react/src/field-row/editors.tsx', 'if (o) { pick(o); onRequestMove(1) }',
    'if (o) { pick(o); onRequestMove(1) } else { onChange(query) }',
    [['react', R_VIEW, 'only a listed country can be saved']]],
  ['escape-commits', 'frontend-react/src/field-row/editors.tsx',
    "if (e.key === 'Escape') { e.preventDefault(); setExpanded(false); onRequestClose(); return }",
    "if (e.key === 'Escape') { e.preventDefault(); const o = matches[active]; if (o) pick(o); return }",
    [['react', R_VIEW, 'Escape puts back what was there']]],
  ['unlisted-raw', 'frontend-react/src/field-row/editors.tsx', 'return field.unlisted ? field.unlisted(value) : value', 'return value',
    [['react', R_VIEW, 'a stored value not in the list reads "custom: <text>"']]],
  ['no-custom-term', 'src/lib/contract-duration.js', "if (s !== '' && !isOfferedTerm(terms, s))", 'if (false)',
    [['node', NODE_VIEW, 'CT: the dropdown offers TERMS'], ['react', R_VIEW, 'not in TERMS reads "custom: 30 months"']]],
  ['term-is-text', 'frontend-react/src/reference/descriptors.ts', "if (ctx.method === 'term_quote') {", 'if (false) {',
    [['react', R_VIEW, 'on Term pricing it is a TERMS dropdown']]],
  ['switch-ignores-door', 'frontend-react/src/reference/ReferencePanel.tsx',
    'disabled={pricing.disabled || pricing.busy || !canEdit}', 'disabled={pricing.disabled || pricing.busy}',
    [['react', R_VIEW, 'the switch is disabled when the panel says so']]],
  ['switch-row-moved', 'frontend-react/src/reference/ReferencePanel.tsx',
    "{pricing ? <PricingMethodRow pricing={pricing} canEdit={canEdit} /> : null}\n        {row('duration')}",
    "{row('duration')}\n        {pricing ? <PricingMethodRow pricing={pricing} canEdit={canEdit} /> : null}",
    [['react', R_VIEW, 'the switch row is the row directly above duration']]],
  ['region-first', 'frontend-react/src/reference/ReferencePanel.tsx',
    "['lead', 'commercial', 'technical', 'legal', 'country', 'region']", "['lead', 'commercial', 'technical', 'legal', 'region', 'country']",
    [['react', R_VIEW, 'Terminus Details reads Country then Region']]],
  ['region-hint-gone', 'frontend-react/src/reference/descriptors.ts', "{ text: 'Filled from Country. You can change it.' }", 'null',
    [['react', R_VIEW, 'picking Singapore sets Region to APAC']]],
  ['no-confirm', 'frontend-react/src/reference/pricingSwitch.ts',
    'if (!shell.isSourceDirty(hidden)) { void write(to); return }', 'void write(to); return',
    [['react', R_VIEW, 'to Custom over a dirty term quote']]],
  ['no-discard', 'frontend-react/src/reference/pricingSwitch.ts', '    shell.discardSource(hidden)\n', '',
    [['react', R_VIEW, 'to Custom over a dirty term quote'], ['react', R_VIEW, 'names the commercials source']]],
  ['wrong-tab-asked', 'frontend-react/src/reference/pricingSwitch.ts', 'const hidden = SOURCE_OF[from]', 'const hidden = SOURCE_OF[to]',
    [['react', R_VIEW, 'to Custom over a dirty term quote'], ['react', R_VIEW, 'a clean hidden tab asks nothing']]],
  ['tabs-not-hidden', 'frontend-react/src/term-quote/pricingTabs.ts', 'btn.hidden = !shown', 'btn.hidden = false',
    [['react', R_VIEW, 'Term pricing shows Term quote and hides the other']]],
  ['tab-not-renamed', 'frontend-react/src/term-quote/pricingTabs.ts', '    btn.textContent = PRICING_TAB_LABELS[m]\n', '',
    [['react', R_VIEW, 'labelled "Custom pricing"']]],
  ['open-hidden-tab-kept', 'frontend-react/src/term-quote/pricingTabs.ts',
    "(window as unknown as { switchOppTab?: (k: string) => void }).switchOppTab?.('reference')", 'void 0',
    [['react', R_VIEW, 'a hidden tab that was open hands the selection to Reference']]],
  ['arrows-walk-hidden', 'frontend/app.js', 'const btns = buttons().filter((b) => !b.hidden)', 'const btns = buttons()',
    [['node', NODE_VIEW, 'PM2: the shared tab strip']]],
  ['registry-drops-discard', 'frontend/app.js', "  if (typeof discard === 'function') dirtyDiscards.set(name, discard)\n  else dirtyDiscards.delete(name)\n", '',
    [['node', LEAVE, 'PM3 (TIDY_1): one source is asked by name']]],
  ['shell-drops-discard', 'frontend-react/src/shell-services.ts', 'fn(name, isDirty, discard)', 'fn(name, isDirty)',
    [['react', R_VIEW, 'registerDirtySource passes the discard through']]],
  ['tab-registers-no-discard', 'frontend-react/src/term-quote/TermQuoteTab.tsx',
    "shell.registerDirtySource('term_quote', () => editedRef.current, () => discardRef.current())",
    "shell.registerDirtySource('term_quote', () => editedRef.current)",
    [['react', R_RESTORE, 'PM3: the tab registers a discard that really discards']]],
  ['tab-discard-noop', 'frontend-react/src/term-quote/TermQuoteTab.tsx', '  discardRef.current = resetToSaved\n', '',
    [['react', R_RESTORE, 'its registered discard puts the saved quote back']]],
  ['seam-discard-noop', 'frontend-react/src/deal/seam.ts', 'const b = src.getBaseline(); if (b) src.populate(b)', 'void 0',
    [['react', R_SEAM, 'PM3: discardUnsaved puts the SAVED baseline back']]],
  ['strip-auto-fit', 'frontend/style.css', '  grid-template-columns: repeat(4, minmax(0, 1fr));\n  margin: 20px 0 4px;',
    '  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));\n  margin: 20px 0 4px;',
    [['node', NODE_VIEW, 'HD: the strip is four columns by default']]],
  ['no-pricing-figure', 'frontend/app.js', "    oppHeadlineFigure('Pricing', opp.pricing_label ?? null),\n", '',
    [['node', NODE_VIEW, 'HD: the detail route sends the Pricing figure']]],
  ['route-no-label', 'src/routes/opportunities.js', 'pricing_label: pricingLabelOf(headlinePayload),', 'pricing_label: null,',
    [['node', NODE_VIEW, 'HD: the detail route sends the Pricing figure']]],
  ['labels-swapped', 'src/lib/pricing-method.js', "{ term_quote: 'Term quote', commercials: 'Custom pricing' }", "{ term_quote: 'Term quote', commercials: 'Commercials' }",
    [['node', NODE_VIEW, 'PM1, PM2, HD: the switch and header say']]],
  ['seed-overwrites', 'supabase/migrations/20261126000004_country_regions_iso_seed.sql', 'on conflict do nothing;',
    'on conflict (country) do update set region = excluded.region;',
    [['node', NODE_VIEW, 'D: the seed never overwrites a row']]],
  ['seed-short', 'supabase/migrations/20261126000004_country_regions_iso_seed.sql', "  ('Egypt', 'Middle East'),  -- EG BORDERLINE\n", '',
    [['node', NODE_VIEW, 'D: the seed carries every ISO 3166-1 entry once']]],
  ['rollback-too-wide', 'supabase/rollbacks/20261126000004_country_regions_iso_seed.rollback.sql',
    'where updated_by is null\n  and (country, region) in (', 'where country in (',
    [['node', NODE_VIEW, 'D: the rollback removes only rows still exactly as D seeded them']]],
]

const FILES = [...new Set(CASES.map((c) => c[1]))]
const keyOf = (p) => p.replace(/\//g, '__')
mkdirSync(SCRATCH, { recursive: true })
const snap = new Map()
for (const f of FILES) {
  const bytes = readFileSync(join(ROOT, f))
  writeFileSync(join(SCRATCH, keyOf(f)), bytes)
  if (!existsSync(join(SCRATCH, keyOf(f))) || !readFileSync(join(SCRATCH, keyOf(f))).equals(bytes)) {
    console.error(`refused: the snapshot of ${f} did not write`); process.exit(3)
  }
  snap.set(f, bytes)
}
writeFileSync(MARKER, new Date().toISOString())

const run = (runner, file) => {
  const t0 = Date.now()
  if (runner === 'node') {
    const r = spawnSync('node', ['--test', file], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64e6 })
    const out = `${r.stdout}${r.stderr}`
    const failed = [...out.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1])
    return { code: r.status, failed, ms: Date.now() - t0, total: (out.match(/^ℹ tests (\d+)/m) ?? [])[1] }
  }
  const json = join(SCRATCH, 'vitest.json')
  rmSync(json, { force: true })
  const r = spawnSync('npx', ['vitest', 'run', file, '--reporter=json', `--outputFile=${json}`], { cwd: join(ROOT, 'frontend-react'), encoding: 'utf8', maxBuffer: 64e6 })
  if (!existsSync(json)) return { code: r.status, failed: [], ms: Date.now() - t0, total: null, broken: (r.stdout + r.stderr).slice(-400) }
  const rep = JSON.parse(readFileSync(json, 'utf8'))
  const tests = rep.testResults.flatMap((t) => t.assertionResults)
  return { code: r.status, failed: tests.filter((t) => t.status === 'failed').map((t) => t.fullName), ms: Date.now() - t0, total: tests.length,
    broken: rep.testResults.some((t) => t.status === 'failed' && !t.assertionResults.length) ? 'a file failed to load' : null }
}

const restore = (f) => {
  writeFileSync(join(ROOT, f), snap.get(f))
  if (!readFileSync(join(ROOT, f)).equals(snap.get(f))) throw new Error(`RESTORE MISMATCH on ${f}`)
}

const results = []
let stopped = null
try {
  for (const [id, file, anchor, replacement, expects] of CASES) {
    const src = snap.get(file).toString('utf8')
    const n = src.split(anchor).length - 1
    if (n !== 1) { stopped = `${id}: anchor occurs ${n} times in ${file}`; break }
    writeFileSync(join(ROOT, file), src.replace(anchor, replacement))
    if (readFileSync(join(ROOT, file)).equals(snap.get(file))) { stopped = `${id}: the injection did not change ${file}`; break }
    const byFile = new Map()
    for (const [runner, tf] of expects) if (!byFile.has(tf)) byFile.set(tf, run(runner, tf))
    restore(file)
    for (const [, tf, name] of expects) {
      const r = byFile.get(tf)
      const hit = r.failed.find((t) => t.includes(name))
      const verdict = r.broken ? 'BROKE' : hit ? 'FIRED' : (r.failed.length ? 'SILENT (other tests failed)' : 'SILENT')
      results.push({ id, test: name, verdict, failedCount: r.failed.length, ms: r.ms })
      console.log(`${verdict.padEnd(28)} ${id.padEnd(26)} ${tf.split('/').pop()}: ${name}  [${r.failed.length} failed, ${r.ms}ms]`)
    }
  }
} finally {
  for (const f of FILES) restore(f)
}
if (stopped) console.log(`STOPPED: ${stopped}`)

// The reverted run: every file used, green, on the restored tree.
const used = [...new Set(CASES.flatMap((c) => c[4].map(([runner, tf]) => `${runner}|${tf}`)))]
let revertedOk = true
for (const u of used) {
  const [runner, tf] = u.split('|')
  const r = run(runner, tf)
  const ok = r.code === 0 && r.failed.length === 0 && !r.broken
  if (!ok) revertedOk = false
  console.log(`REVERTED ${ok ? 'GREEN' : 'RED  '} ${tf}  [${r.total} tests, ${r.failed.length} failed, ${r.ms}ms]`)
}
const identical = FILES.every((f) => readFileSync(join(ROOT, f)).equals(snap.get(f)))
console.log(`restored byte-identical: ${identical} (${FILES.length} files)`)
const fired = results.filter((r) => r.verdict === 'FIRED').length
console.log(`${fired}/${results.length} fired, ${CASES.length} injections`)
if (identical) rmSync(MARKER, { force: true })
process.exit(!stopped && revertedOk && identical && fired === results.length ? 0 : 1)
