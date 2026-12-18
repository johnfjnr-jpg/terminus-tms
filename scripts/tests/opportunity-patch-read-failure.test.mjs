// ── PATCH /opportunities/:id: A FAILED BEFORE-READ ANSWERS 500 AND WRITES NOTHING ──
//
// STEADY_2 item 1, John's ruling 2026-12-15: "For PATCH /opportunities/:id
// (opportunities.js:1097), add a probe that a failed before-read returns 500
// and writes no revision."
//
// THE DEFECT IT GUARDS. A structure or factoring save reads the current
// revision to seed defaults for conditional fields that come into existence.
// Unchecked, a failed read became `before = {}`, so every conditional field
// looked absent and was seeded with a default, and append_record_revision lays
// the patch over the stored payload: stored values overwritten by defaults
// (Architecture 11). Found by reading the code in the Phase 0 census.
//
// WHY IN-PROCESS AND NOT A LIVE HTTP PROBE. No request from outside can make
// one PostgREST read fail while the others succeed. So the REAL route module is
// mounted on a real Fastify instance and driven over HTTP (inject), and only
// the database is replaced, through the `dbFor` plugin option, exactly as
// term-pricing-route.test.mjs does. The stand-in records every call.
//
// WHICH READ FAILS IS MEASURED, NOT ASSUMED. The route reads record_revisions
// more than once on this path (the Closed Won check reads it first). A healthy
// run records the sequence; the before-read is the LAST record_revisions read
// before the append_record_revision rpc, and only that call is failed. The
// healthy run also proves the rpc IS reached on this path, so "no rpc" in the
// failed run is a measurement and not a path that never writes (Verification 14).

import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'

process.env.SUPABASE_URL ??= 'http://127.0.0.1:9'
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'placeholder'
process.env.SUPABASE_SECRET_KEY ??= 'placeholder'
const { default: opportunitiesRoutes } = await import('../../src/routes/opportunities.js')

const RECORD = { id: '00000000-0000-4000-8000-000000000001', status: 'Proposal' }
const STORED = { structure: 'two_phase', recoveryMonths: 18, duration: 36 }
const FAILURE = 'injected: the before-read failed'

/**
 * A recording stand-in. `failAt` is the index (in `calls`) of the one call
 * that answers an error; every other read answers the system's own shapes.
 */
function fakeDb({ failAt = -1 } = {}) {
  const calls = []
  const answer = (kind, table, args) => {
    const at = calls.length
    calls.push({ kind, table, args })
    if (at === failAt) return { data: null, error: { message: FAILURE, code: 'XX000' } }
    if (kind === 'rpc') {
      return { data: { revision_number: 8, payload: { ...STORED, ...args.p_patch } }, error: null }
    }
    if (table === 'records') return { data: RECORD, error: null }
    if (table === 'record_revisions') return { data: { payload: STORED }, error: null }
    if (table === 'system_defaults') return { data: [], error: null }
    return { data: null, error: { message: `unexpected table ${table}` } }
  }
  const from = (table) => {
    const chain = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') {
          return (resolve, reject) => { try { resolve(answer('select', table)) } catch (e) { reject(e) } }
        }
        return () => chain
      },
    })
    return chain
  }
  const rpc = (name, args) => ({
    then(resolve, reject) { try { resolve(answer('rpc', name, args)) } catch (e) { reject(e) } },
  })
  return { db: { from, rpc }, calls }
}

async function appWith(db) {
  const app = Fastify()
  app.decorateRequest('user', null)
  app.decorateRequest('jwt', null)
  app.addHook('onRequest', async (request) => {
    request.user = { id: 'user-1', email: 'user@example.test' }
    request.jwt = 'jwt'
  })
  await app.register(opportunitiesRoutes, { prefix: '/api', dbFor: () => db })
  return app
}

const patch = (app) => app.inject({
  method: 'PATCH', url: `/api/opportunities/${RECORD.id}`,
  payload: { payload: { structure: 'single_phase' }, expected_revision: 7 },
})

const isAppend = (c) => c.kind === 'rpc' && c.table === 'append_record_revision'

test('healthy: a structure save reaches the before-read and then the append (so the failure case can mean something)', async () => {
  const f = fakeDb()
  const app = await appWith(f.db)
  const res = await patch(app)
  assert.equal(res.statusCode, 200, res.body)
  const appendAt = f.calls.findIndex(isAppend)
  assert.ok(appendAt > 0, 'the healthy path never wrote a revision, so "no write" would be vacuous')
  const revReads = f.calls.slice(0, appendAt).filter((c) => c.table === 'record_revisions')
  assert.ok(revReads.length >= 1, 'no record_revisions read before the append: the before-read is not on this path')
  await app.close()
})

test('a failed before-read answers 500 with the read\'s message and writes no revision', async () => {
  // Measure which call is the before-read on a healthy run first.
  const healthy = fakeDb()
  const app1 = await appWith(healthy.db)
  await patch(app1)
  await app1.close()
  const appendAt = healthy.calls.findIndex(isAppend)
  const beforeRead = healthy.calls.slice(0, appendAt).map((c, i) => [c, i])
    .filter(([c]) => c.table === 'record_revisions').at(-1)[1]

  const f = fakeDb({ failAt: beforeRead })
  const app = await appWith(f.db)
  const res = await patch(app)
  assert.equal(res.statusCode, 500, `expected 500, got ${res.statusCode}: ${res.body}`)
  // The 500 is THIS read's, not some other failure (Verification 14's clause:
  // assert the reason, not the event).
  assert.equal(res.json().error, FAILURE)
  assert.equal(f.calls.filter(isAppend).length, 0, 'a revision was written after the before-read failed')
  assert.equal(f.calls.length, beforeRead + 1, 'the route made further calls after the failed read')
  await app.close()
})
