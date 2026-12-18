// STEADY_2 item 2c (John 2026-12-17): AFTER THE SUITE, NO harness_ RECORD OF
// THIS RUN REMAINS, in any state. Runs under `npm run test:db`, LAST in its
// file list (`--test-concurrency=1` runs the files in the order given).
//
// Item 2b made every harness and test:db teardown purge its own records
// (purgeRun mode 'floor'). Before it, one run left 72 soft-deleted records.
// This file is the detector for a run that leaves any of its harness_ records
// behind, soft deleted or live.
//
// LAST BY NAME, NOT BY POSITION. Measured 2026-12-18 on node v25.9.0: `node
// --test --test-concurrency=1` SORTS its files and ignores the order they are
// listed in (given d, b, a, c, it ran a, b, c, d). Named
// `harness-run-residue`, this file ran fifth, before record-revision and
// unit-slots, which both create harness_ records, so its green said nothing
// about them. Hence the `zz-` prefix, and the first assertion below: this
// file's name sorts after every other file in the test:db list, so adding a
// file that would sort later fails here rather than going unseen.
//
// THIS RUN, FROM THE DATABASE, NOT FROM A FILE (Verification 11). Every
// synthetic record type is `harness_r7h<Date.now()><3 digits>` (newRunTag in
// verify-harness.mjs), so a run's types sort after `harness_r7h<its start>`.
// `npm run test:db` sets TMS_DB_RUN_START to the epoch milliseconds at which
// it began. Thirteen digits hold until the year 2286, so the comparison is
// lexical and exact. Types from earlier runs sort below the bound and are not
// this run's (item 2d deals with those).
//
// Fails closed: no start, or a start that is not a plausible recent instant,
// is a failure, not a skip.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adminClient, newRunTag } from '../verify-harness.mjs'
import { FIXTURE_RECORD_TYPE_PREFIX } from '../lib/fixture-record-types.mjs'

test('this file runs last in the test:db suite', () => {
  const script = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts['test:db']
  const files = (script.match(/scripts\/tests\/[\w.-]+\.test\.mjs/g) ?? []).map((f) => basename(f))
  const me = basename(fileURLToPath(import.meta.url))
  assert.ok(files.length > 5 && files.includes(me), `test:db does not list ${me} (found ${files.length} files)`)
  assert.equal([...files].sort().at(-1), me, `${[...files].sort().at(-1)} sorts after ${me}, so it runs after this check`)
})

test('after the suite, no harness_ record of this run remains (STEADY_2 item 2c)', async () => {
  const raw = process.env.TMS_DB_RUN_START
  assert.ok(raw && /^\d{13}$/.test(raw), `TMS_DB_RUN_START must be 13-digit epoch ms, set by "npm run test:db"; got ${JSON.stringify(raw)}`)
  const start = Number(raw)
  const age = Date.now() - start
  assert.ok(age >= 0 && age < 3 * 3600000, `TMS_DB_RUN_START is ${age} ms old; not this run`)

  // The bound is built from the same function that mints the tags, so a
  // change to the tag shape changes both (Verification 20).
  const shape = newRunTag()
  assert.match(shape, /^r7h\d{16}$/, `newRunTag changed shape (${shape}); this bound no longer describes the run's types`)
  const lo = `${FIXTURE_RECORD_TYPE_PREFIX}r7h${raw}`
  const hi = `${FIXTURE_RECORD_TYPE_PREFIX}r7i`

  const db = adminClient()
  const { data, count, error } = await db.from('records')
    .select('record_type, deleted_at', { count: 'exact' })
    .gte('record_type', lo).lt('record_type', hi).range(0, 49)
  assert.equal(error, null, `residue query failed: ${error?.message}`)
  const live = data.filter((r) => r.deleted_at === null).length
  assert.equal(count, 0,
    `this run left ${count} harness_ record(s) behind (${live} live in the first ${data.length}), across types ${[...new Set(data.map((r) => r.record_type))].join(', ')}`)
})
