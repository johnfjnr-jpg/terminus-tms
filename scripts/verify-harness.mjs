// Round 7 Phase 1, section 1.0 - shared fixtures and teardown for the
// database-backed suite (`npm run test:db`).
//
// This module reaches a real database. It must NEVER be imported by
// scripts/tests/cost.test.mjs, which `npm test` runs on a clean checkout
// with no credentials. Keeping that path import-free is what lets the
// GitHub Action run on every push without CI secrets.
//
// Credentials and paths come from the environment, never from a
// hardcoded absolute path. Reads process.env first so CI or a shell
// export wins; falls back to the local .env for developer convenience.
//
// Fixture discipline follows DESIGN_PRINCIPLES.md Rule 9:
//   - every fixture is disposable and tagged with a per-run runTag, so a
//     run never reuses a real, already-existing record as a convenient
//     test subject;
//   - every delete checks its returned error AND its affected-row count;
//   - nothing is reported as torn down without re-querying to confirm
//     the row is actually gone.

import { createClient } from '@supabase/supabase-js'
import { resolveCurrentBatches, catalogToRates } from '../src/lib/base-costs.js'
import { resolveRates, frozenRates } from '../src/lib/rate-resolution.js'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(HERE, '..')

export function loadEnv() {
  const env = { ...process.env }
  const dotenv = join(REPO_ROOT, '.env')
  if (existsSync(dotenv)) {
    for (const line of readFileSync(dotenv, 'utf8').split('\n')) {
      if (!line.includes('=') || line.trim().startsWith('#')) continue
      const i = line.indexOf('=')
      const key = line.slice(0, i).trim()
      if (env[key] === undefined) env[key] = line.slice(i + 1).trim()
    }
  }
  const missing = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY'].filter(k => !env[k])
  if (missing.length) {
    throw new Error(
      `verify-harness: missing required environment variable(s): ${missing.join(', ')}.\n` +
      `Set them in the environment or in ${dotenv}. ` +
      `These tests require a real database; run \`npm test\` for the pure suite instead.`
    )
  }
  return env
}

export function adminClient(env = loadEnv()) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    // EVERY request retried, not one hand-picked call. See skewRetryingFetch.
    global: { fetch: skewRetryingFetch },
  })
}

// A per-run tag. Every fixture name, record_type and counter key derives
// from this, so two runs (or a run racing a human in the real UI) can
// never collide.
/**
 * Retries an operation that failed with PGRST303, "JWT issued at future".
 *
 * ─────────────────────────────────────────────────────────────
 * WHAT THIS IS, AND WHY IT IS A MITIGATION RATHER THAN A FIX
 * ─────────────────────────────────────────────────────────────
 *
 * Second occurrence, Round 36 and Round 38. The cause is NOT this machine's
 * clock and NOT the service key: SUPABASE_SECRET_KEY is an opaque key, not a
 * JWT, so it carries no iat of its own. The JWT is minted server-side and its
 * iat arrives fractionally ahead of the database node's clock, so the skew is
 * between two Supabase components and nothing in this repository can correct
 * it.
 *
 * SO THIS IS AN EXPLICIT DECISION TO ACCEPT THE CAUSE AND REMOVE THE SYMPTOM,
 * not a claim that the problem is solved. What it buys is the property the
 * suite actually needs: red means a real failure. A suite that fails
 * intermittently is a suite whose red nobody reads.
 *
 * THREE THINGS KEEP IT HONEST:
 *
 *   It retries ONLY PGRST303. Any other error returns untouched on the first
 *   attempt, so no real failure is ever masked or delayed.
 *
 *   It ANNOUNCES every retry on stderr. A run that needed one says so, so the
 *   frequency stays visible instead of becoming invisible infrastructure. If
 *   this starts printing often, that is a signal about the platform.
 *
 *   It gives up after two attempts and returns the error, so a persistent
 *   failure still fails.
 *
 * Round 9 Phase 7's lesson is why this exists at all: an aborted run leaves
 * fixtures behind, and re-running to green hides that rather than resolving it.
 * A retry inside the run keeps the run intact.
 */
// Counted, so the retry is a PROPERTY rather than a comment. Round 38: CI runs
// `npm test` only and never the database suite, so nothing was reading the
// stderr line - "announces itself" was true of the code and false of the system.
// The count is asserted by clock-skew-budget.test.mjs at the end of the db run.
export const clockSkew = { retries: 0, labels: [] }

// ─────────────────────────────────────────────────────────────
// THE RETRY MOVED TO THE FETCH, AND THE REASON IS THAT THE BUDGET WAS LYING
// ─────────────────────────────────────────────────────────────
//
// Third occurrence, Round 38, and the instrument was the finding.
//
// retryOnClockSkew wrapped an OPERATION, and it was applied to exactly ONE call
// in the whole suite: seeding a counter in reference-number.test.mjs. Every
// other query - hundreds of them - was unwrapped. So when a run failed on
// PGRST303 inside config-invariants.test.mjs, the budget test at the end of the
// same run printed "retries this run: 0" and PASSED.
//
// That is Verification 13 and 17 together: a number reported by an instrument
// aimed at a path that was not the one failing. The budget was holding because
// it covered almost nothing, which reads exactly like a platform that has
// settled down.
//
// Retrying at the FETCH covers every request any caller makes through this
// client, with no call sites to remember and one place to count. A skew is a
// property of the connection, not of a particular query, so this is also where
// it belonged.
//
// STILL A MITIGATION, NOT A FIX. The cause is server-side: the JWT is minted
// with an iat fractionally ahead of the database node's clock. Nothing in this
// repository can correct that; what it can do is stop pretending to measure it.
const SKEW_CODE = 'PGRST303'
const SKEW_ATTEMPTS = 2
const SKEW_BACKOFF_MS = 1200

/**
 * fetch, retrying once on a PostgREST clock-skew response.
 *
 * The body has to be read to see the code, and a Response body can be read
 * once, so the response is cloned before inspection and the ORIGINAL is
 * returned untouched when it is not a skew. A caller must never receive a body
 * this function has already consumed.
 */
export async function skewRetryingFetch(input, init) {
  for (let attempt = 1; attempt <= SKEW_ATTEMPTS; attempt++) {
    const res = await fetch(input, init)
    if (res.ok || attempt === SKEW_ATTEMPTS) return res

    let body = null
    try { body = await res.clone().json() } catch { return res }
    if (body?.code !== SKEW_CODE) return res

    const label = typeof input === 'string' ? new URL(input).pathname : 'request'
    clockSkew.retries += 1
    clockSkew.labels.push(label)
    process.stderr.write(
      `  [clock skew] ${label}: ${SKEW_CODE} "JWT issued at future", retrying\n`)
    await new Promise((r) => setTimeout(r, SKEW_BACKOFF_MS))
  }
}

export function newRunTag() {
  return `r7h${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`
}

/**
 * Resolves a real auth user to own fixture records. records.owner_id is
 * a NOT NULL foreign key to auth.users, so fixtures cannot be created
 * without one. Uses an existing user rather than creating one - creating
 * auth users as a test side effect is a bigger footprint than this suite
 * needs, and users are not cleaned up by teardown.
 *
 * PINNED TO THE PROBE ACCOUNT, from session-ref.json (STEADY_2 item 2a, John
 * 2026-12-15). SUPERSEDED, LEFT VISIBLE: this took `listUsers({ perPage: 1 })`
 * and owned every fixture by whichever auth user that happened to return
 * first. That changed over time, so the STEADY_2 Phase 0 census found 22,752
 * harness records under 8 different accounts, 21,927 of them under 7 that are
 * not probe accounts, and the STEADY_1 purge (scoped to the probe accounts)
 * could not see them. "The first listed user" is not an identity.
 *
 * The session file is the account the probes sign in as, so fixtures and
 * probe residue share one owner. The id is confirmed against auth.users
 * rather than trusted, and a missing file is a refusal, never a fallback.
 */
export async function resolveOwnerId(db) {
  const ref = join(REPO_ROOT, 'session-ref.json')
  if (!existsSync(ref)) {
    throw new Error(`verify-harness: no ${ref}, so there is no probe account to own fixtures. ` +
      'Sign in as the probe account (scripts/sign-in.js) first. Not falling back to another user.')
  }
  const id = JSON.parse(readFileSync(ref, 'utf8'))?.user?.id
  if (!id) throw new Error(`verify-harness: ${ref} carries no user id`)
  const { data, error } = await db.auth.admin.getUserById(id)
  if (error) throw new Error(`verify-harness: could not confirm the probe account: ${error.message}`)
  if (data?.user?.id !== id) throw new Error('verify-harness: the probe account in session-ref.json is not an auth user')
  return id
}

/**
 * Tracks everything a run creates and tears it down in reverse dependency
 * order. Business records are SOFT deleted (records carries FK references
 * from record_revisions/approvals/audit_log with ON DELETE RESTRICT, so a
 * hard delete would be blocked - which is exactly the Rule 9 incident that
 * produced an orphaned, revision-less Account). Config and junction rows
 * created by the run are hard deleted, each one verified.
 */
// A version's COST BASIS, built the way POST /opportunities/:id/deal-sheet-versions
// builds one (TERM_QUOTES migration review M1): the live Base Cost Data
// resolved to today's batches, catalogToRates, resolveRates over the version's
// inputs, frozenRates, and the batches, missing and as_of the route stores
// beside them. The route also stores `terms` (provenance of the system
// defaults); no constraint reads it and no fixture here needs it, so it is left
// out rather than imitated.
//
// It replaces `p_rates: {}`, which the old cost-basis CHECK ADMITTED only
// because a CHECK passes on NULL. A fixture is built the way the system builds
// the state (Verification 47), and the system never writes an empty one.
export async function costBasis(db, inputs = {}) {
  const { data, error } = await db.from('base_cost_batches')
    .select('id, product, batch_label, effective_from, unit_cost, install_cost_existing, install_cost_new, hosting_cost_month')
    .range(0, 999)
  if (error) throw new Error(`costBasis: Base Cost Data could not be read: ${error.message}`)
  if (data.length >= 1000) throw new Error('costBasis: base_cost_batches outgrew its bounded read')
  const asOf = new Date().toISOString().slice(0, 10)
  const { rates, missing, batches } = catalogToRates(resolveCurrentBatches(data, asOf))
  const frozen = frozenRates(resolveRates(inputs, rates))
  if (Object.keys(frozen.rates).length === 0) {
    throw new Error('costBasis: the live catalog resolves no rate, so no fixture can carry a cost basis')
  }
  return { ...frozen, batches, missing, as_of: asOf }
}

export class Fixtures {
  constructor(db, runTag) {
    this.db = db
    this.runTag = runTag
    this.records = []
    this.rules = []
    this.approvals = []
    // Round 38: a fixture version references a record with ON DELETE RESTRICT,
    // so an untracked one keeps a soft-deleted record alive and sits in the
    // business's own version list. Tracked and hard deleted like approvals: a
    // fixture version is not a record that a decision was made.
    this.versions = []
    this.contactLinks = []
    // Deliberately absent: reference_number_counters. See teardown().
    // STEADY_2 item 2b (John 2026-12-17): the floor for purgeRun's 'floor'
    // mode. A record in this run's set created before it was left by an
    // earlier run, and the purge stops on it. Five minutes early, as
    // fixtures.mjs's RUN_FLOOR, so a local clock ahead of the database's
    // cannot make this run's own first record read as older than its run.
    this.floor = new Date(Date.now() - 5 * 60000).toISOString()
  }

  // document_kind added Round 11 Phase 6. This signature DESTRUCTURES a fixed
  // key set, so anything a caller passes that is not named here is silently
  // dropped - which is what happened first: the three document fixtures were
  // given a kind, the harness discarded it, and the CHECK constraint rejected
  // them exactly as before. A fixed destructure is a quiet allowlist.
  async createRecord({ record_type, status, variant = null, parent_record_id = null, owner_id, document_kind = null }) {
    const { data, error } = await this.db.from('records')
      .insert({ record_type, status, variant, parent_record_id, owner_id, document_kind })
      .select('id, record_type, variant, status, parent_record_id')
      .single()
    if (error) throw new Error(`fixture createRecord failed: ${error.message}`)
    this.records.push(data.id)
    return data
  }

  async createRule({ record_type, variant = null, from_stage, to_stage, requirement_type, requirement_detail }) {
    const { data, error } = await this.db.from('stage_gate_rules')
      .insert({ record_type, variant, from_stage, to_stage, requirement_type, requirement_detail })
      .select('id').single()
    if (error) throw new Error(`fixture createRule failed: ${error.message}`)
    this.rules.push(data.id)
    return data
  }

  // A version records the costs it was priced at or it is not reproducible, so
  // rates defaults to a REAL cost basis (costBasis above), never to {}. A caller
  // that already built one passes it as `rates` to save the read.
  async createVersion({ record_id, expected_revision, reason = 'fixture', inputs = { ssUnitCost: 1200 }, rates = null, created_by }) {
    const { data, error } = await this.db.rpc('insert_deal_sheet_version', {
      p_record_id: record_id,
      p_expected_revision: expected_revision,
      p_reason: reason,
      p_inputs: inputs,
      p_rates: rates ?? await costBasis(this.db, inputs),
      p_sections: [],
      p_batch_id: null,
      p_created_by: created_by,
      p_created_by_email: null,
    })
    if (error) throw new Error(`fixture createVersion failed: ${error.message}`)
    this.versions.push(data.id)
    return data
  }

  async createApproval({ record_id, revision_number, track, decision, approver_id, stage = null }) {
    const { data, error } = await this.db.from('approvals')
      .insert({ record_id, revision_number, track, decision, approver_id, stage })
      .select('id').single()
    if (error) throw new Error(`fixture createApproval failed: ${error.message}`)
    this.approvals.push(data.id)
    return data
  }

  async createContactLink({ record_id, contact_id, role, created_by }) {
    const { data, error } = await this.db.from('record_contacts')
      .insert({ record_id, contact_id, role, created_by })
      .select('id').single()
    if (error) throw new Error(`fixture createContactLink failed: ${error.message}`)
    this.contactLinks.push(data.id)
    return data
  }

  // Hard delete with both checks Rule 9 requires: the returned error, and
  // the affected-row count. Returns nothing useful on purpose - callers
  // must not treat "no error" as proof; teardown() re-queries afterwards.
  async #hardDelete(table, ids, problems) {
    for (const id of ids) {
      const { data, error } = await this.db.from(table).delete().eq('id', id).select('id')
      if (error) { problems.push(`${table} ${id}: delete errored: ${error.message}`); continue }
      if (!data || data.length !== 1) {
        problems.push(`${table} ${id}: delete affected ${data?.length ?? 0} rows, expected 1`)
      }
    }
  }

  /**
   * Tears down everything this run created, then PROVES it by re-querying
   * each table. Throws loudly on any failure rather than printing a
   * fixture id as "torn down" without confirming it.
   *
   * reference_number_counters rows are NEVER deleted here. That is not a
   * style choice: deleting a counter while a soft-deleted record still
   * permanently holds a code from it caused a real unique-constraint
   * collision in Milestone 4 (DESIGN_PRINCIPLES.md, Deferred scope).
   * Reference codes are never reused, so a restarted counter collides
   * with an already-claimed code. Counter rows created by a run are left
   * in place; the per-run unique key is what keeps them clear of real
   * counters.
   */
  async teardown() {
    const problems = []

    await this.#hardDelete('record_contacts', this.contactLinks, problems)
    await this.#hardDelete('deal_sheet_versions', this.versions, problems)
    await this.#hardDelete('approvals', this.approvals, problems)
    await this.#hardDelete('stage_gate_rules', this.rules, problems)

    // Business records: soft delete, and check the affected-row count,
    // since an .update() that matches nothing returns no error at all.
    for (const id of this.records) {
      const { data, error } = await this.db.from('records')
        .update({ deleted_at: new Date().toISOString() }).eq('id', id).select('id')
      if (error) { problems.push(`records ${id}: soft delete errored: ${error.message}`); continue }
      if (!data || data.length !== 1) {
        problems.push(`records ${id}: soft delete affected ${data?.length ?? 0} rows, expected 1`)
      }
    }

    // Rule 9: query the actual state back. Do not infer it from the
    // delete results above.
    const verify = async (table, ids, expectGone) => {
      if (!ids.length) return
      const { data, error } = await this.db.from(table).select('id').in('id', ids)
      if (error) { problems.push(`${table}: verification query failed: ${error.message}`); return }
      const found = (data ?? []).map(r => r.id)
      if (expectGone && found.length) problems.push(`${table}: still present after delete: ${found.join(', ')}`)
    }
    await verify('record_contacts', this.contactLinks, true)
    await verify('deal_sheet_versions', this.versions, true)
    await verify('approvals', this.approvals, true)
    await verify('stage_gate_rules', this.rules, true)

    if (this.records.length) {
      const { data, error } = await this.db.from('records')
        .select('id, deleted_at').in('id', this.records)
      if (error) problems.push(`records: verification query failed: ${error.message}`)
      else {
        for (const r of data ?? []) {
          if (!r.deleted_at) problems.push(`records ${r.id}: deleted_at is still null after teardown`)
        }
      }
    }

    if (problems.length) {
      throw new Error(`TEARDOWN FAILED (${problems.length} problem(s)):\n  - ${problems.join('\n  - ')}`)
    }

    // ── STEADY_2 item 2b: THE RUN PURGES ITS OWN RECORDS (John 2026-12-17) ──
    //
    // Only after the soft delete above has been RE-QUERIED and found complete,
    // so a purge never starts from a set the teardown could not account for.
    // purgeRun mode 'floor': the set is exactly the ids this run created and
    // soft-deleted; any of them created before this.floor stops it; every
    // record must be the pinned probe owner's (item 2a); anything outside the
    // set pointing in stops it; every stop comes before its first write. It
    // removes the rows under the records too (revisions, audit, requests,
    // approvals, versions, links, cascade satellites) and then re-queries
    // every table and throws on any residue. reference_number_counters is
    // never touched, so the Milestone 4 collision this comment names below
    // cannot recur: the counters stay.
    //
    // Measured red first: one test:db run before this change left 72
    // soft-deleted records and 37 revisions under the probe account.
    //
    // Imported here, not at the top: fixtures.mjs reads session-ref.json at
    // load, and only a teardown that has records to purge needs it.
    let recordsPurged = 0
    if (this.records.length) {
      const { purgeRun } = await import('./fixtures.mjs')
      const owner = await resolveOwnerId(this.db)
      recordsPurged = (await purgeRun(this.db, owner, [this.runTag], [...new Set(this.records)], { mode: 'floor', floor: this.floor })).purged
    }
    return {
      runTag: this.runTag,
      recordsSoftDeleted: this.records.length,
      recordsPurged,
      rulesDeleted: this.rules.length,
      approvalsDeleted: this.approvals.length,
      contactLinksDeleted: this.contactLinks.length,
      counterRowsDeleted: 0, // always zero, by design - see the doc comment
    }
  }
}

// ---------------------------------------------------------------------------
// Round 18A Phase 3 - acting AS a user rather than as the service key.
//
// Every helper above this line uses adminClient(), which holds the service
// key and BYPASSES row-level security entirely. That is what fifty green
// runs across two rounds were measuring: a client for which no ownership
// policy is ever consulted. A suite built only on it cannot see an
// ownership rule at all, correct or broken, because it never meets one.
// ---------------------------------------------------------------------------

/**
 * A named probe user, created on first use and reused forever after.
 *
 * Deliberately NOT created per run. records.owner_id is a foreign key to
 * auth.users and fixture records are SOFT deleted (Verification 11), so a
 * user created per run still owns rows afterwards and can never be
 * removed. Per-run users would therefore accumulate permanently, one pair
 * per suite run, which is precisely the residue this project keeps finding.
 * Two fixed users cost two rows, once.
 */
export async function ensureProbeUser(db, email) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(`ensureProbeUser: listUsers failed: ${error.message}`)
    const found = data?.users?.find(u => u.email === email)
    if (found) return found.id
    if (!data?.users?.length || data.users.length < 200) break
  }
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true })
  if (error) throw new Error(`ensureProbeUser: createUser ${email} failed: ${error.message}`)
  return data.user.id
}

/**
 * A Supabase client authenticated AS the given user, so row-level security
 * applies to everything it does.
 *
 * Mints a real session the way a real sign-in does: generateLink produces a
 * magic-link token (it returns the link to this caller and dispatches no
 * mail), and verifyOtp exchanges it for a session on an anon-key client.
 * Measured Round 18A Phase 3: 30 consecutive generateLink calls and 12
 * consecutive full pairs, zero failures, roughly 190ms per session, so the
 * two sessions a suite run needs are nowhere near any budget.
 */
export async function userClient(email, env = loadEnv()) {
  // loadEnv only requires the service key, because everything else in this
  // module uses it. Acting as a user needs the anon key too, so it is
  // checked here rather than widened into loadEnv, which would break the
  // service-key-only callers that have never needed it.
  if (!env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('userClient: SUPABASE_PUBLISHABLE_KEY is not set. ' +
      'Acting as a user requires the anon key; the service key bypasses row-level security.')
  }
  const admin = adminClient(env)
  const anon = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: link, error: linkErr } =
    await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (linkErr) throw new Error(`userClient: generateLink for ${email} failed: ${linkErr.message}`)
  const { data: session, error: otpErr } =
    await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'email' })
  if (otpErr) throw new Error(`userClient: verifyOtp for ${email} failed: ${otpErr.message}`)
  return { db: anon, userId: session.user.id, accessToken: session.session.access_token }
}
