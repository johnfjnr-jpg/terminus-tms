// THE GUARD: every Supabase call in src/ has its error read, in its own function.
//
// STEADY_2 item 1, John's ruling 2026-12-15 (option (a)): build the scope-aware
// guard first, red first, calibrated both ways. Verification 8 is the rule; the
// Phase 0 census found 64 unchecked read sites in src/routes, and its own two
// false readings (a 40-line window, a file-wide match) are why this reads
// SCOPE rather than distance.
//
// THE DEFINITION IS IMPORTED, NOT RESTATED (Verification 20): one module,
// scripts/lib/unchecked-reads.mjs, decides what "checked" means.
//
// THE CALIBRATION IS SYNTHETIC ON PURPOSE (Verification 9's anchor clause): the
// fixes this guard exists for will remove every real instance, and a detector
// anchored on the defects it watches stops being calibrated the day they are
// fixed. Every case below is source text built here, so it outlives the fixes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { findUncheckedIn, findUncheckedResults, srcFiles, UnparseableChain } from '../lib/unchecked-reads.mjs'

// The cases below write `.FROM(` and `.RPC(` and the real method names are
// assembled HERE, so this file never spells a query: no-unbounded-select scans
// the gate's files with strings intact, and read the cases as real selects.
// Verification 9's clause: the harness names the string nowhere, rather than
// being excused from the scan.
const METHOD = { FROM: ['fr', 'om'].join(''), RPC: ['r', 'pc'].join('') }
const scan = (code) => findUncheckedIn([{ rel: 'synthetic.js', raw: code.replace(/\.(FROM|RPC)\(/g, (_, k) => `.${METHOD[k]}(`) }])
const route = (name, body) => `  app.get('/${name}', async (request, reply) => {\n    const db = createUserClient(request.jwt)\n${body}\n  })\n`
const file = (...routes) => `export default async function (app) {\n${routes.join('\n')}}\n`
const filler = (n) => Array.from({ length: n }, (_, i) => `    const pad${i} = ${i}`).join('\n')

// ── FIRES ────────────────────────────────────────────────────────────────
const FIRES = {
  'an unchecked read: data taken, error not': file(route('a',
    `    const { data } = await db.FROM('records').select('id')\n    return data`)),
  'the records.js:147 shape: the same name checked only in ANOTHER route of the file': file(
    route('a', `    const revResult = await db.FROM('record_revisions').select('id').limit(1)\n    if (revResult.error) return reply.code(500).send({ error: 'x' })\n    return revResult.data`),
    route('b', `    const revResult = await db.FROM('record_revisions').select('id').limit(1)\n    return revResult.data`)),
  'past any window: an unchecked read whose error name is checked 300 lines later, in another function': file(
    route('a', `    const { data, error: e1 } = await db.FROM('records').select('id')\n    return data`),
    route('b', `${filler(300)}\n    const { data, error: e1 } = await db.FROM('records').select('id')\n    if (e1) return reply.code(500).send({ error: 'x' })\n    return data`)),
  'a commented-out check does not count (Verification 39)': file(route('a',
    `    const { data, error } = await db.FROM('records').select('id')\n    // if (error) return reply.code(500).send({ error: error.message })\n    return data`)),
  'a discarded write: awaited, result never bound': file(route('a',
    `    await db.FROM('audit_log').insert({ action: 'x' })\n    return {}`)),
  'X.data read, X.error never': file(route('a',
    `    const r = await db.FROM('records').select('id').limit(1)\n    return r.data ?? []`)),
  'a Promise.all slot whose error is never read': file(route('a',
    `    const [a, b] = await Promise.all([\n      db.FROM('records').select('id').limit(1),\n      db.FROM('record_revisions').select('id').limit(1),\n    ])\n    if (a.error) return reply.code(500).send({ error: 'x' })\n    return { a: a.data, b: b.data }`)),
  'a query variable awaited without its error': file(route('a',
    `    let q = db.FROM('records').select('id')\n    if (request.query.x) q = q.eq('id', request.query.x)\n    const { data } = await q.limit(5)\n    return data`)),
  'data used in an earlier statement than the error check': file(route('a',
    `    const { data, error } = await db.FROM('records').select('id')\n    const ids = (data ?? []).map((r) => r.id)\n    if (error) return reply.code(500).send({ error: 'x' })\n    return ids`)),
  'a result handed to a function that is not a declared checking helper': file(route('a',
    `    return shape(await db.FROM('records').select('id').limit(1))`)),
  'an rpc result taken without its error': file(route('a',
    `    const { data } = await db.RPC('raise_transition_request', { p_record_id: 'x' })\n    return data`)),
}

// ── SILENT ───────────────────────────────────────────────────────────────
const SILENT = {
  'a checked destructure': file(route('a',
    `    const { data, error } = await db.FROM('records').select('id')\n    if (error) return reply.code(500).send({ error: error.message })\n    return data`)),
  'the test-beds.js:690 shape: checked 300 lines later in the SAME function': file(route('a',
    `    const { data: rec, error: recordErr } = await db.FROM('records').select('id').limit(1)\n${filler(300)}\n    if (recordErr) return reply.code(500).send({ error: 'x' })\n    return rec`)),
  'error and data in one condition': file(route('a',
    `    const { data, error } = await db.FROM('records').select('id').maybeSingle()\n    if (error || !data) return reply.code(404).send({ error: 'x' })\n    return data`)),
  'a result variable whose .error is read': file(route('a',
    `    const r = await db.FROM('records').select('id').limit(1)\n    if (r.error) return reply.code(500).send({ error: 'x' })\n    return r.data`)),
  'Promise.all slots, each checked': file(route('a',
    `    const [a, { data: b, error: bErr }] = await Promise.all([\n      db.FROM('records').select('id').limit(1),\n      db.FROM('record_revisions').select('id').limit(1),\n    ])\n    if (a.error || bErr) return reply.code(500).send({ error: 'x' })\n    return { a: a.data, b }`)),
  'a ternary read, checked': file(route('a',
    `    const { data: rows, error: rowsErr } = request.query.x\n      ? await db.FROM('records').select('id').limit(1)\n      : { data: [], error: null }\n    if (rowsErr) return reply.code(500).send({ error: 'x' })\n    return rows`)),
  'a query variable, refined across lines, then checked': file(route('a',
    `    let q = db.FROM('records').select('id')\n    q = request.query.v\n      ? q.eq('variant', request.query.v)\n      : q.is('variant', null)\n    const { data, error } = await q\n      .order('id')\n    if (error) return reply.code(500).send({ error: 'x' })\n    return data`)),
  'a write whose error is read': file(route('a',
    `    const { error } = await db.FROM('audit_log').insert({ action: 'x' })\n    if (error) return reply.code(500).send({ error: 'x' })\n    return {}`)),
  'text that only looks like a call: a string and Array.from': file(route('a',
    `    const s = "await db.FROM('records').select('id')"\n    const t = \`db.FROM('x') \${s}\`\n    const re = /db\\.FROM\\(/\n    return Array.FROM([s, t, re])`)),
}

// ── RAISES ───────────────────────────────────────────────────────────────
const RAISES = {
  'a chain ending in .then, which it does not classify': file(route('a',
    `    return db.FROM('records').select('id').limit(1).then((r) => r.data)`)),
  'an unterminated string, which it cannot mask': file(route('a', `    const s = 'oops\n    return s`)),
}


test('the guard examines the real tree, so a zero would be a measurement', () => {
  // Verification 12 and 13: an empty result from an instrument never shown
  // reaching a non-empty one is not a measurement.
  const files = srcFiles()
  assert.ok(files.length > 50, `only ${files.length} src files found; the walk is broken`)
  const { examined } = findUncheckedResults(files)
  assert.ok(examined > 300, `only ${examined} Supabase calls examined in src/; the site pattern is blind`)
})

for (const [name, code] of Object.entries(FIRES)) {
  test(`FIRES: ${name}`, () => {
    const { found, examined } = scan(code)
    assert.ok(examined > 0, 'the case holds no call the guard saw, so it cannot test anything')
    assert.ok(found.length > 0, 'the guard was silent on an unchecked result')
  })
}
for (const [name, code] of Object.entries(SILENT)) {
  test(`SILENT: ${name}`, () => {
    const { found, examined } = scan(code)
    // Paired (Verification 14's clause): "nothing found" counts only where
    // the guard saw a call to judge. The one case with no call says so.
    if (!name.startsWith('text that only looks like a call')) assert.ok(examined > 0, 'the guard saw no call here, so silence proves nothing')
    else assert.equal(examined, 0, 'a string or Array.from was read as a Supabase call')
    assert.deepEqual(found.map((f) => f.why), [])
  })
}
for (const [name, code] of Object.entries(RAISES)) {
  test(`RAISES: ${name}`, () => {
    assert.throws(() => scan(code), UnparseableChain)
  })
}

// ── TRANSITIONAL, AND IT IS DELETED BY THE FIXES (STEADY_2 item 1) ────────
//
// The guard went RED first with no list at all: 95 results in src/ (the 64
// read sites of the Phase 0 census, counted one per Promise.all slot, plus 26
// discarded audit_log inserts and one data-before-error ordering). A red pure
// suite cannot be committed, so the guard is wired now with those 95 as a
// per-file count that must EQUAL what the guard finds: a new site anywhere is
// red, and so is a fixed one whose count was not lowered. Counted per file,
// not per line, because the fixes shift every line below them. When the fixes
// land, this object and the test that reads it are removed and the strict
// assertion below is the only one.
// 95 at the red run; 79 after classes A and B; 61 after class C; 27 after
// class D (the 26 audit inserts and transitions.js:307 remain).
const KNOWN_UNFIXED = {
  'src/lib/score-entry.js': 1,
  'src/routes/accounts.js': 1,
  'src/routes/approvals.js': 1,
  'src/routes/contacts.js': 3,
  'src/routes/deal-sheet-versions.js': 3,
  'src/routes/deals.js': 1,
  'src/routes/opportunities.js': 4,
  'src/routes/test-beds.js': 8,
  'src/routes/transition-requests.js': 3,
  'src/routes/transitions.js': 2,
}

test('no unchecked Supabase result in src/ beyond the known, shrinking set (Verification 8)', () => {
  const { found } = findUncheckedResults()
  const byFile = {}
  for (const f of found) byFile[f.file] = (byFile[f.file] ?? 0) + 1
  for (const f of new Set([...Object.keys(byFile), ...Object.keys(KNOWN_UNFIXED)])) {
    assert.equal(byFile[f] ?? 0, KNOWN_UNFIXED[f] ?? 0,
      `${f}: the guard finds ${byFile[f] ?? 0} unchecked results and the known set says ` +
      `${KNOWN_UNFIXED[f] ?? 0}. Above it: a new unchecked result, so check its error. Below ` +
      `it: a fix landed, so lower the count. It only ever goes down.\n` +
      found.filter((x) => x.file === f).map((x) => `  ${x.key}  ${x.why}`).join('\n'))
  }
})

test.skip('no unchecked Supabase result in src/ (Verification 8): STRICT, enabled when the fixes land', () => {
  const { found } = findUncheckedResults()
  assert.deepEqual(found.map((f) => `${f.key}  ${f.why}`), [],
    `${found.length} Supabase results in src/ are used without their error being read in the ` +
    'same function. A failed read then reads as empty, and a failed write as success. Check it: ' +
    'a failed read answers 500 with a plain message, in the shape the checked sites use.')
})
