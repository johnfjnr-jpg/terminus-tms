// ── TIDY_1 build: GP, D3, CT1 (engine and data side), AT, RC, country_regions,
// ST and DF (John, 2026-11-26) ───────────────────────────────────────────
//
// Derived from the rulings and the Phase 0 report, never from the code being
// changed. Each claim is asserted with a companion that the thing it is about
// EXISTS, so no claim is true by absence (Verification 14).
//
// RED FIRST: the hook refuses a red suite, so every test here is a todo until
// the build commit that lands its item removes the marker. Each test still
// RUNS; a todo failure prints as todo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripComments, stripSql } from '../lib/strip-comments.mjs'

const RED = { todo: 'TIDY_1 red first: built in the item\'s own commit' }
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const maybe = (p) => (existsSync(join(ROOT, p)) ? read(p) : '')
const js = (p) => stripComments(maybe(p), 'js')
const count = (hay, needle) => hay.split(needle).length - 1

// ── GP: the gate refuses to start without a usable browser ───────────────

test('GP: an unset PUPPETEER_PATH is refused, naming the variable', async () => {
  const { browserPreflight } = await import('../lib/browser-preflight.mjs')
  const r = browserPreflight({})
  assert.equal(r.ok, false)
  assert.match(r.why, /PUPPETEER_PATH is not set/)
})

test('GP: a PUPPETEER_PATH that does not load is refused, by the functional check', async () => {
  const { browserPreflight } = await import('../lib/browser-preflight.mjs')
  const r = browserPreflight({ PATH: process.env.PATH, PUPPETEER_PATH: '/nonexistent/tidy-1-gp' })
  assert.equal(r.ok, false)
  assert.match(r.why, /check-browser-usable/)
})

test('GP: a usable PUPPETEER_PATH passes (the other direction)', async (t) => {
  const { SCRATCH_PUPPETEER } = await import('../lib/puppeteer.mjs')
  const dir = process.env.PUPPETEER_PATH ?? SCRATCH_PUPPETEER
  if (!existsSync(`${dir}/package.json`)) { t.skip(`no browser installed at ${dir}, so the passing direction cannot be shown here`); return }
  const { browserPreflight } = await import('../lib/browser-preflight.mjs')
  const r = browserPreflight({ ...process.env, PUPPETEER_PATH: dir })
  assert.equal(r.ok, true, r.why)
})

test('GP: runGate asks the preflight BEFORE any stage, and exits non-zero on a refusal', () => {
  const code = js('scripts/verify-all.mjs')
  const body = code.slice(code.indexOf('function runGate() {'))
  const at = body.indexOf('browserPreflight(')
  const loop = body.indexOf('for (const stage of STAGES)')
  assert.ok(at > 0 && loop > 0, 'runGate must call browserPreflight and still run its stages')
  assert.ok(at < loop, 'the preflight must come before the first stage')
  assert.match(body.slice(at, loop), /process\.exit\(2\)/, 'a refusal exits 2 before any stage')
})

// ── D3: the two Commercials rules stop at the Commercials method ─────────

const SD = await import('../../src/lib/system-defaults.js')
const deal = (method, d, n) => ({ ...(method ? { pricingMethod: method } : {}), duration: d, factoring: { enabled: true, termMonths: n } })

test('D3: R-CF2 does not refuse a term-priced deal', () => {
  assert.equal(SD.validateFactoringTermAgainstDuration(deal('term_quote', 36, 12), deal('term_quote', 12, 12)), null)
})

test('D3: R-CF2 still refuses the same change on a Commercials deal, named or absent (W)', () => {
  assert.match(SD.validateFactoringTermAgainstDuration(deal('commercials', 36, 12), deal('commercials', 12, 12)), /factoring term must be/)
  assert.match(SD.validateFactoringTermAgainstDuration(deal(null, 36, 12), deal(null, 12, 12)), /factoring term must be/)
})

test('D3: the recovery rule does not refuse a term-priced deal', () => {
  assert.equal(SD.validateRecoveryAgainstDuration({ pricingMethod: 'term_quote', recoveryMonths: 48, duration: 36 }), null)
})

test('D3: the recovery rule still refuses a Commercials deal', () => {
  assert.match(SD.validateRecoveryAgainstDuration({ pricingMethod: 'commercials', recoveryMonths: 48, duration: 36 }), /48 months/)
  assert.match(SD.validateRecoveryAgainstDuration({ recoveryMonths: 48, duration: 36 }), /48 months/)
})

// ── CT1: one stored Contract Duration (engine and data side) ─────────────

const TQ = await import('../../src/lib/term-quote.js')
const { tqParams } = await import('./fixtures/term-quote-params.mjs')
const QUOTE = (over = {}) => ({ units: { safesight: 80, air_quality: 0, hemir: 0 }, paymentStructure: 'opex', cpiMode: 'none', ...over })

test('CT1: a record\'s quote prices at its Contract Duration, never at a term stored in the quote', () => {
  const q = TQ.recordTermQuote({ pricingMethod: 'term_quote', duration: 96, termQuote: QUOTE({ termMonths: 120 }) })
  assert.equal(q.termMonths, 96)
  assert.deepEqual(q.units, QUOTE().units, 'the rest of the quote is the stored one')
})

test('CT1: no termQuote is no quote, whatever the duration', () => {
  assert.equal(TQ.recordTermQuote({ pricingMethod: 'term_quote', duration: 96 }), null)
})

test('CT1: a blank duration is a quote with no term, not a default', () => {
  assert.equal(TQ.recordTermQuote({ termQuote: QUOTE() }).termMonths, null)
})

test('CT1: the fee mode\'s term follows the duration; a discount carries no term', () => {
  const fee = TQ.recordTermQuote({ duration: 60, termQuote: QUOTE({ dealAdjustment: { monthlyFee: '30000.00', termMonths: 36 } }) })
  assert.deepEqual(fee.dealAdjustment, { monthlyFee: '30000.00', termMonths: 60 })
  const disc = TQ.recordTermQuote({ duration: 60, termQuote: QUOTE({ dealAdjustment: { discountPct: '5' } }) })
  assert.deepEqual(disc.dealAdjustment, { discountPct: '5' })
})

test('CT1: a write puts the term in duration and none inside the quote, fee included', () => {
  const w = TQ.termQuoteWrite(QUOTE({ termMonths: 96, dealAdjustment: { monthlyFee: '30000.00', termMonths: 96 } }))
  assert.equal(w.duration, 96)
  assert.equal('termMonths' in w.termQuote, false)
  assert.deepEqual(w.termQuote.dealAdjustment, { monthlyFee: '30000.00' })
  assert.deepEqual(w.termQuote.units, QUOTE().units)
})

test('CT1: write then read returns the input', () => {
  const input = QUOTE({ termMonths: 84, dealAdjustment: { monthlyFee: '1.00', termMonths: 84 } })
  const w = TQ.termQuoteWrite(input)
  assert.deepEqual(TQ.recordTermQuote({ duration: w.duration, termQuote: w.termQuote }), input)
})

test('CT1: the server refuses a termQuote that carries a term of its own, and accepts one without', () => {
  assert.match(TQ.termQuoteShapeRefusal(QUOTE({ termMonths: 60 })) ?? '', /Contract Duration/)
  assert.match(TQ.termQuoteShapeRefusal(QUOTE({ dealAdjustment: { monthlyFee: '1.00', termMonths: 60 } })) ?? '', /Contract Duration/)
  assert.equal(TQ.termQuoteShapeRefusal(QUOTE()), null)
  assert.equal(TQ.termQuoteShapeRefusal(null), null, 'null is "no quote", which the route already allows')
})

test('CT1: the PATCH route asks that refusal', () => {
  assert.match(js('src/routes/opportunities.js'), /termQuoteShapeRefusal\(payload\.termQuote\)/)
})

test('CT1: the headline prices a term deal at its duration', async () => {
  const { headlineTcv } = await import('../../src/lib/opportunity-headline.js')
  const params = tqParams()
  const at96 = TQ.termQuoteValue(QUOTE({ termMonths: 96 }), params).tcv
  const at120 = TQ.termQuoteValue(QUOTE({ termMonths: 120 }), params).tcv
  assert.ok(at96 && at120 && at96 !== at120, 'the two terms must price differently, or this proves nothing')
  assert.equal(headlineTcv({ pricingMethod: 'term_quote', duration: 96, termQuote: QUOTE({ termMonths: 120 }) }, { termParams: params }), at96)
})

test('CT1: a duration change moves a term record off its version, and the same duration does not', async () => {
  const { pricingChanged } = await import('../../src/lib/version-pricing.js')
  const version = { kind: 'term_quote', inputs: QUOTE({ termMonths: 96 }) }
  assert.equal(pricingChanged(version, { pricingMethod: 'term_quote', duration: 96, termQuote: QUOTE({ termMonths: 120 }) }).changed, false)
  assert.equal(pricingChanged(version, { pricingMethod: 'term_quote', duration: 60, termQuote: QUOTE() }).changed, true)
})

// ── AT and RC: the create paths, one transaction each, code inside ───────

const MIG_A = 'supabase/migrations/20261126000001_create_test_bed_is_one_transaction.sql'
const MIG_B = 'supabase/migrations/20261126000002_create_opportunity_issues_its_own_code.sql'
const RB_A = 'supabase/rollbacks/20261126000001_create_test_bed_is_one_transaction.rollback.sql'
const RB_B = 'supabase/rollbacks/20261126000002_create_opportunity_issues_its_own_code.rollback.sql'
const plpgsql = (s) => s.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
function bodyOf(path, name) {
  const sql = stripSql(maybe(path))
  const start = sql.toLowerCase().search(new RegExp(`create (or replace )?function public\\.${name}\\(`))
  assert.notEqual(start, -1, `${name} is not declared in ${path}`)
  const end = sql.indexOf('$$;', start)
  assert.notEqual(end, -1, `${name} has no closing $$;`)
  return plpgsql(sql.slice(start, end))
}
const FNS = [[MIG_A, 'create_test_bed_from_contact'], [MIG_B, 'create_opportunity_from_contact']]

test('AT/RC: both functions run as the caller, never as the owner', () => {
  for (const [p, f] of FNS) {
    const b = bodyOf(p, f)
    assert.match(b, /security invoker/i, f)
    assert.doesNotMatch(b, /security definer/i, f)
  }
})

test('AT/RC: neither function swallows an error, and both can raise', () => {
  for (const [p, f] of FNS) {
    const b = bodyOf(p, f)
    assert.doesNotMatch(b, /\bexception\s+when\b/i, `${f} must not catch: a swallowed error commits a partial create`)
    assert.match(b, /raise exception/i, f)
  }
})

test('RC: both issue the reference code INSIDE, from the contact\'s own industry', () => {
  for (const [p, f] of FNS) {
    const b = bodyOf(p, f)
    assert.match(b, /public\.issue_reference_number\(p_country_code, v_industry\)/, f)
    assert.match(b, /from public\.industries where id = v_contact\.industry_id/i, `${f} derives the segment, never accepts it`)
    assert.doesNotMatch(b, /p_reference_code/, `${f} must not accept a code`)
  }
})

test('AT: the test bed function makes all four writes, and its one audit row is on the bed', () => {
  const b = bodyOf(MIG_A, 'create_test_bed_from_contact')
  for (const t of ['records', 'record_revisions', 'record_contacts', 'audit_log']) {
    assert.equal(count(b, `insert into public.${t} `), 1, `exactly one insert into ${t}`)
  }
  assert.match(b, /\(v_bed\.id, 'test_bed', 'created_from_contact'/, 'the audit row is keyed on the bed')
  assert.match(b, /v_contact\.parent_record_id is null/, 'the account is read from the contact and required')
})

test('AT/RC: both are granted to authenticated; B is dropped before it is recreated', () => {
  assert.match(stripSql(maybe(MIG_A)), /grant execute on function public\.create_test_bed_from_contact\(uuid, jsonb, text\) to authenticated/)
  const b = stripSql(maybe(MIG_B))
  assert.match(b, /grant execute on function public\.create_opportunity_from_contact\(uuid, jsonb, text, numeric\) to authenticated/)
  const drop = b.indexOf('drop function if exists public.create_opportunity_from_contact(uuid, jsonb, text, numeric)')
  assert.ok(drop >= 0 && drop < b.indexOf('create function public.create_opportunity_from_contact('), 'a parameter cannot be renamed in place')
})

test('AT: the route makes ONE call and none of the five writes itself', () => {
  const src = js('src/routes/contacts.js')
  const route = src.slice(src.indexOf("app.post('/contacts/:id/create-test-bed'"))
  assert.ok(route.length > 100, 'the route exists')
  assert.match(route, /rpc\('create_test_bed_from_contact'/)
  for (const w of [".from('records')", ".from('record_revisions')", ".from('audit_log')", 'linkContact(', 'issueReferenceNumber('])
    assert.equal(route.includes(w), false, `the route still does ${w} itself`)
})

test('RC: the opportunity route issues no code itself and passes the country code', () => {
  const src = js('src/routes/contacts.js')
  const route = src.slice(src.indexOf("app.post('/contacts/:id/create-opportunity'"), src.indexOf("app.get('/contacts/:id/test-bed-name-suggestion'"))
  assert.ok(route.includes("rpc('create_opportunity_from_contact'"), 'the route still calls the function')
  assert.equal(route.includes('issueReferenceNumber('), false)
  assert.match(route, /p_country_code:/)
  assert.equal(route.includes('p_reference_code'), false)
})

test('AT: rollback A drops the function and its ledger row', () => {
  const r = stripSql(maybe(RB_A))
  assert.match(r, /drop function if exists public\.create_test_bed_from_contact\(uuid, jsonb, text\)/)
  assert.match(r, /delete from supabase_migrations\.schema_migrations where version = '20261126000001'/)
})

test('RC: rollback B is its generator\'s output, restoring 20261122000001\'s function byte for byte', async () => {
  const gen = await import('../gen-tidy-1-rollbacks.mjs')
  assert.equal(maybe(RB_B), gen.renderRollbackB(), 'regenerate: node scripts/gen-tidy-1-rollbacks.mjs')
  const src = read('supabase/migrations/20261122000001_create_opportunity_from_any_visible_contact.sql')
  for (const block of Object.values(gen.extractBlocksB())) {
    assert.ok(block.length > 20 && src.includes(block), 'each restored block is the source text')
    assert.ok(maybe(RB_B).includes(block))
  }
})

// ── country_regions (CR, D4, CR3) ────────────────────────────────────────

const MIG_C = 'supabase/migrations/20261126000003_country_regions.sql'
const RB_C = 'supabase/rollbacks/20261126000003_country_regions.rollback.sql'

test('CR3: the region check lists exactly REGION_OPTIONS, in order', async () => {
  const { REGION_OPTIONS } = await import('../../src/lib/regions.js')
  const m = stripSql(maybe(MIG_C)).match(/check \(region in \(([^)]*)\)\)/)
  assert.ok(m, 'a check constraint on region')
  const listed = [...m[1].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"))
  assert.deepEqual(listed, REGION_OPTIONS)
})

test('CR: one row per country whatever its case, with RLS as term_pricing_settings', () => {
  const c = stripSql(maybe(MIG_C))
  assert.match(c, /create table if not exists public\.country_regions/)
  assert.match(c, /create unique index if not exists \w+ on public\.country_regions \(lower\(country\)\)/)
  assert.match(c, /alter table public\.country_regions enable row level security/)
  assert.match(c, /for select\s+to authenticated\s+using \(true\)/)
  // As term_pricing_settings exactly (the ruling): insert and update are
  // admin-only and attributed to the caller; there is NO delete policy, so a
  // mapping is changed, never removed. (The red test first asked for an admin
  // delete policy too, which over-specified the ruling; corrected at the build.)
  for (const op of ['insert', 'update']) {
    const p = c.match(new RegExp(`create policy country_regions_${op}_admin on public\\.country_regions[\\s\\S]*?;`))
    assert.ok(p, `an admin ${op} policy`)
    assert.match(p[0], /system_roles r where r\.user_id = auth\.uid\(\) and r\.role = 'admin'/, `${op} is admin-only`)
    assert.match(p[0], /updated_by = auth\.uid\(\)/, `${op} is attributed to the caller`)
  }
  assert.doesNotMatch(c, /for delete/, 'no delete policy, as term_pricing_settings')
})

test('CR: the seed is idempotent and is exactly the countries in use, spellings corrected', () => {
  const c = stripSql(maybe(MIG_C))
  const seed = c.slice(c.indexOf('insert into public.country_regions'))
  assert.match(seed, /on conflict do nothing/)
  const rows = [...seed.matchAll(/\('((?:[^']|'')*)', '((?:[^']|'')*)'\)/g)].map((x) => [x[1], x[2]])
  assert.deepEqual(rows, [['Iceland', 'Europe & UK'], ['Singapore', 'APAC']])
})

test('CR: the rollback drops the table and its ledger row', () => {
  const r = stripSql(maybe(RB_C))
  assert.match(r, /drop table if exists public\.country_regions/)
  assert.match(r, /delete from supabase_migrations\.schema_migrations where version = '20261126000003'/)
})

// ── ST and DF: two probes ────────────────────────────────────────────────

test('ST: every K section of the term quote click probe is timed, and the timings print', () => {
  const p = js('scripts/probe-term-quote-tab-click.mjs')
  for (let k = 1; k <= 12; k++) assert.equal(count(p, `section('K${k}')`), 1, `K${k} is timed once`)
  assert.match(p, /printSections\(\)/)
})

test('DF: the decision probe asserts the per-track rule, not a banner-wide disable', () => {
  const p = js('scripts/probe-decision-feedback.mjs')
  assert.ok(p.length > 1000, 'the probe exists')
  assert.equal(p.includes('allDisabled'), false, 'the banner-wide rule the product replaced')
  for (const claim of ['the second click is told', 'the opposite decision on that track is disabled', 'the other track stays live', 'one POST', 'one approvals row'])
    assert.ok(p.includes(claim), `asserts: ${claim}`)
})
