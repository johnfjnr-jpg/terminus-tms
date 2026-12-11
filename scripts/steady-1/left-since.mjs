#!/usr/bin/env node
// STEADY_1 (John 2026-12-11, ruling 4): the positive witness for one browser
// probe's self-purge. Given the instant the probe started, it counts what the
// probe account wrote SINCE then and is still in the database, in any state:
// records it owns, revisions and audit rows it wrote. A self-purging probe
// leaves 0 in every column; one that only soft-deletes leaves its records
// (deleted_at set) and every row under them, so the reading differs in the
// two states (Verification 17). The zero needs a non-zero beside it
// (Verification 13): the same instrument over a window holding the
// soft-deleted screenshot runs of 2026-12-10 reads non-zero, and each probe's
// own output shows it created fixtures.
//
//   node --env-file=.env scripts/steady-1/left-since.mjs <iso-start>
//
// Read only. The probe account is the session's user. Other people's activity
// is excluded by that filter.
import { readFileSync } from 'node:fs'
import { admin } from '../fixtures.mjs'

const since = process.argv[2]
if (!since || Number.isNaN(Date.parse(since))) { console.error('usage: left-since.mjs <iso-start>'); process.exit(2) }
const me = JSON.parse(readFileSync('session-ref.json', 'utf8')).user.id
const db = admin()
// An optional end bound, so a window can be re-measured after later runs.
const until = process.argv[3] ?? null
// record_revisions has no index on created_by or created_at, so its count is a
// full scan and has met the 8s statement timeout on Nano (an empty error
// message). Each count is retried up to three times, and every failure is
// printed with its duration rather than hidden.
const count = async (t, build) => {
  for (let i = 1; ; i++) {
    const t0 = Date.now()
    const { count: n, error, status } = await build(db.from(t).select('*', { count: 'exact', head: true }))
    if (!error) return n
    console.log(`  ${t} attempt ${i} failed after ${Date.now() - t0}ms: status ${status} ${error.message || error.code || '(no message)'}`)
    if (i === 3) throw new Error(`${t}: three attempts failed`)
  }
}
const win = (q, col) => (until ? q.gte(col, since).lt(col, until) : q.gte(col, since))
const out = {
  records: await count('records', (q) => win(q.eq('owner_id', me), 'created_at')),
  record_revisions: await count('record_revisions', (q) => win(q.eq('created_by', me), 'created_at')),
  audit_log: await count('audit_log', (q) => win(q.eq('actor_id', me), 'timestamp')),
}
console.log(`left ${until ? `between ${since} and ${until}` : `since ${since}`} by the probe account: ${JSON.stringify(out)}`)
process.exit(Object.values(out).some((n) => n > 0) ? 1 : 0)
